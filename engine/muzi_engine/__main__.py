"""Entry point: ``python -m muzi_engine``. Speaks JSON-RPC on stdin/stdout, logs to stderr."""

from __future__ import annotations

import logging
import sys

from . import __version__, methods
from .rpc import Server, protocol_stdout


def main() -> int:
    out = protocol_stdout()
    logging.basicConfig(
        stream=sys.stderr,
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    sys.stdin.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    out.reconfigure(encoding="utf-8")  # type: ignore[union-attr]

    server = Server(out)
    methods.register(server)
    logging.getLogger("muzi").info("Muzi engine %s ready (Python %s)", __version__, sys.version.split()[0])
    server.serve(sys.stdin)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
