import tempfile
import unittest
from pathlib import Path

import aircraft_skin_adapter as adapter


class AdapterTests(unittest.TestCase):
    def test_csv_keeps_ids_exact_and_merges_countries(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            france = root / "france_air.csv"
            usa = root / "usa_air.csv"
            france.write_text("unit_id;name\nv_10_02;Aircraft\nshared_id;One\n", encoding="utf-8")
            usa.write_text("unit_id;name\nshared_id;Two\n", encoding="utf-8")

            aircraft = adapter.load_aircraft([france, usa])

            self.assertIn("v_10_02", aircraft)
            self.assertEqual(aircraft["shared_id"], {"FRANCE", "USA"})

    def test_target_template_rewrites_files_without_touching_source(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "source skin"
            source.mkdir()
            (source / "source.blk").write_text("old BLK", encoding="utf-8")
            (source / "skin.dds").write_bytes(b"texture")
            template = root / "v_10_02.blk"
            template.write_text(
                'replace_tex{ from:t="target_c*" to:t="template.dds" }\n',
                encoding="utf-8",
            )

            output = adapter.adapt_skin(
                source,
                template,
                "v_10_02",
                root,
                {"target_c*": "skin.dds"},
            )

            self.assertEqual(
                (output / "v_10_02.blk").read_text(encoding="utf-8"),
                'replace_tex{ from:t="target_c*" to:t="skin.dds" }\n',
            )
            self.assertEqual((output / "skin.dds").read_bytes(), b"texture")
            self.assertFalse((output / "source.blk").exists())
            self.assertTrue((source / "source.blk").exists())

    def test_missing_mapping_fails_before_output_creation(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "source"
            source.mkdir()
            (source / "source.blk").write_text("old", encoding="utf-8")
            template = root / "target.blk"
            template.write_text(
                'replace_tex{ from:t="target_c*" to:t="missing.dds" }',
                encoding="utf-8",
            )

            with self.assertRaisesRegex(adapter.AdapterError, "Kaynak dokusu"):
                adapter.adapt_skin(source, template, "target", root, {})

            self.assertEqual(sorted(path.name for path in root.iterdir()), [
                "source",
                "target.blk",
            ])

    def test_rejects_texture_path_outside_skin(self):
        with self.assertRaisesRegex(adapter.AdapterError, "Güvenli olmayan"):
            adapter.safe_relative_path("../outside.dds")

    def test_rejects_target_ids_that_could_escape_output_folder(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "source"
            source.mkdir()
            (source / "source.blk").write_text("old", encoding="utf-8")
            template = root / "target.blk"
            template.write_text("replace_tex{ from:t=\"x\" to:t=\"x.dds\" }", encoding="utf-8")

            with self.assertRaisesRegex(adapter.AdapterError, "güvenli"):
                adapter.adapt_skin(source, template, "..", root, {})

    def test_refuses_to_write_output_inside_source_skin(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "source"
            source.mkdir()
            (source / "source.blk").write_text("old", encoding="utf-8")
            template = root / "target.blk"
            template.write_text(
                'replace_tex{ from:t="target_c*" to:t="skin.dds" }',
                encoding="utf-8",
            )
            (source / "skin.dds").write_bytes(b"texture")

            with self.assertRaisesRegex(adapter.AdapterError, "içinde olamaz"):
                adapter.adapt_skin(source, template, "target", source, {})


if __name__ == "__main__":
    unittest.main()
