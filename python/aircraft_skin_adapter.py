#!/usr/bin/env python3
"""Adapt a local War Thunder skin using an explicit target aircraft BLK template."""

import argparse
import csv
import re
import shutil
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
REPLACE_BLOCK = re.compile(r"replace_tex\s*\{[^{}]*\}", re.IGNORECASE | re.DOTALL)
FIELD_PATTERN = {
    "from": re.compile(r'\bfrom\s*:\s*t\s*=\s*"([^"]+)"', re.IGNORECASE),
    "to": re.compile(r'\bto\s*:\s*t\s*=\s*"([^"]+)"', re.IGNORECASE),
}
INVALID_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class AdapterError(ValueError):
    pass


def load_aircraft(csv_paths):
    aircraft = {}
    for path in csv_paths:
        with Path(path).open("r", encoding="utf-8-sig", newline="") as stream:
            rows = csv.reader(stream, delimiter=";")
            header = next(rows, [])
            if not header or header[0].strip().lower() != "unit_id":
                raise AdapterError(f'{path}: ilk sütun "unit_id" olmalı')
            country = Path(path).stem.removesuffix("_air").upper()
            for row in rows:
                if not row or not row[0].strip():
                    continue
                model_id = row[0]
                aircraft.setdefault(model_id, set()).add(country)
    return aircraft


def list_skin_folders(root):
    folders = set()
    for blk in root.rglob("*.blk"):
        folder = blk.parent
        if folder == root or folder.name.lower().startswith("template_"):
            continue
        if " - adapted for " in folder.name.lower():
            continue
        folders.add(folder)
    return sorted(folders, key=lambda path: str(path).lower())


def safe_relative_path(value):
    normalized = value.replace("\\", "/")
    candidate = Path(normalized)
    if (
        not normalized
        or candidate.is_absolute()
        or candidate.drive
        or any(character in '<>:"|?*' or ord(character) < 32 for character in normalized)
        or any(
            part in ("", ".", "..") for part in normalized.split("/")
        )
    ):
        raise AdapterError(f"Güvenli olmayan doku yolu: {value}")
    return candidate


def parse_mappings(items):
    mappings = {}
    for item in items:
        slot, separator, source = item.partition("=")
        if not separator or not slot or not source:
            raise AdapterError(f"--map biçimi slot=dosya olmalı: {item}")
        mappings[slot] = source
    return mappings


def resolve_texture(source_root, explicit_mappings, slot, template_file):
    selected = explicit_mappings.get(slot)
    if selected is None:
        selected = explicit_mappings.get(slot.removesuffix("*"))
    if selected is None:
        selected = template_file

    relative = safe_relative_path(selected)
    source_root = source_root.resolve()
    texture = (source_root / relative).resolve()
    try:
        texture.relative_to(source_root)
    except ValueError as error:
        raise AdapterError(f"Kaynak skin dışına çıkan doku yolu: {selected}") from error
    if not texture.is_file():
        raise AdapterError(f"Kaynak dokusu bulunamadı: {selected}")
    return relative.as_posix()


