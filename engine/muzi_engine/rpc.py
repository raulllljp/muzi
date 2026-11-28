"""JSON-RPC 2.0 over newline-delimited stdio.

Wire format (one JSON object per line):
    request       {"jsonrpc": "2.0", "id": 1, "method": "engine.info", "params": {}}
    response      {"jsonrpc": "2.0", "id": 1, "result": ...}  or  {..., "error": {"code", "message"}}
    notification  {"jsonrpc": "2.0", "method": "task.progress", "params": {...}}   (engine -> app)

Requests run on a worker pool so a long analysis never blocks the reader.
Methods marked ``inline`` (like ``task.cancel``) run immediately on the reader thread.
The engine exits when stdin closes, which is how the app shuts it down.
"""

from __future__ import annotations

import json
import logging
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Callable, Iterator, TextIO

from .tasks import Cancelled, TaskContext, TaskRegistry

log = logging.getLogger("muzi.rpc")

# JSON-RPC error codes
PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603
CANCELLED = -32800  # same code the app checks for


class RpcError(Exception):
    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code


Handler = Callable[..., Any]


@dataclass(frozen=True)
class Method:
    fn: Handler
    inline: bool = False
    task: bool = False  # receives a TaskContext; params must include "taskId"


class Server:
    def __init__(self, out: TextIO, max_workers: int = 4) -> None:
        self._out = out
        self._write_lock = threading.Lock()
        self._methods: dict[str, Method] = {}
        self._pool = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="muzi-worker")
        self.tasks = TaskRegistry()

    # -- registration -------------------------------------------------------
    def method(self, name: str, *, inline: bool = False, task: bool = False) -> Callable[[Handler], Handler]:
        def register(fn: Handler) -> Handler:
            self._methods[name] = Method(fn, inline, task)
            return fn

        return register

    # -- output -------------------------------------------------------------
    def _send(self, msg: dict[str, Any]) -> None:
        line = json.dumps(msg, separators=(",", ":"), ensure_ascii=False)
        with self._write_lock:
            self._out.write(line + "\n")
            self._out.flush()

    def notify(self, method: str, params: dict[str, Any]) -> None:
        self._send({"jsonrpc": "2.0", "method": method, "params": params})

    # -- dispatch -----------------------------------------------------------
    def handle_line(self, line: str) -> None:
        line = line.strip()
        if not line:
            return
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            self._send({"jsonrpc": "2.0", "id": None, "error": {"code": PARSE_ERROR, "message": "Parse error"}})
            return

        req_id = msg.get("id") if isinstance(msg, dict) else None
        if not isinstance(msg, dict) or not isinstance(msg.get("method"), str):
            self._error(req_id, INVALID_REQUEST, "Invalid request")
            return

        params = msg.get("params", {})
        if not isinstance(params, dict):
            self._error(req_id, INVALID_PARAMS, "params must be an object")
            return

        entry = self._methods.get(msg["method"])
        if entry is None:
            self._error(req_id, METHOD_NOT_FOUND, f"Unknown method: {msg['method']}")
            return

        if entry.inline:
            self._run(req_id, entry, params)
        else:
            self._pool.submit(self._run, req_id, entry, params)

    def _run(self, req_id: Any, entry: Method, params: dict[str, Any]) -> None:
        ctx: TaskContext | None = None
        try:
            if entry.task:
                task_id = params.pop("taskId", None)
                if not isinstance(task_id, str) or not task_id:
                    raise RpcError(INVALID_PARAMS, "taskId is required")
                ctx = self.tasks.create(task_id, self.notify)
                result = entry.fn(ctx, **params)
            else:
                result = entry.fn(**params)
            if req_id is not None:
                self._send({"jsonrpc": "2.0", "id": req_id, "result": result})
        except Cancelled:
            self._error(req_id, CANCELLED, "Task cancelled")
        except RpcError as e:
            self._error(req_id, e.code, str(e))
        except TypeError as e:  # wrong/missing keyword params
            self._error(req_id, INVALID_PARAMS, str(e))
        except Exception as e:  # noqa: BLE001 - report every failure to the app
            log.exception("Method failed")
            self._error(req_id, INTERNAL_ERROR, f"{type(e).__name__}: {e}")
        finally:
            if ctx is not None:
                self.tasks.remove(ctx.task_id)

    def _error(self, req_id: Any, code: int, message: str) -> None:
        if req_id is not None:
            self._send({"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}})

    # -- main loop ----------------------------------------------------------
    def serve(self, inp: TextIO) -> None:
        for line in iter_lines(inp):
            self.handle_line(line)
        log.info("stdin closed; shutting down")
        self.tasks.cancel_all()
        self._pool.shutdown(wait=True, cancel_futures=True)


def iter_lines(inp: TextIO) -> Iterator[str]:
    """Yield lines from stdin without ever leaving a blocking read pending (Windows pipes).

    On Windows, while one thread has a synchronous ReadFile pending on a pipe,
    GetFileType() on that same handle blocks. The C runtime calls GetFileType on
    the standard handles whenever a native library (NumPy, PyTorch's CUDA DLLs,
    ...) is loaded, so a worker thread importing one would deadlock against
    the reader. We therefore poll with PeekNamedPipe and read only bytes that
    are already available, so a ReadFile never blocks.
    """
    if os.name != "nt":
        yield from inp
        return
    import _winapi
    import msvcrt

    try:
        handle = msvcrt.get_osfhandle(inp.fileno())
        _winapi.PeekNamedPipe(handle, 0)
    except OSError:  # not a pipe (e.g. an interactive console)
        yield from inp
        return

    buf = b""
    idle = 0.002
    while True:
        try:
            available = _winapi.PeekNamedPipe(handle, 0)[0]
        except BrokenPipeError:
            break  # writer closed: the app is shutting us down
        if not available:
            time.sleep(idle)
            idle = min(idle * 2, 0.01)  # back off to 10 ms when quiet
            continue
        idle = 0.002
        data, _ = _winapi.ReadFile(handle, available)
        buf += data
        *lines, buf = buf.split(b"\n")
        for raw in lines:
            yield raw.decode("utf-8", "replace")
    if buf.strip():
        yield buf.decode("utf-8", "replace")


def protocol_stdout() -> TextIO:
    """Reserve the real stdout for protocol messages and send stray prints to stderr.

    Libraries (PyTorch, tqdm, ...) sometimes print to stdout, which would corrupt
    the JSON stream. After this call, ``print`` goes to stderr.
    """
    out = sys.stdout
    sys.stdout = sys.stderr
    return out
