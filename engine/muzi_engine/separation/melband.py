"""Mel-Band RoFormer vocal separation (Wang et al., 2023; vocal model by Kimberley Jensen, MIT).

Inference follows the reference setup: 8 s chunks (352 800 samples) with 50 %
overlap, linear cross-fades at chunk edges, and overlap-add normalised by the
summed window so every sample gets equal total weight.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import torch

from . import Progress

CONFIG = dict(
    dim=384, depth=6, stereo=True, num_stems=1, time_transformer_depth=1, freq_transformer_depth=1,
    num_bands=60, dim_head=64, heads=8, attn_dropout=0.0, ff_dropout=0.0, flash_attn=True,
    dim_freqs_in=1025, sample_rate=44_100, stft_n_fft=2048, stft_hop_length=441, stft_win_length=2048,
    stft_normalized=False, mask_estimator_depth=2,
)
CHUNK = 352_800
OVERLAP = 2
BATCH = 2


def _window(size: int, fade: int) -> np.ndarray:
    w = np.ones(size, dtype=np.float32)
    w[:fade] = np.linspace(0, 1, fade, dtype=np.float32)
    w[-fade:] = np.linspace(1, 0, fade, dtype=np.float32)
    return w


class MelBandSeparator:
    name = "melband"
    label = "Mel-RoFormer"

    def __init__(self, weights: Path, device: torch.device) -> None:
        import warnings

        from bs_roformer import MelBandRoformer

        self.device = device
        with warnings.catch_warnings():
            # The constructor probes STFT shapes without a window; harmless.
            warnings.simplefilter("ignore", UserWarning)
            self.model = MelBandRoformer(**CONFIG)
        state = torch.load(weights, map_location="cpu", weights_only=True)
        self.model.load_state_dict(state, strict=True)
        self.model.eval().to(device)

    @torch.inference_mode()
    def vocals(self, mix: np.ndarray, on_progress: Progress) -> np.ndarray:
        n = mix.shape[1]
        step = CHUNK // OVERLAP
        fade = CHUNK // 10
        border = CHUNK - step
        # Reflect-pad so the first and last samples get full overlap coverage
        pad_mode = "reflect" if n > 2 * border else "constant"
        x = np.pad(mix, ((0, 0), (border, border)), mode=pad_mode)
        total = x.shape[1]
        starts = list(range(0, max(1, total - border), step))

        out = np.zeros_like(x)
        weight = np.zeros(total, dtype=np.float32)
        win = _window(CHUNK, fade)
        use_amp = self.device.type == "cuda"
        # Batching only speeds up a GPU. On a CPU one chunk at a time keeps Cancel
        # responsive (it is checked between steps, and a CPU step takes seconds).
        batch = BATCH if self.device.type == "cuda" else 1

        for b in range(0, len(starts), batch):
            batch_starts = starts[b : b + batch]
            chunks = []
            for s in batch_starts:
                c = x[:, s : s + CHUNK]
                if c.shape[1] < CHUNK:
                    c = np.pad(c, ((0, 0), (0, CHUNK - c.shape[1])))
                chunks.append(c)
            inp = torch.from_numpy(np.stack(chunks)).to(self.device)
            with torch.autocast(device_type=self.device.type, dtype=torch.float16, enabled=use_amp):
                pred = self.model(inp)
            pred = pred.float().cpu().numpy()  # (batch, 2, CHUNK)
            for s, p in zip(batch_starts, pred):
                length = min(CHUNK, total - s)
                w = win.copy()
                if s == 0:
                    w[:fade] = 1  # no fade-in at the very start
                if s + CHUNK >= total:
                    w[-fade:] = 1  # no fade-out at the very end
                out[:, s : s + length] += p[:, :length] * w[:length]
                weight[s : s + length] += w[:length]
            on_progress(min(1.0, (b + len(batch_starts)) / len(starts)))

        out /= np.maximum(weight, 1e-8)
        return out[:, border : border + n].astype(np.float32)
