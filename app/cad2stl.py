"""CAD-to-STL conversion (STEP/IGES) without any automatic healing or shape correction."""

import os

import gmsh

from memory_guard import raise_if_out_of_memory

# The import format is always chosen here and passed to gmsh explicitly. gmsh must never infer it from
# the file name: anything it does not recognise is executed as a gmsh script.
CAD_FORMATS = {".step": "step", ".stp": "step", ".igs": "iges", ".iges": "iges"}

# Tessellation quality: curvature-adaptive sizing relative to the part size.
ELEMENTS_PER_FULL_CIRCLE = 24      # Mesh.MeshSizeFromCurvature: elements per 2*pi of curvature
MAX_SIZE_DIAGONAL_DIVISOR = 20.0   # MeshSizeMax = bounding-box diagonal / 20
MIN_SIZE_DIAGONAL_DIVISOR = 2000.0  # MeshSizeMin = bounding-box diagonal / 2000


class CadConversionError(Exception):
    """The uploaded CAD file cannot be converted as it is."""


def _reject_html(path):
    """Reject files that are actually downloaded HTML pages."""
    with open(path, "rb") as file_obj:
        header = file_obj.read(256).decode("ascii", errors="ignore").lower()
    if "<!doctype html" in header or "<html" in header:
        raise CadConversionError("The uploaded file is an HTML page, not a CAD export.")


def _disable_geometry_healing():
    """Keep gmsh OCC import free of any automatic shape healing (source fidelity)."""
    for option in (
        "Geometry.OCCFixDegenerated",
        "Geometry.OCCFixSmallEdges",
        "Geometry.OCCFixSmallFaces",
        "Geometry.OCCSewFaces",
        "Geometry.OCCMakeSolids",
    ):
        gmsh.option.setNumber(option, 0)


def _apply_adaptive_mesh_sizes():
    """Set mesh sizes from the model bounding box and surface curvature."""
    min_x, min_y, min_z, max_x, max_y, max_z = gmsh.model.getBoundingBox(-1, -1)
    diagonal = ((max_x - min_x) ** 2 + (max_y - min_y) ** 2 + (max_z - min_z) ** 2) ** 0.5
    if diagonal <= 0:
        raise CadConversionError("The CAD model has an empty bounding box.")

    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", ELEMENTS_PER_FULL_CIRCLE)
    gmsh.option.setNumber("Mesh.MeshSizeMax", diagonal / MAX_SIZE_DIAGONAL_DIVISOR)
    gmsh.option.setNumber("Mesh.MeshSizeMin", diagonal / MIN_SIZE_DIAGONAL_DIVISOR)
    # Size comes from curvature and bounding box only, not from point/boundary sizes.
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 1)


def convert_cad_to_stl(input_path, output_path):
    """Convert a STEP/IGES file to STL.

    Raises:
        FileNotFoundError: The input does not exist.
        CadConversionError: The file is not a supported or convertible CAD model.
    """
    input_path = os.path.abspath(input_path)
    cad_format = CAD_FORMATS.get(os.path.splitext(input_path)[1].lower())
    if cad_format is None:
        raise CadConversionError("Unsupported CAD file extension.")
    _reject_html(input_path)

    gmsh.initialize(readConfigFiles=False)
    try:
        gmsh.option.setNumber("General.Terminal", 1)
        gmsh.option.setNumber("General.Verbosity", 2)
        _disable_geometry_healing()

        gmsh.model.occ.importShapes(input_path, highestDimOnly=False, format=cad_format)
        gmsh.model.occ.synchronize()
        _apply_adaptive_mesh_sizes()
        gmsh.model.mesh.generate(2)
        gmsh.write(os.path.abspath(output_path))
    except CadConversionError:
        raise
    except Exception as exc:
        raise_if_out_of_memory(exc)
        raise CadConversionError(f"Could not convert this CAD file. {exc}") from exc
    finally:
        gmsh.finalize()
