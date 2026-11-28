"""Model accuracy tests against synthetic ground truth. Need the downloaded models
(engine/models) and are much faster with a GPU; skipped when models are absent."""

from __future__ import annotations

import json
import warnings

import numpy as np
import pytest
import soundfile as sf

from muzi_engine.device import models_dir, torch_device
from tests.synth import melody, voice

warnings.filterwarnings("ignore")
HAVE_MODELS = (models_dir() / "rmvpe" / "rmvpe.pt").is_file() and (models_dir() / "mel_band_roformer" / "MelBandRoformer.ckpt").is_file()
pytestmark = pytest.mark.skipif(not HAVE_MODELS, reason="models not downloaded")


@pytest.fixture(scope="module")
def rmvpe():
    from muzi_engine.pitch.rmvpe import RMVPE

    return RMVPE(models_dir() / "rmvpe" / "rmvpe.pt", torch_device())


@pytest.mark.parametrize(
    "name,f0_fn,max_median_cents",
    [
        ("steady 220 Hz", lambda t: np.full_like(t, 220.0), 8),
        ("vibrato C5", lambda t: 523.25 * 2 ** (0.5 * np.sin(2 * np.pi * 5.5 * t) / 12), 5),
        ("glide 150-400 Hz", lambda t: 150 * (400 / 150) ** (t / t[-1]), 5),
        # Lowest reliable note. Measured: confidence 0.77 at E2 (82 Hz) but ~0.1 at
        # D2/C2, so notes below E2 are a documented limitation (see docs/PLAN.md).
        ("low male E2", lambda t: np.full_like(t, 82.4), 8),
    ],
)
def test_rmvpe_accuracy(rmvpe, name, f0_fn, max_median_cents):
    sr = 16_000
    t = np.arange(sr * 4) / sr
    f0 = f0_fn(t)
    track = rmvpe.track(voice(f0, sr))
    n = min(track.f0_hz.size, t.size // 160)
    sl = slice(10, n - 10)
    err = 1200 * np.log2(np.maximum(track.f0_hz[sl], 1) / f0[::160][:n][sl])
    assert np.median(np.abs(err)) < max_median_cents, name
    assert track.confidence[sl].mean() > 0.3, name


def test_rmvpe_silence_is_unvoiced(rmvpe):
    assert rmvpe.track(np.zeros(32_000, np.float32)).confidence.max() < 0.05


def test_full_pipeline_on_synthetic_song(tmp_path):
    """Known melody over a drone → separated, tracked within a few cents, tonic found, gaps silent."""
    from muzi_engine.analysis import run_analysis
    from muzi_engine.tasks import TaskContext

    sr = 44_100
    f0, truth = melody([60, 64, 67, 64, 62, 60], sr)
    t = np.arange(f0.size) / sr
    bass = 0.15 * np.sin(2 * np.pi * 65.4 * t) + 0.1 * np.sin(2 * np.pi * 98 * t)
    mix = voice(f0, sr, partials=11) + bass
    sf.write(tmp_path / "song.wav", np.stack([mix, mix], 1).astype(np.float32), sr)

    stages = []
    ctx = TaskContext("t", lambda _m, p: stages.append(p["fraction"]))
    summary = run_analysis(ctx, str(tmp_path / "song.wav"), str(tmp_path / "out"), "melband")

    out = tmp_path / "out"
    assert {p.name for p in out.iterdir()} == {"vocals.flac", "instrumental.flac", "pitch.json", "meta.json"}
    assert not (tmp_path / "out.tmp").exists()
    assert stages == sorted(stages) and stages[-1] == 1.0

    # stems sum back to the original decode
    v, _ = sf.read(out / "vocals.flac")
    i, _ = sf.read(out / "instrumental.flac")
    assert np.abs((v + i)[:, 0] - mix[: v.shape[0]]).max() < 1e-3

    p = json.loads((out / "pitch.json").read_text())
    midi = np.array([np.nan if x is None else x for x in p["midi"]])
    for a, b, m in truth:
        seg = midi[int((a + 0.15) / p["hopSec"]) : int((b - 0.15) / p["hopSec"])]
        assert np.isfinite(seg).mean() > 0.9, f"note {m} not tracked"
        assert abs(np.nanmedian(seg) - m) * 100 < 10, f"note {m} off"
    for (_, b, _), (a2, _, _) in zip(truth, truth[1:]):
        assert not np.isfinite(midi[int((b + 0.08) / p["hopSec"]) : int((a2 - 0.03) / p["hopSec"])]).any()
    assert summary["tonic"]["name"] == "C"


def test_pipeline_cancel_leaves_nothing(tmp_path):
    from muzi_engine.analysis import run_analysis
    from muzi_engine.tasks import Cancelled, TaskContext

    sr = 44_100
    f0, _ = melody([60, 62, 64, 65, 67, 69, 71, 72] * 3, sr)
    sf.write(tmp_path / "song.wav", np.stack([voice(f0, sr)] * 2, 1), sr)

    ctx = TaskContext("t", lambda _m, p: ctx.cancel() if p["stage"] == "Separating vocals" else None)
    with pytest.raises(Cancelled):
        run_analysis(ctx, str(tmp_path / "song.wav"), str(tmp_path / "out"), "melband")
    assert not (tmp_path / "out").exists() and not (tmp_path / "out.tmp").exists()