def build_target_blk(template_text, source_root, explicit_mappings, interactive=False):
    blocks = list(REPLACE_BLOCK.finditer(template_text))
    if not blocks:
        raise AdapterError("Hedef BLK içinde replace_tex bloğu bulunamadı")

    replacements = []
    available_textures = sorted(
        path.relative_to(source_root).as_posix()
        for path in source_root.rglob("*")
        if path.is_file() and path.suffix.lower() not in (".blk", ".txt")
    )
    for match in blocks:
        block = match.group(0)
        from_match = FIELD_PATTERN["from"].search(block)
        to_match = FIELD_PATTERN["to"].search(block)
        if from_match is None or to_match is None:
            raise AdapterError("replace_tex bloğunda from:t veya to:t alanı eksik")
        slot = from_match.group(1)
        template_file = to_match.group(1)
        try:
            texture = resolve_texture(
                source_root, explicit_mappings, slot, template_file
            )
        except AdapterError:
            if not interactive:
                raise
            print(f"\nHedef yuva: {slot}")
            print(f"Şablondaki dosya: {template_file} (kaynakta bulunamadı)")
            for index, name in enumerate(available_textures, start=1):
                print(f"{index}. {name}")
            selection = input("Kullanılacak kaynak doku numarası: ").strip()
            try:
                texture = available_textures[int(selection) - 1]
            except (ValueError, IndexError) as error:
                raise AdapterError("Geçersiz doku seçimi; çıktı oluşturulmadı") from error
            resolve_texture(source_root, {slot: texture}, slot, template_file)

        updated_block, count = FIELD_PATTERN["to"].subn(
            lambda field: field.group(0)[: field.start(1) - field.start()]
            + texture
            + field.group(0)[field.end(1) - field.start() :],
            block,
            count=1,
        )
        if count != 1:
            raise AdapterError(f"Hedef yuva güncellenemedi: {slot}")
        replacements.append((match.start(), match.end(), updated_block))

    output = template_text
    for start, end, block in reversed(replacements):
        output = output[:start] + block + output[end:]
    return output


def unique_output_folder(source, target_id, output_root):
    name = f"{source.name} - adapted for {target_id}"
    candidate = output_root / name
    index = 2
    while candidate.exists():
        candidate = output_root / f"{name} ({index})"
        index += 1
    return candidate


def adapt_skin(source, template, target_id, output_root, mappings, interactive=False):
    source = Path(source).resolve()
    template = Path(template).resolve()
    output_root = Path(output_root).resolve()
    if not source.is_dir():
        raise AdapterError(f"Kaynak skin klasörü bulunamadı: {source}")
    if (
        not target_id
        or target_id in (".", "..")
        or target_id != target_id.strip()
        or INVALID_NAME.search(target_id)
        or Path(target_id).name != target_id
    ):
        raise AdapterError("Hedef uçak ID'si güvenli bir dosya adı değil; ID değiştirilmedi.")
    if not template.is_file() or template.suffix.lower() != ".blk":
        raise AdapterError(f"Hedef BLK şablonu bulunamadı: {template}")
    try:
        template.relative_to(source)
    except ValueError:
        pass
    else:
        raise AdapterError("Hedef BLK şablonu kaynak skin klasörünün dışında olmalı")
    try:
        output_root.relative_to(source)
    except ValueError:
        pass
    else:
        raise AdapterError("Çıktı üst klasörü kaynak skin klasörünün içinde olamaz")
    if any(path.is_symlink() for path in source.rglob("*")):
        raise AdapterError("Kaynak skin içindeki sembolik bağlantılar kopyalanmıyor")
    if template.stem != target_id:
        raise AdapterError(
            f"Şablon adı '{template.stem}', seçili uçak ID'si '{target_id}'. "
            "ID'ler değiştirilmez; doğru uçağın BLK şablonunu seç."
        )
    if not any(path.is_file() and path.suffix.lower() == ".blk" for path in source.rglob("*")):
        raise AdapterError("Kaynak klasöründe skin BLK dosyası bulunamadı")

    template_text = template.read_text(encoding="utf-8-sig")
    target_text = build_target_blk(
        template_text, source, mappings, interactive=interactive
    )
    output = unique_output_folder(source, target_id, output_root)

    def ignore_blks(_directory, names):
        return [name for name in names if Path(name).suffix.lower() == ".blk"]

    output_root.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".skin-adapter-", dir=output_root))
    try:
        shutil.copytree(source, staging, ignore=ignore_blks, dirs_exist_ok=True)
        (staging / f"{target_id}.blk").write_text(target_text, encoding="utf-8")
        staging.rename(output)
    except (OSError, UnicodeError) as error:
        try:
            shutil.rmtree(staging)
        except OSError as cleanup_error:
            raise AdapterError(
                f"Çıktı oluşturulamadı: {error}; geçici klasör temizlenemedi: "
                f"{staging} ({cleanup_error})"
            ) from error
        raise
    return output


