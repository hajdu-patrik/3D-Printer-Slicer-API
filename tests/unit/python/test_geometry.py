"""Unit tests of the Python geometry steps. Run: python -m unittest discover -s tests/unit/python"""

import io
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from unittest import mock
from pathlib import Path

# APP_DIR=/app runs the tests against the code inside the container image.
APP_DIR = Path(os.environ.get("APP_DIR") or Path(__file__).resolve().parents[3] / "app")
sys.path.insert(0, str(APP_DIR))

import gmsh  # noqa: E402
import numpy as np  # noqa: E402
import trimesh  # noqa: E402

import memory_guard  # noqa: E402
import worker  # noqa: E402
from cad2stl import CadConversionError, convert_cad_to_stl  # noqa: E402
from preprocess import (  # noqa: E402
    EmptyGeometryError, SourceGeometryError, load_mesh, preprocess_model, transform_model)
from preview_render import render_preview  # noqa: E402

THREEMF_MODEL = """<?xml version="1.0" encoding="UTF-8"?>
{doctype}<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">{title}</metadata>
<resources><object id="1" type="model"><mesh>
<vertices><vertex x="0" y="0" z="0"/><vertex x="9" y="0" z="0"/><vertex x="0" y="9" z="0"/><vertex x="0" y="0" z="9"/></vertices>
<triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="0" v2="3" v3="2"/><triangle v1="1" v2="2" v3="3"/></triangles>
</mesh></object></resources><build><item objectid="1"/></build></model>"""


class GeometryTestCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)

    def path(self, name):
        return str(self.dir / name)

    def write(self, name, content):
        (self.dir / name).write_text(content, encoding="utf-8")
        return self.path(name)


class CadConversionTests(GeometryTestCase):
    def create_cad(self, name):
        gmsh.initialize(readConfigFiles=False)
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.occ.addBox(0, 0, 0, 10, 20, 30)
        gmsh.model.occ.synchronize()
        gmsh.write(self.path(name))
        gmsh.finalize()
        return self.path(name)

    def test_converts_step_and_iges(self):
        for name in ("box.step", "box.iges"):
            with self.subTest(name):
                convert_cad_to_stl(self.create_cad(name), self.path("out.stl"))
                self.assertEqual([round(v, 3) for v in trimesh.load(self.path("out.stl")).extents], [10, 20, 30])

    def test_extension_case_does_not_change_the_parser(self):
        source = Path(self.create_cad("box.step"))
        mixed = source.rename(self.dir / "Mixed.StP")
        convert_cad_to_stl(str(mixed), self.path("out.stl"))
        self.assertGreater(len(trimesh.load(self.path("out.stl")).faces), 0)

    def test_only_cad_data_is_accepted(self):
        content = 'Merge "other.stl";\nPrintf("text") > "created.txt";\n'
        for name in ("a.step", "a.StP", "a.igs", "a.IgS"):
            with self.subTest(name), self.assertRaises(CadConversionError):
                convert_cad_to_stl(self.write(name, content), self.path("out.stl"))
        for name in ("a.geo", "a.msh", "a"):
            with self.subTest(name), self.assertRaisesRegex(CadConversionError, "Unsupported CAD file extension"):
                convert_cad_to_stl(self.write(name, content), self.path("out.stl"))
        self.assertEqual(list(self.dir.glob("created*")), [])

    def test_html_download_is_rejected(self):
        with self.assertRaisesRegex(CadConversionError, "HTML page"):
            convert_cad_to_stl(self.write("a.step", "<!DOCTYPE html><html></html>"), self.path("out.stl"))


