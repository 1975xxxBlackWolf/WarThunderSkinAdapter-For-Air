# War Thunder Skin Adapter

Three local-first tools for preparing a skin folder for another aircraft:

- `web-app/` - browser UI; imports country CSVs, maps template texture slots, and downloads a ZIP.
- `python/` - Python 3 command-line tool.
- `rust-build/` - Rust command-line tool with no third-party dependencies.

## Published

- Web demo: <https://1975xxxblackwolf.github.io/WarThunderSkinAdapter-For-Air/>
- Releases: <https://github.com/1975xxxBlackWolf/WarThunderSkinAdapter-For-Air/releases>

## What adaptation means

The tools never guess aircraft ID transformations. They use the selected `unit_id` exactly as written in the supplied `air_units_csv`. A target aircraft's own `.blk` file is required as the template. The tool copies the source skin's non-BLK assets to a new folder and writes a target-named BLK with explicit source texture assignments.

Texture/UV layout and model geometry are not converted. Matching the BLK slots does not guarantee that a skin will look correct in-game. If a target template or a suitable texture is unavailable, the tool reports the gap rather than silently making a compatibility claim. Always test generated skins in War Thunder.

## Privacy and safety

- The web app processes files in the browser and does not upload skin assets or CSV data.
- Python and Rust create a new output folder; they do not overwrite or modify the source skin.
- Public releases must not contain game assets, private skins, or the user's CSV files.
- Templates must be obtained from a legitimate local source and must match the selected target ID exactly.

## Quick start

### Web app

Open the published Pages site or serve `web-app/` over a local HTTP server. Import one or more `air_units_csv` files, choose the exact target ID and matching `<unit_id>.blk`, select the source skin directory, map every target slot, then download and extract the ZIP into `UserSkins`.

### Python

```powershell
Set-Location python
python aircraft_skin_adapter.py --list-aircraft
python aircraft_skin_adapter.py `
  --csv ..\..\air_units_csv\france_air.csv `
  --source "..\..\Rafale Black C01" `
  --template ..\..\template_rafale_m_f3r\rafale_m_f3r.blk `
  --target-id rafale_m_f3r `
  --map "rafale_m_f3_r_c*=rafale_c_f3.dds" `
  --map "rafale_m_f3_r_n*=rafale_c_f3_n.dds"
```

Mappings use `target from:t slot=source relative file`. If a template's `to:t` filename already exists in the source skin, it is used automatically. Unmatched slots must be mapped explicitly.

### Rust

```powershell
Set-Location rust-build
cargo test
cargo run -- --help
cargo run -- --csv ..\..\air_units_csv\france_air.csv --list-aircraft
```

Run the built executable with `--source`, `--template`, `--target-id`, and optional repeated `--csv`, `--map`, and `--output` arguments. See `rust-build/README.md` for a complete example.

## Validation

Python tests:

```powershell
python -m unittest discover -s python -p "test_*.py"
```

Rust tests:

```powershell
cargo test --manifest-path rust-build\Cargo.toml
```

This project intentionally does not ship extracted aircraft templates or localization datasets. Add only user-owned or appropriately redistributable data.
