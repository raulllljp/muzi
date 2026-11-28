"""End-to-end protocol tests: run the real engine as a subprocess, exactly as Electron does."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from pathlib import Path
from queue import Empty, Queue

import pytest

ENGINE_DIR = Path(__file__).resolve().parents[1]


class EngineProc:
    def __init__(self) -> None:
        self.proc = subprocess.Popen(
            [sys.executable, "-u", "-m", "muzi_engine"],
            cwd=ENGINE_DIR,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
        )
        self.messages: Queue[dict] = Queue()
        threading.Thread(target=self._read, daemon=True).start()
        self._id = 0

    def _read(self) -> None:
        assert self.proc.stdout
        for line in self.proc.stdout:
            self.messages.put(json.loads(line))

    def send(self, method: str, params: dict | None = None) -> int:
        self._id += 1
        assert self.proc.stdin
        self.proc.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self._id, "method": method, "params": params or {}}) + "\n")
        self.proc.stdin.flush()
        return self._id

    def response(self, req_id: int, timeout: float = 10) -> tuple[dict, list[dict]]:
        """Wait for the response to `req_id`; also return notifications seen meanwhile."""
        notes: list[dict] = []
        deadline = time.monotonic() + timeout
        while True:
            try:
                msg = self.messages.get(timeout=max(0.01, deadline - time.monotonic()))
            except Empty:
                raise TimeoutError(f"no response to {req_id}") from None
            if msg.get("id") == req_id:
                return msg, notes
            if "id" not in msg:
                notes.append(msg)

    def close(self) -> int:
        assert self.proc.stdin
        self.proc.stdin.close()
        return self.proc.wait(timeout=10)


@pytest.fixture
def engine():
    e = EngineProc()
    yield e
    if e.proc.poll() is None:
        e.proc.kill()


def test_info(engine: EngineProc) -> None:
    resp, _ = engine.response(engine.send("engine.info"))
    assert resp["result"]["python"].startswith("3.12")


def test_unknown_method(engine: EngineProc) -> None:
    resp, _ = engine.response(engine.send("nope"))
    assert resp["error"]["code"] == -32601


def test_bad_params(engine: EngineProc) -> None:
    resp, _ = engine.response(engine.send("demo.run", {"taskId": "t", "seconds": 999}))
    assert resp["error"]["code"] == -32602


def test_task_progress_and_completion(engine: EngineProc) -> None:
    resp, notes = engine.response(engine.send("demo.run", {"taskId": "t1", "seconds": 1}))
    assert resp["result"] == {"steps": 20}
    fractions = [n["params"]["fraction"] for n in notes if n["method"] == "task.progress"]
    assert fractions and fractions == sorted(fractions) and fractions[-1] == 1.0


def test_cancel_is_fast(engine: EngineProc) -> None:
    task = engine.send("demo.run", {"taskId": "t2", "seconds": 30})
    time.sleep(0.3)
    t0 = time.monotonic()
    cancel_resp, _ = engine.response(engine.send("task.cancel", {"taskId": "t2"}))
    assert cancel_resp["result"] is True
    resp, _ = engine.response(task)
    assert resp["error"]["code"] == -32800
    assert time.monotonic() - t0 < 1.0


def test_native_imports_in_worker_do_not_deadlock(engine: EngineProc) -> None:
    """Regression: on Windows, loading native DLLs (NumPy, PyTorch/CUDA) in a worker
    thread deadlocked against a blocking stdin read in the main thread."""
    resp, _ = engine.response(engine.send("engine.device"), timeout=90)
    assert resp["result"]["device"] in ("cuda", "cpu")
    # and the engine still answers afterwards
    resp, _ = engine.response(engine.send("engine.ping"))
    assert resp["result"] == "pong"


def test_audio_compress_to_opus(engine: EngineProc, tmp_path: Path) -> None:
    import numpy as np
    import soundfile as sf

    wav = tmp_path / "voice.wav"
    sf.write(wav, (0.3 * np.sin(2 * np.pi * 220 * np.arange(22_050 * 3) / 22_050)).astype(np.float32), 22_050, subtype="PCM_16")
    out = tmp_path / "voice.ogg"
    resp, _ = engine.response(engine.send("audio.compress", {"inputPath": str(wav), "outputPath": str(out)}), timeout=60)
    assert resp["result"]["sampleRate"] == 24_000  # 22.05 kHz is not an Opus rate: resampled
    data, sr = sf.read(out)
    assert sr == 24_000 and abs(len(data) / sr - 3.0) < 0.05
    assert out.stat().st_size < wav.stat().st_size / 5


def test_clean_exit_on_stdin_close(engine: EngineProc) -> None:
    engine.response(engine.send("engine.ping"))
    assert engine.close() == 0