class MeshTests(GeometryTestCase):
    def create_3mf(self, name, title="part", doctype=""):
        with zipfile.ZipFile(self.path(name), "w") as archive:
            archive.writestr("3D/3dmodel.model", THREEMF_MODEL.format(title=title, doctype=doctype))
        return self.path(name)

    def test_preprocess_reports_exact_metrics(self):
        trimesh.creation.box((10, 20, 30)).export(self.path("box.stl"))
        result = preprocess_model(self.path("box.stl"), self.path("out.stl"), "FDM", False)
        self.assertEqual((result["x"], result["y"], result["z"]), (10.0, 20.0, 30.0))
        self.assertEqual((result["volume_mm3"], result["surface_area_mm2"]), (6000.0, 2200.0))
        self.assertTrue(result["is_watertight"])
        self.assertAlmostEqual(trimesh.load(self.path("out.stl")).bounds[0][2], 0)

    def test_transform_scales_and_rotates(self):
        trimesh.creation.box((10, 20, 30)).export(self.path("box.stl"))
        result = transform_model(self.path("box.stl"), self.path("out.stl"), [2, 1, 1], [90, 0, 0])
        self.assertEqual((result["x"], result["y"], result["z"]), (20.0, 30.0, 20.0))
        for scale in ([0, 1, 1], [-1, 1, 1], [math.inf, 1, 1], [math.nan, 1, 1]):
            with self.assertRaises(ValueError):
                transform_model(self.path("box.stl"), self.path("out.stl"), scale, [0, 0, 0])

    def test_metrics_are_always_valid_json(self):
        trimesh.creation.box((10, 20, 30)).export(self.path("box.stl"))
        result = transform_model(self.path("box.stl"), self.path("out.stl"), [1e30, 1e30, 1e30], [0, 0, 0])
        json.dumps(result, allow_nan=False)

    def test_open_mesh_is_not_repaired(self):
        mesh = trimesh.creation.box((10, 10, 10))
        mesh.update_faces([False] + [True] * 11)
        mesh.export(self.path("open.stl"))
        result = preprocess_model(self.path("open.stl"), self.path("out.stl"), "FDM", False)
        self.assertEqual((result["triangle_count"], result["is_watertight"], result["volume_mm3"]), (11, False, 0.0))

    def test_unreadable_and_empty_meshes(self):
        with self.assertRaises(SourceGeometryError):
            load_mesh(self.write("bad.ply", "not a mesh"))
        empty = self.write("empty.stl", "solid empty\nendsolid empty\n")
        with self.assertRaises(EmptyGeometryError):
            preprocess_model(empty, self.path("out.stl"))
        self.assertEqual(preprocess_model(empty, self.path("out.stl"), empty_is_unknown=True)["x"], 0.0)

    def test_files_next_to_the_model_are_never_read(self):
        self.write("secret.mtl", "newmtl m\nmap_Kd secret.png\n")
        source = self.write("a.obj", "mtllib secret.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl m\nf 1 2 3\n")
        opened = []
        sys.addaudithook(lambda event, args: opened.append(str(args[0])) if event == "open" else None)
        self.assertEqual(len(load_mesh(source).faces), 1)
        self.assertTrue(any(name.endswith("a.obj") for name in opened))
        self.assertFalse(any("secret" in name for name in opened))

    def test_xml_entities_are_not_expanded(self):
        secret = Path(self.write("secret.txt", "TOP-SECRET")).as_uri()
        doctype = f'<!DOCTYPE model [<!ENTITY leak SYSTEM "{secret}">]>'
        try:
            mesh = load_mesh(self.create_3mf("xxe.3mf", "&leak;", doctype))
        except SourceGeometryError as exc:
            self.assertNotIn("TOP-SECRET", str(exc))
        else:
            self.assertNotIn("TOP-SECRET", str(mesh.metadata))
        self.assertEqual(len(load_mesh(self.create_3mf("ok.3mf")).faces), 4)

    def test_3mf_units_are_converted_to_millimeters(self):
        box = trimesh.creation.box((1, 2, 3))
        tray = trimesh.Scene([box, box.copy().apply_translation([5, 0, 0])]).export(file_type="3mf")
        with zipfile.ZipFile(io.BytesIO(tray)) as archive:
            parts = {name: archive.read(name) for name in archive.namelist()}
        millimeter = b'unit="millimeter"'
        self.assertEqual(sum(millimeter in content for content in parts.values()), 1)
        cases = {b'unit="millimeter"': 1, b"": 1, b'unit="parsec"': 1, b'unit="micron"': 0.001, b'unit="centimeter"': 10,
                 b'unit="inch"': 25.4, b'unit="foot"': 304.8, b'unit="meter"': 1000}
        for unit, factor in cases.items():
            with self.subTest(unit=unit):
                source = self.path("unit.3MF")
                with zipfile.ZipFile(source, "w") as archive:
                    for name, content in parts.items():
                        archive.writestr(name, content.replace(millimeter, unit))
                np.testing.assert_allclose(load_mesh(source).extents, np.array([6, 2, 3]) * factor)
                result = preprocess_model(source, self.path("o.stl"), auto_orient=False)
                np.testing.assert_allclose([result["x"], result["y"], result["z"]], np.array([6, 2, 3]) * factor, atol=1e-4)
                self.assertTrue(result["is_watertight"])

    def test_a_3mf_without_build_items_is_empty_geometry(self):
        with zipfile.ZipFile(self.create_3mf("part.3mf")) as archive:
            model = archive.read("3D/3dmodel.model").decode()
        self.assertIn("<build>", model)
        with zipfile.ZipFile(self.path("empty.3mf"), "w") as archive:
            archive.writestr("3D/3dmodel.model", re.sub(r"<build>.*</build>", "<build></build>", model, flags=re.S))
        with self.assertRaises(SourceGeometryError):
            load_mesh(self.path("empty.3mf"))

    def test_3mf_container_size_is_checked_before_parsing(self):
        source = self.create_3mf("part.3mf")
        with zipfile.ZipFile(source, "a", zipfile.ZIP_DEFLATED) as archive:
            for index in range(600):
                archive.writestr(f"Metadata/{index}.txt", "x")
        self.assertEqual(preprocess_model(source, self.path("o.stl"), max_container_bytes=5000)["triangle_count"], 4)
        with zipfile.ZipFile(source, "a", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("Metadata/big.bin", b"0" * 5000)
        with self.assertRaisesRegex(SourceGeometryError, "allowed uncompressed size"):
            preprocess_model(source, self.path("o.stl"), max_container_bytes=5000)
        with self.assertRaises(SourceGeometryError):
            preprocess_model(self.write("no-zip.3mf", "PK"), self.path("o.stl"), max_container_bytes=5000)

    def test_a_3mf_cannot_inflate_beyond_its_declared_size(self):
        source = Path(self.path("forged.3mf"))
        with zipfile.ZipFile(source, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("3D/3dmodel.model", b" " * 5_000_000)
        data = bytearray(source.read_bytes())
        size_at = data.index(b"PK\x01\x02") + 24
        data[size_at:size_at + 4] = (10).to_bytes(4, "little")
        source.write_bytes(data)
        with self.assertRaises(SourceGeometryError):
            preprocess_model(str(source), self.path("o.stl"), max_container_bytes=5000)

    def test_running_out_of_memory_is_never_reported_as_bad_geometry(self):
        trimesh.creation.box((10, 20, 30)).export(self.path("box.stl"))
        for target in ("preprocess.trimesh.load", "preprocess.find_best_orientation", "orient._hull_candidate_rotations"):
            with self.subTest(target), mock.patch(target, side_effect=MemoryError), self.assertRaises(MemoryError):
                preprocess_model(self.path("box.stl"), self.path("o.stl"))
        with mock.patch("cad2stl.gmsh.model.occ.importShapes", side_effect=MemoryError), self.assertRaises(MemoryError):
            convert_cad_to_stl(self.write("a.step", "ISO-10303-21;"), self.path("o.stl"))
        with mock.patch.dict(worker.OPERATIONS, transform=mock.Mock(side_effect=MemoryError)):
            self.assertEqual(worker._handle({"op": "transform", "args": {}})["code"], "MODEL_MEMORY_LIMIT_EXCEEDED")

    def test_native_allocation_failures_count_as_out_of_memory(self):
        for text in ("Standard_MMgrRaw::Allocate(): malloc failed", "std::bad_alloc", "Memory allocation failed : xmlSAX2"):
            self.assertTrue(memory_guard.is_out_of_memory(RuntimeError(text)), text)
        self.assertFalse(memory_guard.is_out_of_memory(RuntimeError("Could not read file")))
        with mock.patch("cad2stl.gmsh.model.occ.importShapes", side_effect=Exception("malloc failed")):
            with self.assertRaises(MemoryError):
                convert_cad_to_stl(self.write("a.step", "ISO-10303-21;"), self.path("o.stl"))

    @unittest.skipUnless(sys.platform == "linux", "needs an address-space limit")
    def test_silent_failures_at_the_memory_limit_count_as_out_of_memory(self):
        code = ("import resource, memory_guard\n"
                "resource.setrlimit(resource.RLIMIT_AS, (300 << 20, 300 << 20))\n"
                "print(memory_guard.is_out_of_memory(Exception('')))\n"
                "block = bytearray(255 << 20)\ndel block\n"
                "print(memory_guard.is_out_of_memory(Exception('')))\n")
        output = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=APP_DIR, check=True).stdout
        self.assertEqual(output.split(), ["False", "True"])

    def test_metrics_see_one_closed_body_across_material_groups(self):
        lines = trimesh.creation.box((10, 20, 30)).export(file_type="obj").splitlines()
        faces = [line for line in lines if line.startswith("f ")]
        others = [line for line in lines if not line.startswith("f ")]
        source = self.write("two.obj", "\n".join(others + ["usemtl a"] + faces[:6] + ["usemtl b"] + faces[6:]) + "\n")
        result = preprocess_model(source, self.path("o.stl"), auto_orient=False)
        self.assertEqual((result["is_watertight"], result["volume_mm3"], result["triangle_count"]), (True, 6000.0, 12))

        source = self.write("open.obj", "\n".join(others + ["usemtl a"] + faces[:6] + ["usemtl b"] + faces[6:11]) + "\n")
        self.assertFalse(preprocess_model(source, self.path("o.stl"), auto_orient=False)["is_watertight"])

    def test_preview_is_a_png(self):
        width, height = render_preview(trimesh.creation.icosphere(), self.path("p.png"))
        self.assertGreater(min(width, height), 0)
        self.assertEqual((self.dir / "p.png").read_bytes()[:8], b"\x89PNG\r\n\x1a\n")


class WorkerProtocolTests(GeometryTestCase):
    def test_one_reply_per_request_and_clean_stdout(self):
        trimesh.creation.box((10, 20, 30)).export(self.path("box.stl"))
        requests = [
            {"op": "preprocess", "args": {"input": self.path("box.stl"), "output": self.path("out.stl"),
                                          "technology": "FDM", "autoOrient": True, "emptyIsUnknown": True, "maxContainerBytes": 1000}},
            {"op": "preview", "args": {"input": self.path("out.stl"), "output": self.path("p.png")}},
            {"op": "convertCad", "args": {"input": self.write("a.step", "nonsense"), "output": self.path("c.stl")}},
            {"op": "transform", "args": {"input": self.path("missing.stl"), "output": self.path("t.stl"),
                                         "scale": [1, 1, 1], "rotate": [0, 0, 0]}},
            {"op": "unknown", "args": {}},
            {"op": "preprocess", "args": {
                "input": self.write("token.ply", "ply\nformat ascii 1.0\nelement vertex 1\nproperty "
                                    + "\x01" * 1_000_000 + " x\nend_header\n0\n"),
                "output": self.path("t.stl"), "technology": "FDM", "autoOrient": True, "emptyIsUnknown": False, "maxContainerBytes": 1000}},
        ]
        process = subprocess.run(
            [sys.executable, str(APP_DIR / "worker.py")], input="".join(json.dumps(r) + "\n" for r in requests),
            capture_output=True, text=True, timeout=120, check=True)
        replies = [json.loads(line) for line in process.stdout.splitlines()]
        self.assertEqual([reply["ok"] for reply in replies], [True, True, False, False, False, False])
        self.assertEqual(replies[0]["result"]["triangle_count"], 12)
        self.assertEqual(replies[1]["result"]["format"], "png")
        self.assertEqual([reply["code"] for reply in replies[2:]],
                         ["INVALID_SOURCE_GEOMETRY", "PROCESSING_FAILED", "PROCESSING_FAILED", "INVALID_SOURCE_GEOMETRY"])
        self.assertLess(max(map(len, process.stdout.splitlines())), 20_000)


if __name__ == "__main__":
    unittest.main()
