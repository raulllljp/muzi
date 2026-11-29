"""Compute device selection (GPU when available)."""

from __future__ import annotations

import functools
import os
from pathlib import Path

_ENGINE_ROOT = Path(__file__).resolve().parents[1]


@functools.cache
def torch_device() -> "torch.device":  # type: ignore[name-defined]  # noqa: F821
    import torch

    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def device_info() -> dict[str, str | float | None]:
    import torch

    if torch.cuda.is_available():
        props = torch.cuda.get_device_properties(0)
        return {"device": "cuda", "name": props.name, "vramGb": round(props.total_memory / 1024**3, 1), "torch": torch.__version__}
    return {"device": "cpu", "name": "CPU", "vramGb": None, "torch": torch.__version__}


def models_dir() -> Path:
    """AI model weights. Development: engine/models. Installed app: MUZI_MODELS_DIR
    (a per-user folder filled by first-run setup), set by the Electron main process."""
    override = os.environ.get("MUZI_MODELS_DIR")
    return Path(override) if override else _ENGINE_ROOT / "models"


def tools_dir() -> Path:
    """Third-party command-line tools (e.g. Rubber Band). Development: engine/tools.
    Installed app: MUZI_TOOLS_DIR."""
    override = os.environ.get("MUZI_TOOLS_DIR")
    return Path(override) if override else _ENGINE_ROOT / "tools"


def free_gpu_memory() -> None:
    import gc

    import torch

    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
