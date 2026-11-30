# Rust CLI

Requires Rust 1.70 or newer. The program has no third-party crate dependencies.

Build and test:

```powershell
cargo test
cargo build --release
```

List exact IDs from one or more country CSV files:

```powershell
.\target\release\skin-adapter.exe --csv ..\..\air_units_csv\france_air.csv --list-aircraft
```

Adapt a skin:

```powershell
.\target\release\skin-adapter.exe `
  --csv ..\..\air_units_csv\france_air.csv `
  --source "..\..\Rafale Black C01" `
  --template ..\..\template_rafale_m_f3r\rafale_m_f3r.blk `
  --target-id rafale_m_f3r `
  --map "rafale_m_f3_r_c*=rafale_c_f3.dds" `
  --map "rafale_m_f3_r_n*=rafale_c_f3_n.dds"
```

The target ID must occur exactly in supplied CSVs. Repeat `--csv` to merge countries, and repeat `--map` for every non-matching texture. Exact template `to:t` filenames found in the skin are reused automatically. The source folder is never overwritten.
