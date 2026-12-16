from __future__ import annotations

import importlib.util
import io
import os
from typing import Any

MODEL_ID = os.environ.get("KANDINSKY_MODEL", "kandinsky-community/kandinsky-3")

_pipeline: Any = None


class GpuBusy(RuntimeError):
    pass


def available() -> bool:
    return (
        importlib.util.find_spec("torch") is not None
        and importlib.util.find_spec("diffusers") is not None
    )


def _get_pipeline() -> Any:
    global _pipeline
    if _pipeline is None:
        import torch
        from diffusers import AutoPipelineForText2Image

        pipe = AutoPipelineForText2Image.from_pretrained(
            MODEL_ID, variant="fp16", torch_dtype=torch.float16
        )
        pipe.enable_model_cpu_offload()
        _pipeline = pipe
    return _pipeline


def generate(
    prompt: str,
    negative: str,
    width: int,
    height: int,
    steps: int,
    seed: int | None,
) -> bytes:
    import torch

    generator = torch.Generator("cpu")
    if seed is not None:
        generator.manual_seed(seed)

    try:
        pipe = _get_pipeline()
        result = pipe(
            prompt=prompt,
            negative_prompt=negative or None,
            width=width,
            height=height,
            num_inference_steps=steps,
            generator=generator,
        )
    except torch.cuda.OutOfMemoryError as exc:
        torch.cuda.empty_cache()
        raise GpuBusy(
            "GPU out of memory, close other GPU apps and retry"
        ) from exc

    buf = io.BytesIO()
    result.images[0].save(buf, format="PNG")
    return buf.getvalue()
