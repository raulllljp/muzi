"""RMVPE: Robust Model for Vocal Pitch Estimation in polyphonic music.

Wei et al., 2023 (arXiv:2306.15412). This module re-implements the inference
network used by the RVC project (MIT licence) so that its published
``rmvpe.pt`` weights load exactly (strict state-dict loading verifies this).

Output: one frame every 10 ms (16 kHz, hop 160) with
  f0_hz       fundamental frequency, 0 where no voice is detected
  confidence  peak salience in [0, 1]
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

SR = 16_000
HOP = 160  # 10 ms
N_FFT = 1024
N_MELS = 128
N_CLASSES = 360  # 20-cent bins
CENTS_OFFSET = 1997.3794084376191  # cents (re 10 Hz) of bin 0


# --------------------------------------------------------------------------- network


class BiGRU(nn.Module):
    def __init__(self, input_features: int, hidden_features: int, num_layers: int) -> None:
        super().__init__()
        self.gru = nn.GRU(input_features, hidden_features, num_layers=num_layers, batch_first=True, bidirectional=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.gru(x)[0]


class ConvBlockRes(nn.Module):
    def __init__(self, in_channels: int, out_channels: int, momentum: float = 0.01) -> None:
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(in_channels, out_channels, (3, 3), (1, 1), (1, 1), bias=False),
            nn.BatchNorm2d(out_channels, momentum=momentum),
            nn.ReLU(),
            nn.Conv2d(out_channels, out_channels, (3, 3), (1, 1), (1, 1), bias=False),
            nn.BatchNorm2d(out_channels, momentum=momentum),
            nn.ReLU(),
        )
        self.is_shortcut = in_channels != out_channels
        if self.is_shortcut:
            self.shortcut = nn.Conv2d(in_channels, out_channels, (1, 1))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.conv(x) + (self.shortcut(x) if self.is_shortcut else x)


class ResEncoderBlock(nn.Module):
    def __init__(self, in_channels: int, out_channels: int, kernel_size, n_blocks: int = 1, momentum: float = 0.01) -> None:
        super().__init__()
        self.conv = nn.ModuleList(
            [ConvBlockRes(in_channels, out_channels, momentum)]
            + [ConvBlockRes(out_channels, out_channels, momentum) for _ in range(n_blocks - 1)]
        )
        self.kernel_size = kernel_size
        if kernel_size is not None:
            self.pool = nn.AvgPool2d(kernel_size=kernel_size)

    def forward(self, x: torch.Tensor):
        for c in self.conv:
            x = c(x)
        if self.kernel_size is not None:
            return x, self.pool(x)
        return x


class Encoder(nn.Module):
    def __init__(self, in_channels: int, in_size: int, n_encoders: int, kernel_size, n_blocks: int, out_channels: int = 16, momentum: float = 0.01) -> None:
        super().__init__()
        self.bn = nn.BatchNorm2d(in_channels, momentum=momentum)
        self.layers = nn.ModuleList()
        for _ in range(n_encoders):
            self.layers.append(ResEncoderBlock(in_channels, out_channels, kernel_size, n_blocks, momentum=momentum))
            in_channels = out_channels
            out_channels *= 2
            in_size //= 2
        self.out_size = in_size
        self.out_channel = out_channels

    def forward(self, x: torch.Tensor):
        skips = []
        x = self.bn(x)
        for layer in self.layers:
            t, x = layer(x)
            skips.append(t)
        return x, skips


class Intermediate(nn.Module):
    def __init__(self, in_channels: int, out_channels: int, n_inters: int, n_blocks: int, momentum: float = 0.01) -> None:
        super().__init__()
        self.layers = nn.ModuleList(
            [ResEncoderBlock(in_channels, out_channels, None, n_blocks, momentum)]
            + [ResEncoderBlock(out_channels, out_channels, None, n_blocks, momentum) for _ in range(n_inters - 1)]
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        for layer in self.layers:
            x = layer(x)
        return x


class ResDecoderBlock(nn.Module):
    def __init__(self, in_channels: int, out_channels: int, stride, n_blocks: int = 1, momentum: float = 0.01) -> None:
        super().__init__()
        out_padding = (0, 1) if stride == (1, 2) else (1, 1)
        self.conv1 = nn.Sequential(
            nn.ConvTranspose2d(in_channels, out_channels, (3, 3), stride, (1, 1), out_padding, bias=False),
            nn.BatchNorm2d(out_channels, momentum=momentum),
            nn.ReLU(),
        )
        self.conv2 = nn.ModuleList(
            [ConvBlockRes(out_channels * 2, out_channels, momentum)]
            + [ConvBlockRes(out_channels, out_channels, momentum) for _ in range(n_blocks - 1)]
        )

    def forward(self, x: torch.Tensor, skip: torch.Tensor) -> torch.Tensor:
        x = torch.cat((self.conv1(x), skip), dim=1)
        for c in self.conv2:
            x = c(x)
        return x


class Decoder(nn.Module):
    def __init__(self, in_channels: int, n_decoders: int, stride, n_blocks: int, momentum: float = 0.01) -> None:
        super().__init__()
        self.layers = nn.ModuleList()
        for _ in range(n_decoders):
            out_channels = in_channels // 2
            self.layers.append(ResDecoderBlock(in_channels, out_channels, stride, n_blocks, momentum))
            in_channels = out_channels

    def forward(self, x: torch.Tensor, skips: list[torch.Tensor]) -> torch.Tensor:
        for i, layer in enumerate(self.layers):
            x = layer(x, skips[-1 - i])
        return x


class DeepUnet(nn.Module):
    def __init__(self, kernel_size, n_blocks: int, en_de_layers: int = 5, inter_layers: int = 4, in_channels: int = 1, en_out_channels: int = 16) -> None:
        super().__init__()
        self.encoder = Encoder(in_channels, 128, en_de_layers, kernel_size, n_blocks, en_out_channels)
        self.intermediate = Intermediate(self.encoder.out_channel // 2, self.encoder.out_channel, inter_layers, n_blocks)
        self.decoder = Decoder(self.encoder.out_channel, en_de_layers, kernel_size, n_blocks)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x, skips = self.encoder(x)
        x = self.intermediate(x)
        return self.decoder(x, skips)


class E2E(nn.Module):
    def __init__(self, n_blocks: int = 4, n_gru: int = 1, kernel_size=(2, 2), en_de_layers: int = 5, inter_layers: int = 4, in_channels: int = 1, en_out_channels: int = 16) -> None:
        super().__init__()
        self.unet = DeepUnet(kernel_size, n_blocks, en_de_layers, inter_layers, in_channels, en_out_channels)
        self.cnn = nn.Conv2d(en_out_channels, 3, (3, 3), padding=(1, 1))
        self.fc = nn.Sequential(BiGRU(3 * 128, 256, n_gru), nn.Linear(512, N_CLASSES), nn.Dropout(0.25), nn.Sigmoid())

    def forward(self, mel: torch.Tensor) -> torch.Tensor:
        # mel: (batch, n_mels, frames) → salience (batch, frames, 360)
        x = mel.transpose(-1, -2).unsqueeze(1)
        x = self.cnn(self.unet(x)).transpose(1, 2).flatten(-2)
        return self.fc(x)


# --------------------------------------------------------------------------- features


class LogMel(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        import librosa

        mel = librosa.filters.mel(sr=SR, n_fft=N_FFT, n_mels=N_MELS, fmin=30, fmax=8000, htk=True)
        self.register_buffer("mel_basis", torch.from_numpy(mel).float())
        self.register_buffer("window", torch.hann_window(N_FFT))

    def forward(self, audio: torch.Tensor) -> torch.Tensor:
        spec = torch.stft(audio, n_fft=N_FFT, hop_length=HOP, win_length=N_FFT, window=self.window, center=True, return_complex=True)
        mag = spec.abs()
        return torch.log(torch.clamp(self.mel_basis @ mag, min=1e-5))


# --------------------------------------------------------------------------- inference


@dataclass
class PitchTrack:
    f0_hz: np.ndarray  # (frames,), 0 = unvoiced
    confidence: np.ndarray  # (frames,), peak salience 0..1
    hop_sec: float = HOP / SR


def salience_to_cents(salience: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Local weighted average around the peak bin (9 bins = ±80 cents) → cents re 10 Hz."""
    frames = salience.shape[0]
    cents_map = 20 * np.arange(N_CLASSES) + CENTS_OFFSET
    cents_map = np.pad(cents_map, (4, 4))
    padded = np.pad(salience, ((0, 0), (4, 4)))
    center = np.argmax(salience, axis=1) + 4
    idx = center[:, None] + np.arange(-4, 5)[None, :]
    w = padded[np.arange(frames)[:, None], idx]
    c = cents_map[idx]
    cents = (w * c).sum(1) / np.maximum(w.sum(1), 1e-9)
    return cents, salience.max(axis=1)