def choose(options, prompt):
    if not options:
        raise AdapterError("Seçilebilecek öğe yok")
    for index, option in enumerate(options, start=1):
        print(f"{index}. {option}")
    try:
        selection = int(input(prompt).strip())
        if selection < 1 or selection > len(options):
            raise ValueError
    except ValueError as error:
        raise AdapterError("Geçersiz seçim") from error
    return options[selection - 1]


def run_interactive():
    csv_paths = sorted((ROOT / "air_units_csv").glob("*.csv"))
    if not csv_paths:
        raise AdapterError(f"Uçak listesi bulunamadı: {ROOT / 'air_units_csv'}")
    aircraft = load_aircraft(csv_paths)
    target_id = choose(
        sorted(aircraft),
        "Hedef uçak numarası (ID'ler CSV'deki gibi kullanılır): ",
    )

    templates = sorted(
        path
        for path in ROOT.glob("template_*/*.blk")
        if path.stem == target_id
    )
    if not templates:
        raise AdapterError(
            f"{target_id} için yerel BLK şablonu yok. O uçağın .blk dosyasını "
            "template_<unit_id> klasörüne koyup yeniden çalıştır."
        )
    template = choose(templates, "Hedef BLK şablonu: ")
    skins = list_skin_folders(ROOT)
    source = choose(skins, "Kaynak skin numarası: ")
    output = adapt_skin(
        source,
        template,
        target_id,
        source.parent,
        {},
        interactive=True,
    )
    print(f"\nOluşturuldu: {output}")


def make_parser():
    parser = argparse.ArgumentParser(
        description="Kaynak skin'i seçilen hedef uçağın BLK şablonuyla güvenli biçimde uyarla."
    )
    parser.add_argument("--csv", nargs="+", type=Path, help="air_units_csv dosyaları")
    parser.add_argument("--list-aircraft", action="store_true", help="CSV uçak ID'lerini listele")
    parser.add_argument("--source", type=Path, help="Kaynak skin klasörü")
    parser.add_argument("--template", type=Path, help="Hedef uçağın .blk şablonu")
    parser.add_argument("--target-id", help="CSV'deki hedef unit_id (aynen kullanılır)")
    parser.add_argument("--output", type=Path, help="Çıktı klasörlerinin yazılacağı üst klasör")
    parser.add_argument(
        "--map",
        action="append",
        default=[],
        metavar="HEDEF_YUVASI=KAYNAK_DOKU",
        help="Eksik hedef yuvasına kaynak dosya ata; birden fazla kez kullanılabilir",
    )
    return parser


def main(argv=None):
    parser = make_parser()
    args = parser.parse_args(argv)
    try:
        if args.list_aircraft:
            aircraft = load_aircraft(args.csv or sorted((ROOT / "air_units_csv").glob("*.csv")))
            for model_id, countries in sorted(aircraft.items()):
                print(f"{model_id}\t{', '.join(sorted(countries))}")
            return 0

        if not any((args.source, args.template, args.target_id, args.csv, args.map, args.output)):
            run_interactive()
            return 0

        missing = [
            name for name, value in (
                ("--source", args.source),
                ("--template", args.template),
                ("--target-id", args.target_id),
            ) if value is None
        ]
        if missing:
            parser.error("eksik argüman: " + ", ".join(missing))

        if args.csv:
            aircraft = load_aircraft(args.csv)
            if args.target_id not in aircraft:
                raise AdapterError(
                    f"Hedef ID CSV dosyalarında yok; ID'yi değiştirmeden seç: {args.target_id}"
                )
        output_root = args.output or args.source.resolve().parent
        result = adapt_skin(
            args.source,
            args.template,
            args.target_id,
            output_root,
            parse_mappings(args.map),
            interactive=sys.stdin.isatty(),
        )
        print(f"Oluşturuldu: {result}")
        return 0
    except (AdapterError, OSError, UnicodeError, csv.Error) as error:
        print(f"Hata: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
