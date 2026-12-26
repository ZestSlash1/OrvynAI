"""Runs on the Colab machine: loads FLUX.2 klein and makes or edits one picture.

Studio sends this file with `colab exec`. IMAGES_TASK is a base64 JSON object that
names the action. Lines starting with MARK report progress back as JSON. Every
call runs in the same Python process, so the loaded model waits in LOADED.
"""

import base64
import gc
import json
import os
import subprocess
import sys
import threading
import traceback
from pathlib import Path

MARK = "@images "
WORK = Path("/content/images")
MODEL = WORK / "model"
DIFFUSERS = "diffusers==0.43.0"
PARTS = ("model_index.json", "transformer/*", "text_encoder/*", "tokenizer/*", "vae/*", "scheduler/*")
BYTES = 16_000_000_000
ROOMY_GPU = 20 * 1024**3  # with less memory, only the part that is working stays on the GPU
PIXELS = 1024 * 1024
MULTIPLE = 16

LOG = WORK / "last-error.log"

LOADED = globals().get("LOADED", {})


def report(**event):
    print(MARK + json.dumps(event), flush=True)


def size_for(shape, multiple=MULTIPLE, pixels=PIXELS):
    """Width and height of about `pixels` with this shape, in the steps the model needs."""
    wide, high = shape
    scale = (pixels / (wide * high)) ** 0.5
    return tuple(max(multiple, round(side * scale / multiple) * multiple) for side in (wide, high))


def stored_bytes(path):
    """What a file takes up on disk. Unfinished downloads reserve their full size at once."""
    try:
        return path.stat().st_blocks * 512
    except FileNotFoundError:  # renamed or removed between listing and reading it
        return 0


def install():
    report(phase="Installing the image program")
    done = subprocess.run(
        [sys.executable, "-m", "pip", "install", "-q", DIFFUSERS, "accelerate", "bitsandbytes"], capture_output=True, text=True,
    )
    if done.returncode:
        raise RuntimeError(f"Could not install the image program: {(done.stderr.strip().splitlines() or ['no details'])[-1][:300]}")


def fetch(task):
    os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
    os.environ["HF_XET_HIGH_PERFORMANCE"] = "1"
    from huggingface_hub import snapshot_download

    finished = threading.Event()

    def follow():
        while not finished.wait(3):
            done = sum(stored_bytes(path) for path in MODEL.rglob("*"))
            report(phase="Downloading the model", step=min(99, round(100 * done / BYTES)))

    follower = threading.Thread(target=follow, daemon=True)
    follower.start()
    try:
        # token=False: the files are public, and asking Colab for a saved token takes 10 seconds.
        snapshot_download(task["repo"], revision=task["revision"], allow_patterns=list(PARTS), local_dir=MODEL, token=False)
    finally:
        finished.set()
        follower.join()


def save_attention_memory():
    """Do the attention step in float16 on a GPU without bfloat16, such as the T4.

    PyTorch has no economical way to do it in bfloat16 there, and needs many times the memory.
    """
    import torch

    functions = torch.nn.functional
    if LOADED.get("attention") or torch.cuda.is_bf16_supported(including_emulation=False):
        return
    LOADED["attention"] = original = functions.scaled_dot_product_attention

    def economical(query, key, value, *args, **options):
        mask = args[0] if args else options.get("attn_mask")
        if query.dtype != torch.bfloat16 or (mask is not None and mask.dtype != torch.bool):
            return original(query, key, value, *args, **options)
        return original(query.half(), key.half(), value.half(), *args, **options).to(query.dtype)

    functions.scaled_dot_product_attention = economical


def load():
    os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"  # must be set before the GPU is first used
    import torch
    from diffusers import Flux2KleinPipeline, PipelineQuantizationConfig

    report(phase="Loading the model onto the GPU")
    save_attention_memory()
    options = {"torch_dtype": torch.bfloat16}
    LOADED["small"] = torch.cuda.get_device_properties(0).total_memory < ROOMY_GPU
    if LOADED["small"]:
        options["quantization_config"] = PipelineQuantizationConfig(
            quant_backend="bitsandbytes_4bit",
            quant_kwargs={"load_in_4bit": True, "bnb_4bit_quant_type": "nf4", "bnb_4bit_compute_dtype": torch.bfloat16},
            components_to_quantize=["text_encoder"],
        )
    pipe = Flux2KleinPipeline.from_pretrained(MODEL, **options)
    pipe.to("cuda")
    if LOADED["small"]:
        pipe.vae.enable_tiling()  # turning the result into pixels in one go would need 4.5 GB more
    pipe.set_progress_bar_config(disable=True)
    LOADED["pipe"] = pipe


def setup(task):
    WORK.mkdir(parents=True, exist_ok=True)
    install()
    report(phase="Downloading the model", step=0)
    fetch(task)
    load()


def open_photo(path):
    from PIL import Image, ImageOps

    with Image.open(path) as photo:
        return ImageOps.exif_transpose(photo).convert("RGB")


def read_prompt(pipe, text):
    """Turn the prompt into numbers, then make room on the GPU by moving the part that did it away."""
    import torch

    pipe.text_encoder.to("cuda")
    with torch.no_grad():
        numbers, _ = pipe.encode_prompt(prompt=text, device="cuda")
    pipe.text_encoder.to("cpu")
    gc.collect()
    torch.cuda.empty_cache()
    return numbers


def make(task):
    import torch

    if "pipe" not in LOADED:
        load()
    pipe, small = LOADED["pipe"], LOADED["small"]
    photos = [open_photo(path) for path in task["photos"]]
    shape = task["shape"] or (photos[0].size if photos else (1, 1))
    width, height = size_for(shape)
    steps = task["steps"]
    doing = "Editing your photo" if len(photos) == 1 else "Combining your photos" if photos else "Making the picture"
    output = Path(task["output"])
    output.unlink(missing_ok=True)  # an old picture must never pass for a new one

    def follow(_pipe, step, _time, values):
        report(phase=doing, step=round(100 * (step + 1) / steps))
        if step + 1 == steps:
            torch.cuda.empty_cache()  # room for turning the result into pixels
        return values

    report(phase=doing, step=0)
    if small and len(photos) > 1:  # each photo costs memory, so several share the room of one
        photos = [photo.resize(size_for(photo.size, pixels=PIXELS // len(photos))) for photo in photos]
    prompt = {"prompt": task["prompt"]}
    try:
        if small:
            prompt = {"prompt_embeds": read_prompt(pipe, task["prompt"])}
        picture = pipe(
            **prompt, image=photos or None, width=width, height=height, num_inference_steps=steps, guidance_scale=1.0,
            generator=torch.Generator("cuda").manual_seed(task["seed"]), callback_on_step_end=follow,
        ).images[0]
    except torch.cuda.OutOfMemoryError as exc:
        raise RuntimeError(f"This GPU has too little memory for this. {'Use fewer photos, or choose' if photos else 'Choose'} an L4.") from exc
    finally:
        gc.collect()
        torch.cuda.empty_cache()
    picture.save(output)
    report(width=picture.width, height=picture.height)


def main():
    report(started=True)
    task = json.loads(base64.b64decode(os.environ["IMAGES_TASK"]))
    try:
        {"setup": setup, "make": make}[task["action"]](task)
    except Exception as exc:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        LOG.write_text(traceback.format_exc())
        report(error=str(exc)[:500])  # shown in Studio; the traceback stays in the log on the machine
        raise
    report(done=True)


if __name__ == "__main__":
    main()