class RMVPE:
    """Loads the network once; call ``track`` on 16 kHz mono audio."""

    # ~32 s per chunk keeps GPU memory modest; 1 s context on each side.
    CHUNK_FRAMES = 3200
    CONTEXT_FRAMES = 96

    def __init__(self, weights: Path, device: torch.device) -> None:
        self.device = device
        self.half = device.type == "cuda"
        self.model = E2E(4, 1, (2, 2))
        state = torch.load(weights, map_location="cpu", weights_only=True)
        self.model.load_state_dict(state, strict=True)
        self.model.eval().to(device)
        if self.half:
            self.model.half()
        self.mel = LogMel().to(device)

    @torch.inference_mode()
    def salience(self, audio16k: np.ndarray, on_progress: Callable[[float], None] | None = None) -> np.ndarray:
        audio = torch.from_numpy(audio16k).float().to(self.device)
        mel = self.mel(audio.unsqueeze(0))  # (1, 128, frames)
        n = mel.shape[-1]
        out = np.zeros((n, N_CLASSES), dtype=np.float32)
        step, ctx = self.CHUNK_FRAMES, self.CONTEXT_FRAMES
        starts = list(range(0, n, step))
        for i, s in enumerate(starts):
            a, b = max(0, s - ctx), min(n, s + step + ctx)
            seg = mel[..., a:b]
            pad = (-seg.shape[-1]) % 32  # U-Net needs a multiple of 32 frames
            seg = F.pad(seg, (0, pad), mode="constant")
            if self.half:
                seg = seg.half()
            hidden = self.model(seg)[0, : b - a].float().cpu().numpy()
            keep_from = s - a
            keep_to = keep_from + min(step, n - s)
            out[s : s + (keep_to - keep_from)] = hidden[keep_from:keep_to]
            if on_progress:
                on_progress((i + 1) / len(starts))
        return out

    def track(self, audio16k: np.ndarray, on_progress: Callable[[float], None] | None = None) -> PitchTrack:
        sal = self.salience(audio16k, on_progress)
        cents, conf = salience_to_cents(sal)
        f0 = 10.0 * np.power(2.0, cents / 1200.0)
        return PitchTrack(f0_hz=f0.astype(np.float32), confidence=conf.astype(np.float32))
