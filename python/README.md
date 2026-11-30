# Python CLI

Requires Python 3.9 or newer; uses only the standard library.

List IDs without changing them:

```powershell
python aircraft_skin_adapter.py --list-aircraft
python aircraft_skin_adapter.py --csv ..\..\air_units_csv\france_air.csv --list-aircraft
```

Adapt a skin using an exact target template:

```powershell
python aircraft_skin_adapter.py `
  --csv ..\..\air_units_csv\france_air.csv `
  --source "..\..\Rafale Black C01" `
  --template ..\..\template_rafale_m_f3r\rafale_m_f3r.blk `
  --target-id rafale_m_f3r `
  --map "rafale_m_f3_r_c*=rafale_c_f3.dds" `
  --map "rafale_m_f3_r_n*=rafale_c_f3_n.dds"
```

`--map` may be repeated. Its left side is the exact `from:t` value in the target BLK; the right side is a relative file path inside the source skin. Existing files named exactly as the template's `to:t` value map automatically. Missing mappings fail before output is created.

With no arguments, the script provides a local interactive flow using CSVs and templates under the War Thunder `UserSkins` directory. Output goes to a new sibling folder; source files are never modified or overwritten.
