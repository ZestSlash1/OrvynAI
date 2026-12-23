"""Runs on the Colab machine: sets up MiniMax H3 and makes one clip.

Studio sends this file with `colab exec`. H3_TASK is a base64 JSON object that
names the action. Lines starting with MARK report progress back as JSON.
"""

import base64
import gzip
import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path

MARK = "@h3 "
WORK = Path("/content/h3")
SD_CLI = WORK / "sd-cli"
FPS = 24  # H3 always runs at 24 frames per second

WEIGHTS_REPO = "unsloth/MiniMax-H3-GGUF"
WEIGHTS_REVISION = "babc040eff0084465460ead58fdb8ec44296f8dd"
SHARED_WEIGHTS = {
    "--llm": "qwen3vl_32b_minimax_h3-Q4_K_M.gguf",
    "--vae": "vae/minimax_h3_video_vae_fp16.safetensors",
    "--audio-vae": "vae/minimax_h3_audio_vae_fp32.safetensors",
}


def report(**event):
    print(MARK + json.dumps(event), flush=True)


def model_file(quality):
    return f"minimax_h3_fl2va_pruned-{quality}.gguf"


def country():
    with urllib.request.urlopen("https://www.cloudflare.com/cdn-cgi/trace", timeout=15) as response:
        lines = response.read().decode().splitlines()
    return dict(line.split("=", 1) for line in lines)["loc"]


def fetch(filename):
    os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
    from huggingface_hub import hf_hub_download

    return hf_hub_download(WEIGHTS_REPO, filename, revision=WEIGHTS_REVISION, local_dir=WORK / "weights")


def setup(task):
    """Unpack the uploaded program, check that it can use the GPU and get the weights."""
    WORK.mkdir(parents=True, exist_ok=True)
    with gzip.open(task["program"]) as packed, SD_CLI.open("wb") as program:
        shutil.copyfileobj(packed, program)
    SD_CLI.chmod(0o755)
    check = subprocess.run([str(SD_CLI), "--list-devices"], capture_output=True, text=True)
    if check.returncode or "CUDA0" not in check.stdout + check.stderr:
        raise RuntimeError("The saved video program does not run on this Colab machine. Build it again with the notebook.")
    report(phase="Downloading the model, about 33 GB")
    for filename in (model_file(task["quality"]), *SHARED_WEIGHTS.values()):
        fetch(filename)


def sampling_step(line, steps):
    """The step number in a sampling progress line such as `| 3/8 - 37.04s/it`."""
    match = re.search(rf"\|\s*(\d+)/{steps} - .*(?:s/it|it/s)", line)
    return int(match[1]) if match else None


def generate(task):
    if not (WORK / "weights" / model_file(task["quality"])).exists():
        report(phase="Downloading the model for this quality")
    weights = {"--diffusion-model": fetch(model_file(task["quality"]))}
    weights |= {option: fetch(filename) for option, filename in SHARED_WEIGHTS.items()}
    output = Path(task["output"])
    output.unlink(missing_ok=True)  # an old clip must never pass for a new one
    command = [
        str(SD_CLI), "--mode", "vid_gen",
        *(part for pair in weights.items() for part in pair),
        "--prompt", task["prompt"],
        "--width", str(task["width"]), "--height", str(task["height"]),
        "--video-frames", str(task["frames"]), "--fps", str(FPS),
        "--steps", str(task["steps"]), "--seed", str(task["seed"]),
        "--cfg-scale", "1.0",  # H3 stops with an error above 1.0
        "--diffusion-fa",
        "--offload-to-cpu",  # keep weights in RAM and load each part when needed
        "--output", str(output), "--verbose",
    ]
    report(phase="Reading your prompt")
    messages, sampling = [], False
    with (WORK / "last-clip.log").open("w") as log:
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
        for line in process.stdout:
            log.write(line)
            if "sampling started" in line:
                sampling = True
                report(phase="Making the video", step=0, steps=task["steps"])
            elif "sample completed" in line:
                sampling = False
                report(phase="Finishing the picture and sound")
            elif sampling and (step := sampling_step(line, task["steps"])):
                report(phase="Making the video", step=step, steps=task["steps"])
            elif line.startswith("[E]"):
                messages.append(line.strip())
        code = process.wait()
    if code == -9:
        raise RuntimeError("The Colab machine ran out of memory.")
    if code or not output.is_file():
        raise RuntimeError(messages[-1] if messages else f"The video program stopped with code {code}.")


def main():
    report(started=True)
    task = json.loads(base64.b64decode(os.environ["H3_TASK"]))
    try:
        if task["action"] == "locate":
            report(country=country())
        else:
            {"setup": setup, "generate": generate}[task["action"]](task)
    except Exception as exc:
        report(error=str(exc))  # shown in Studio; the traceback stays in the log
        raise
    report(done=True)


if __name__ == "__main__":
    main()
