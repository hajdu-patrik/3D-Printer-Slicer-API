"""Memory limit of the geometry worker, and recognizing the failures it causes.

Native libraries (OpenCASCADE, Qhull, libxml2) report a failed allocation as an ordinary error with their
own text or none at all. Without this check such a model would be called invalid, or a step skipped.
"""

import os
import re

OUT_OF_MEMORY_TEXT = re.compile(r"malloc failed|memory allocation|bad_alloc|out ?of ?memory|cannot allocate|insufficient memory", re.I)
NEARLY_EXHAUSTED = 0.9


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


def limit_address_space():
    """Turn runaway allocations into a MemoryError here instead of an out-of-memory kill elsewhere."""
    try:
        import resource
    except ImportError:  # not available on Windows
        return
    limit = _physical_memory_bytes()
    if limit:
        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))


def _address_space_nearly_exhausted():
    try:
        import resource
        limit = resource.getrlimit(resource.RLIMIT_AS)[0]
        if limit == resource.RLIM_INFINITY:
            return False
        with open("/proc/self/status", encoding="ascii") as file_obj:
            peak_kb = next(int(line.split()[1]) for line in file_obj if line.startswith("VmPeak:"))
    except (ImportError, OSError, StopIteration, ValueError):
        return False
    return peak_kb * 1024 >= NEARLY_EXHAUSTED * limit


def is_out_of_memory(exc):
    """True when a failure was caused by the memory limit."""
    return (isinstance(exc, MemoryError)
            or bool(OUT_OF_MEMORY_TEXT.search(str(exc)[:10_000]))
            or _address_space_nearly_exhausted())


def raise_if_out_of_memory(exc):
    """Call first in a broad exception handler: a memory failure must not be handled as something else."""
    if is_out_of_memory(exc):
        raise MemoryError(str(exc)) from exc
