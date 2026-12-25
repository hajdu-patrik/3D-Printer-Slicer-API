"""Geometry worker: runs the Python steps of ONE slice request in a single, already warm process.

Importing numpy/trimesh/gmsh costs far more than most of the actual work, so the API keeps a worker
started ahead of time. A worker serves one request and is then discarded, which keeps untrusted
models isolated from each other exactly like one process per step did.

Protocol: one JSON object per line. Request {"op": name, "args": {...}} on stdin, response
{"ok": true, "result": {...}} or {"ok": false, "code": ..., "error": ...} on stdout. Anything else the
steps or native libraries print goes to stderr.
"""

import json
import os
import sys

# Must be set before numpy is imported: the matrices are tiny, extra BLAS threads only cost start-up time.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

INVALID_SOURCE_GEOMETRY = "INVALID_SOURCE_GEOMETRY"
MODEL_MEMORY_LIMIT_EXCEEDED = "MODEL_MEMORY_LIMIT_EXCEEDED"
PROCESSING_FAILED = "PROCESSING_FAILED"
MAX_ERROR_CHARS = 2000  # parsers quote the offending input, which can be as large as the upload


def _physical_memory_bytes():
    """Memory available to this container (cgroup v2 limit) or machine; None when unknown."""
    limits = []
    try:
        limits.append(os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE"))
        with open("/sys/fs/cgroup/memory.max", encoding="ascii") as file_obj:
            limits.append(int(file_obj.read()))
    except (AttributeError, OSError, ValueError):
        pass
    return min(limits, default=None)


def _limit_address_space():
    """Turn runaway allocations into a MemoryError here instead of an out-of-memory kill elsewhere."""
    try:
        import resource
    except ImportError:  # not available on Windows
        return
    limit = _physical_memory_bytes()
    if limit:
        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))


def _convert_cad(args):
    from cad2stl import convert_cad_to_stl
    convert_cad_to_stl(args["input"], args["output"])
    return {}


def _preprocess(args):
    from preprocess import preprocess_model
    return preprocess_model(
        args["input"], args["output"], args["technology"], args["autoOrient"],
        empty_is_unknown=args["emptyIsUnknown"], max_container_bytes=args["maxContainerBytes"])


def _transform(args):
    from preprocess import transform_model
    return transform_model(args["input"], args["output"], args["scale"], args["rotate"])


def _preview(args):
    from preprocess import load_mesh
    from preview_render import render_preview
    width, height = render_preview(load_mesh(args["input"]), args["output"])
    return {"width": width, "height": height, "format": "png"}


OPERATIONS = {
    "convertCad": _convert_cad,
    "preprocess": _preprocess,
    "transform": _transform,
    "preview": _preview,
}


def _failure(code, message):
    return {"ok": False, "code": code, "error": message[:MAX_ERROR_CHARS]}


def _handle(request):
    from cad2stl import CadConversionError
    from preprocess import SourceGeometryError
    try:
        return {"ok": True, "result": OPERATIONS[request["op"]](request["args"])}
    except (CadConversionError, SourceGeometryError) as exc:
        return _failure(INVALID_SOURCE_GEOMETRY, str(exc))
    except MemoryError as exc:
        return _failure(MODEL_MEMORY_LIMIT_EXCEEDED, f"{request['op']} ran out of memory. {exc}")
    except Exception as exc:
        return _failure(PROCESSING_FAILED, f"{request['op']} failed. {type(exc).__name__}: {exc}")


def main():
    # Reserve the real stdout for the protocol; stray prints (also from native code) go to stderr.
    protocol = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
    os.dup2(2, 1)
    _limit_address_space()

    # Warm-up: everything a request may need is imported before the first line arrives.
    import cad2stl  # noqa: F401
    import preprocess  # noqa: F401
    import preview_render  # noqa: F401

    for line in sys.stdin:
        protocol.write(json.dumps(_handle(json.loads(line))) + "\n")
        protocol.flush()


if __name__ == "__main__":
    main()
