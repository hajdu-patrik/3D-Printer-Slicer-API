"""Mesh preprocessing steps of the slicing pipeline (executed by worker.py).

preprocess_model and transform_model export an STL placed on the build plate (centered in XY,
min Z = 0) and return its metrics: x, y, z, volume_mm3, surface_area_mm2, is_watertight,
triangle_count. No model healing or repair is performed.
"""

import math
import os
import shutil
import zipfile

import numpy as np
import trimesh

from memory_guard import raise_if_out_of_memory
from orient import apply_rotation, find_best_orientation


class SourceGeometryError(Exception):
    """Input could not be read as printable mesh geometry."""


class EmptyGeometryError(SourceGeometryError):
    """Input parsed but contains no faces/vertices."""


class _NoExternalAssets(trimesh.resolvers.Resolver):
    """Refuse every file a model refers to (materials, textures): uploads are single files."""

    def __init__(self):
        """Nothing to configure (abstract in the base class)."""

    def get(self, name):
        raise FileNotFoundError(name)

    def write(self, name, data):
        raise PermissionError(name)

    def keys(self):
        return []

    def namespaced(self, namespace):
        return self


NO_EXTERNAL_ASSETS = _NoExternalAssets()
# Units of the 3MF core specification. A missing or unknown unit means millimeter, as in the slicers.
THREEMF_UNIT_MM = {"micron": 0.001, "centimeter": 10.0, "inch": 25.4, "foot": 304.8, "meter": 1000.0}
EMPTY_GEOMETRY_MESSAGE = "The uploaded file does not contain mesh geometry."


def check_container_size(input_path, max_bytes):
    """Reject a 3MF (ZIP) that would inflate beyond max_bytes, before trimesh reads it into memory.

    The declared sizes are a safe bound: zipfile never returns more bytes than an entry declares.
    """
    try:
        with zipfile.ZipFile(input_path) as archive:
            total = sum(entry.file_size for entry in archive.infolist())
    except (zipfile.BadZipFile, ValueError, NotImplementedError) as exc:
        raise SourceGeometryError(f"Invalid 3MF container. {exc}") from exc
    if total > max_bytes:
        raise SourceGeometryError("The 3MF container exceeds the allowed uncompressed size.")


def load_mesh(input_path):
    """Load a mesh file (STL/OBJ/3MF/PLY) into one Trimesh in millimeters without any repair."""
    os.stat(input_path)  # a missing file is an internal error, trimesh would report it as a bad mesh
    try:
        mesh = trimesh.load(input_path, resolver=NO_EXTERNAL_ASSETS)
    except Exception as exc:
        raise_if_out_of_memory(exc)
        raise SourceGeometryError(f"Invalid mesh file. {exc}") from exc

    is_3mf = os.path.splitext(input_path)[1].lower() == ".3mf"  # the only mesh format that states its unit
    unit_mm = THREEMF_UNIT_MM.get(mesh.metadata.get("units"), 1.0) if is_3mf else 1.0

    if isinstance(mesh, trimesh.Scene):
        if not mesh.geometry or not mesh.graph.nodes_geometry:  # nothing is placed in the scene
            raise EmptyGeometryError(EMPTY_GEOMETRY_MESSAGE)
        mesh = trimesh.util.concatenate(mesh.dump())

    if not isinstance(mesh, trimesh.Trimesh) or len(mesh.faces) == 0 or len(mesh.vertices) == 0:
        raise EmptyGeometryError(EMPTY_GEOMETRY_MESSAGE)
    if unit_mm != 1.0:
        mesh.apply_scale(unit_mm)
    return mesh


def place_on_build_plate(mesh):
    """Center in XY (centroid) and rest the lowest point on Z=0."""
    mesh.apply_translation(-mesh.centroid)
    mesh.apply_translation([0, 0, -float(mesh.bounds[0][2])])


def _metric(value):
    """Round for the API; an overflowed value is reported as 0 (unknown), never as NaN/Infinity."""
    value = float(value)
    return round(value, 4) if math.isfinite(value) else 0.0


def _with_shared_vertices(mesh, source_path):
    """View of the mesh for the watertight check only; the exported model is never touched.

    Parts of one body (for example OBJ material groups) are loaded with their own copies of the common vertices.
    """
    if mesh.is_watertight or source_path.lower().endswith(".stl"):  # the STL loader has merged them already
        return mesh
    merged = mesh.copy()
    merged.merge_vertices(merge_tex=True, merge_norm=True)
    return merged


def build_result(mesh, source_path, **extra):
    """Collect dimensions (from trimesh bounds) and geometry stats."""
    x, y, z = mesh.extents
    solid = _with_shared_vertices(mesh, source_path)
    watertight = bool(solid.is_watertight)
    result = {
        "x": _metric(x),
        "y": _metric(y),
        "z": _metric(z),
        "volume_mm3": _metric(abs(solid.volume)) if watertight else 0.0,
        "surface_area_mm2": _metric(mesh.area),
        "is_watertight": watertight,
        "triangle_count": int(len(mesh.faces)),
    }
    result.update(extra)
    return result


def _unknown_dimensions():
    """Metrics of an STL without geometry; the API reports it as MODEL_DIMENSIONS_UNAVAILABLE."""
    return {
        "x": 0.0, "y": 0.0, "z": 0.0,
        "volume_mm3": 0.0, "surface_area_mm2": 0.0,
        "is_watertight": False, "triangle_count": 0,
        "auto_oriented": False,
    }


def preprocess_model(input_path, output_path, technology="FDM", auto_orient=True, *,
                     empty_is_unknown=False, max_container_bytes=None):
    """Load, optionally orient, place on plate, export STL and return its metrics.

    empty_is_unknown: an empty direct STL upload is a dimension problem, not a converter failure.
    max_container_bytes: limit for the uncompressed content of a 3MF file.
    """
    if max_container_bytes and input_path.endswith(".3mf"):
        check_container_size(input_path, max_container_bytes)
    try:
        mesh = load_mesh(input_path)
    except EmptyGeometryError:
        if not empty_is_unknown:
            raise
        shutil.copyfile(input_path, output_path)
        return _unknown_dimensions()

    extra = {"auto_oriented": False}
    if auto_orient:
        try:
            rotation, details = find_best_orientation(mesh, technology)
            apply_rotation(mesh, rotation)
            extra = {
                "auto_oriented": details["candidate_index"] != 0,
                "overhang_area_mm2": _metric(details["overhang_area_mm2"]),
            }
        except Exception as exc:
            raise_if_out_of_memory(exc)  # skipping it would silently change the print time and price
            print(f"[PYTHON PREPROCESS] Warning: orientation skipped ({exc}).")
    place_on_build_plate(mesh)
    mesh.export(output_path)
    return build_result(mesh, input_path, **extra)


def transform_model(input_path, output_path, scale, rotate_deg):
    """Scale (about centroid), rotate X->Y->Z, place on plate, export and return metrics."""
    if any(s <= 0 or not math.isfinite(s) for s in scale):
        raise ValueError("Scale factors must be positive values.")
    mesh = load_mesh(input_path)
    mesh.apply_translation(-mesh.centroid)
    matrix = np.eye(4)
    matrix[0, 0], matrix[1, 1], matrix[2, 2] = scale
    mesh.apply_transform(matrix)
    for angle, axis in zip(rotate_deg, ([1, 0, 0], [0, 1, 0], [0, 0, 1])):
        if abs(angle) >= 1e-12:
            mesh.apply_transform(trimesh.transformations.rotation_matrix(math.radians(angle), axis))
    place_on_build_plate(mesh)
    mesh.export(output_path)
    return build_result(mesh, input_path)
