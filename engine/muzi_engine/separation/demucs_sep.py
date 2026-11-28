"""Demucs v4 hybrid transformer, fine-tuned vocal specialist (Défossez et al., Meta, MIT).

``htdemucs_ft`` is a bag of four models where model i only predicts source i;
the vocals come solely from ``04573f0d``, so that is the only model we load.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import torch

from . import Progress

VOCALS_MODEL = "04573f0d"


class DemucsSeparator:
    name = "demucs"
    label = "Demucs (htdemucs_ft)"

    def __init__(self, repo: Path, device: torch.device) -> None:
        from demucs.pretrained import get_model

        self.device = device
        self.model = get_model(VOCALS_MODEL, repo=repo)
        self.model.eval().to(device)
        self.vocals_idx = self.model.sources.index("vocals")

    @torch.inference_mode()
    def vocals(self, mix: np.ndarray, on_progress: Progress) -> np.ndarray:
        from demucs.apply import apply_model

        wav = torch.from_numpy(mix)
        ref = wav.mean(0)
        mean, std = ref.mean(), ref.std() + 1e-8
        norm = (wav - mean) / std
        n = mix.shape[1]

        def callback(d: dict) -> None:
            if d.get("state") == "end":
                on_progress(min(1.0, (d.get("segment_offset", 0) + self.model.segment * 44_100) / n))

        sources = apply_model(
            self.model, norm[None], shifts=1, split=True, overlap=0.25,
            device=self.device, progress=False, callback=callback,
        )[0]
        vocals = sources[self.vocals_idx] * std + mean
        return vocals.cpu().numpy().astype(np.float32)
