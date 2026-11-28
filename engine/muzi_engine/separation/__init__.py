"""Vocal separation backends. Each returns the vocal stem; instrumental = mix - vocals."""

from __future__ import annotations

from typing import Callable, Literal, Protocol

import numpy as np

SeparatorName = Literal["melband", "demucs"]
Progress = Callable[[float], None]


class Separator(Protocol):
    name: SeparatorName
    label: str

    def vocals(self, mix: np.ndarray, on_progress: Progress) -> np.ndarray:
        """mix: float32 (2, samples) at 44.1 kHz → vocals, same shape."""
        ...


_loaded: dict[str, Separator] = {}


def get_separator(name: SeparatorName) -> Separator:
    """Loads lazily and keeps only one separator in GPU memory at a time."""
    from ..device import free_gpu_memory, models_dir, torch_device

    if name in _loaded:
        return _loaded[name]
    _loaded.clear()
    free_gpu_memory()
    if name == "melband":
        from .melband import MelBandSeparator

        sep: Separator = MelBandSeparator(models_dir() / "mel_band_roformer" / "MelBandRoformer.ckpt", torch_device())
    elif name == "demucs":
        from .demucs_sep import DemucsSeparator

        sep = DemucsSeparator(models_dir() / "demucs", torch_device())
    else:
        raise ValueError(f"Unknown separator: {name}")
    _loaded[name] = sep
    return sep
