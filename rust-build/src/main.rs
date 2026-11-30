use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug)]
struct Options {
    csv: Vec<PathBuf>,
    source: Option<PathBuf>,
    template: Option<PathBuf>,
    target_id: Option<String>,
    output: Option<PathBuf>,
    mappings: BTreeMap<String, String>,
    list_aircraft: bool,
}

fn main() {
    if let Err(error) = run() {
        eprintln!("Error: {error}");
        std::process::exit(2);
    }
}

fn run() -> Result<(), String> {
    let options = parse_args()?;
    if options.list_aircraft {
        let aircraft = load_aircraft(&options.csv)?;
        for (model_id, countries) in aircraft {
            println!(
                "{model_id}\t{}",
                countries.into_iter().collect::<Vec<_>>().join(", ")
            );
        }
        return Ok(());
    }

    let source = options.source.ok_or("Missing required --source")?;
    let template = options.template.ok_or("Missing required --template")?;
    let target_id = options.target_id.ok_or("Missing required --target-id")?;
    validate_target_id(&target_id)?;
    if !options.csv.is_empty() && !load_aircraft(&options.csv)?.contains_key(&target_id) {
        return Err(format!(
            "Target ID is not in the supplied CSV files; IDs are never rewritten: {target_id}"
        ));
    }

    let source = source
        .canonicalize()
        .map_err(|error| format!("Cannot access source skin {}: {error}", source.display()))?;
    let template = template
        .canonicalize()
        .map_err(|error| format!("Cannot access target BLK {}: {error}", template.display()))?;
    if template
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_lowercase())
        != Some("blk".to_string())
    {
        return Err("Target template must be a .blk file".to_string());
    }
    if template.file_stem().and_then(|value| value.to_str()) != Some(target_id.as_str()) {
        return Err(format!(
            "Template name must be exactly {target_id}.blk; IDs are not modified"
        ));
    }
    if !source.is_dir() {
        return Err(format!(
            "Source skin is not a directory: {}",
            source.display()
        ));
    }
    if !contains_blk(&source)? {
        return Err("No source skin .blk file was found".to_string());
    }
    if template.starts_with(&source) {
        return Err("The target template must be outside the source skin folder".to_string());
    }

    let template_text =
        fs::read_to_string(&template).map_err(|error| format!("Cannot read template: {error}"))?;
    let target_text = adapt_text(&template_text, &source, &options.mappings)?;
    let output_root = options.output.unwrap_or_else(|| {
        source
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .to_path_buf()
    });
    let output_root = normalize_absolute(&output_root)?;
    let checked_output = resolve_future_path(&output_root)?;
    if checked_output.starts_with(&source) {
        return Err("Output directory cannot be inside the source skin folder".to_string());
    }
    fs::create_dir_all(&output_root)
        .map_err(|error| format!("Cannot create output directory: {error}"))?;
    let output_root = output_root
        .canonicalize()
        .map_err(|error| format!("Cannot access output directory: {error}"))?;
    if output_root.starts_with(&source) {
        return Err("Output directory cannot be inside the source skin folder".to_string());
    }

    let output = unique_output(&source, &output_root, &target_id)?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock error: {error}"))?
        .as_nanos();
    let staging = output_root.join(format!(
        ".skin-adapter-staging-{}-{nonce}",
        std::process::id()
    ));
    fs::create_dir(&staging).map_err(|error| format!("Cannot create staging folder: {error}"))?;
    let build_result = (|| {
        copy_skin(&source, &staging)?;
        fs::write(staging.join(format!("{target_id}.blk")), target_text)
            .map_err(|error| format!("Cannot write target BLK: {error}"))?;
        Ok::<(), String>(())
    })();
    if let Err(error) = build_result {
        fs::remove_dir_all(&staging)
            .map_err(|cleanup| format!("{error}; cannot clean staging folder: {cleanup}"))?;
        return Err(error);
    }
    if let Err(error) = fs::rename(&staging, &output) {
        fs::remove_dir_all(&staging)
            .map_err(|cleanup| format!("{error}; cannot clean staging folder: {cleanup}"))?;
        return Err(format!("Cannot finalize output folder: {error}"));
    }
    println!("Created: {}", output.display());
    Ok(())
}

fn normalize_absolute(path: &Path) -> Result<PathBuf, String> {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        env::current_dir()
            .map_err(|error| format!("Cannot resolve current directory: {error}"))?
            .join(path)
    };
    let mut normalized = PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    Ok(normalized)
}

fn resolve_future_path(path: &Path) -> Result<PathBuf, String> {
    let mut ancestor = path.to_path_buf();
    let mut remaining = Vec::new();
    while !ancestor.exists() {
        let name = ancestor
            .file_name()
            .ok_or("Cannot resolve output directory path")?
            .to_os_string();
        remaining.push(name);
        if !ancestor.pop() {
            return Err("Cannot resolve output directory path".to_string());
        }
    }
    let mut resolved = ancestor
        .canonicalize()
        .map_err(|error| format!("Cannot resolve output directory: {error}"))?;
    for component in remaining.iter().rev() {
        resolved.push(component);
    }
    Ok(resolved)
}

fn parse_args() -> Result<Options, String> {
    let mut options = Options {
        csv: Vec::new(),
        source: None,
        template: None,
        target_id: None,
        output: None,
        mappings: BTreeMap::new(),
        list_aircraft: false,
    };
    let mut args = env::args().skip(1);
    while let Some(argument) = args.next() {
        let value = |args: &mut std::iter::Skip<std::env::Args>, name: &str| {
            args.next()
                .ok_or_else(|| format!("{name} requires a value"))
        };
        match argument.as_str() {
            "--help" | "-h" => {
                println!(
                    "War Thunder Skin Adapter\n\
                     Usage: skin-adapter --source DIR --template TARGET.blk --target-id ID [--csv FILE] [--map SLOT=FILE] [--output DIR]\n\
                     Repeat --csv and --map as needed. --list-aircraft prints IDs from supplied CSV files."
                );
                std::process::exit(0);
            }
            "--csv" => options.csv.push(PathBuf::from(value(&mut args, "--csv")?)),
            "--source" => options.source = Some(PathBuf::from(value(&mut args, "--source")?)),
            "--template" => options.template = Some(PathBuf::from(value(&mut args, "--template")?)),
            "--target-id" => options.target_id = Some(value(&mut args, "--target-id")?),
            "--output" => options.output = Some(PathBuf::from(value(&mut args, "--output")?)),
            "--map" => {
                let mapping = value(&mut args, "--map")?;
                let (slot, file) = mapping
                    .split_once('=')
                    .ok_or("--map must use SLOT=SOURCE_FILE")?;
                if slot.is_empty() || file.is_empty() {
                    return Err("--map must use SLOT=SOURCE_FILE".to_string());
                }
                options.mappings.insert(slot.to_string(), file.to_string());
            }
            "--list-aircraft" => options.list_aircraft = true,
            other => return Err(format!("Unknown argument: {other}. Use --help.")),
        }
    }
    Ok(options)
}

fn load_aircraft(paths: &[PathBuf]) -> Result<BTreeMap<String, BTreeSet<String>>, String> {
    if paths.is_empty() {
        return Err("Provide at least one --csv file".to_string());
    }
    let mut aircraft = BTreeMap::<String, BTreeSet<String>>::new();
    for path in paths {
        let content = fs::read_to_string(path)
            .map_err(|error| format!("Cannot read {}: {error}", path.display()))?;
        let rows = parse_csv(&content);
        let header = rows
            .first()
            .and_then(|row| row.first())
            .map(|cell| cell.trim());
        if header.map(|value| value.trim_start_matches('\u{feff}').to_lowercase())
            != Some("unit_id".to_string())
        {
            return Err(format!("{}: first column must be unit_id", path.display()));
        }
        let country = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("UNKNOWN")
            .strip_suffix("_air")
            .unwrap_or_else(|| {
                path.file_stem()
                    .and_then(|value| value.to_str())
                    .unwrap_or("UNKNOWN")
            })
            .to_uppercase();
        for row in rows.iter().skip(1) {
            if let Some(model_id) = row.first() {
                if !model_id.trim().is_empty() {
                    aircraft
                        .entry(model_id.clone())
                        .or_default()
                        .insert(country.clone());
                }
            }
        }
    }
    Ok(aircraft)
}

fn parse_csv(input: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut chars = input.chars().peekable();
    let mut quoted = false;
    while let Some(character) = chars.next() {
        match character {
            '"' if quoted && chars.peek() == Some(&'"') => {
                field.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ';' if !quoted => {
                row.push(std::mem::take(&mut field));
            }
            '\n' | '\r' if !quoted => {
                if character == '\r' && chars.peek() == Some(&'\n') {
                    chars.next();
                }
                row.push(std::mem::take(&mut field));
                if row.iter().any(|cell: &String| !cell.trim().is_empty()) {
                    rows.push(std::mem::take(&mut row));
                } else {
                    row.clear();
                }
            }
            _ => field.push(character),
        }
    }
    row.push(field);
    if row.iter().any(|cell| !cell.trim().is_empty()) {
        rows.push(row);
    }
    rows
}

fn attribute(block: &str, name: &str) -> Result<(usize, usize, String), String> {
    let marker = format!("{name}:t");
    let start = block
        .find(&marker)
        .ok_or_else(|| format!("replace_tex is missing {name}:t"))?;
    let bytes = block.as_bytes();
    let mut cursor = start + marker.len();
    while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
        cursor += 1;
    }
    if bytes.get(cursor) != Some(&b'=') {
        return Err(format!("Invalid {name}:t attribute"));
    }
    cursor += 1;
    while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
        cursor += 1;
    }
    if bytes.get(cursor) != Some(&b'"') {
        return Err(format!("Invalid {name}:t quoted value"));
    }
    let value_start = cursor + 1;
    let value_end = block[value_start..]
        .find('"')
        .map(|offset| value_start + offset)
        .ok_or_else(|| format!("Unclosed {name}:t value"))?;
    Ok((
        value_start,
        value_end,
        block[value_start..value_end].to_string(),
    ))
}

fn safe_relative(value: &str) -> Result<PathBuf, String> {
    let normalized = value.replace('\\', "/");
    let path = PathBuf::from(&normalized);
    if normalized.is_empty()
        || path.components().any(|component| {
            matches!(
                component,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err(format!("Unsafe texture path: {value}"));
    }
    Ok(path)
}

fn resolve_texture(
    source: &Path,
    mappings: &BTreeMap<String, String>,
    slot: &str,
    template_file: &str,
) -> Result<String, String> {
    let mapping = mappings
        .get(slot)
        .or_else(|| mappings.get(slot.trim_end_matches('*')))
        .map(String::as_str)
        .unwrap_or(template_file);
    let relative = safe_relative(mapping)?;
    let source_root = source
        .canonicalize()
        .map_err(|error| format!("Cannot access source skin: {error}"))?;
    let path = source_root.join(&relative);
    let canonical = path
        .canonicalize()
        .map_err(|_| format!("Source texture not found for {slot}: {mapping}"))?;
    if !canonical.starts_with(&source_root) || !canonical.is_file() {
        return Err(format!("Invalid source texture for {slot}: {mapping}"));
    }
    Ok(relative.to_string_lossy().replace('\\', "/"))
}

fn adapt_text(
    template: &str,
    source: &Path,
    mappings: &BTreeMap<String, String>,
) -> Result<String, String> {
    let mut replacements = Vec::<(usize, usize, String)>::new();
    let mut search_from = 0;
    while let Some(relative_start) = template[search_from..].find("replace_tex") {
        let start = search_from + relative_start;
        let open = template[start..]
            .find('{')
            .map(|offset| start + offset)
            .ok_or("Malformed replace_tex block: missing {")?;
        let close = template[open + 1..]
            .find('}')
            .map(|offset| open + 1 + offset)
            .ok_or("Malformed replace_tex block: missing }")?;
        let block = &template[start..=close];
        let (from_start, from_end, slot) = attribute(block, "from")?;
        let (_, _, template_file) = attribute(block, "to")?;
        let texture = resolve_texture(source, mappings, &slot, &template_file)?;
        let (to_start, to_end, _) = attribute(block, "to")?;
        let _ = (from_start, from_end);
        let mut updated = block.to_string();
        updated.replace_range(to_start..to_end, &texture);
        replacements.push((start, close + 1, updated));
        search_from = close + 1;
    }
    if replacements.is_empty() {
        return Err("Target template contains no replace_tex blocks".to_string());
    }
    let mut output = template.to_string();
    for (start, end, block) in replacements.into_iter().rev() {
        output.replace_range(start..end, &block);
    }
    Ok(output)
}

fn validate_target_id(target_id: &str) -> Result<(), String> {
    if target_id.is_empty()
        || target_id.contains(['<', '>', ':', '"', '/', '\\', '|', '?', '*'])
        || target_id.chars().any(char::is_control)
        || Path::new(target_id)
            .file_name()
            .and_then(|value| value.to_str())
            != Some(target_id)
    {
        return Err("Target ID is not a safe exact unit_id value".to_string());
    }
    Ok(())
}

fn contains_blk(root: &Path) -> Result<bool, String> {
    for entry in fs::read_dir(root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if path.is_dir() && contains_blk(&path)? {
            return Ok(true);
        }
        if path.is_file()
            && path
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| value.eq_ignore_ascii_case("blk"))
                .unwrap_or(false)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

fn copy_skin(source: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir_all(destination).map_err(|error| error.to_string())?;
    for entry in fs::read_dir(source).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let file_type = entry.file_type().map_err(|error| error.to_string())?;
        if file_type.is_symlink() {
            return Err(format!("Symbolic links are not copied: {}", path.display()));
        }
        if file_type.is_dir() {
            copy_skin(&path, &destination.join(entry.file_name()))?;
        } else if file_type.is_file()
            && !path
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| value.eq_ignore_ascii_case("blk"))
                .unwrap_or(false)
        {
            fs::copy(&path, destination.join(entry.file_name()))
                .map_err(|error| format!("Cannot copy {}: {error}", path.display()))?;
        }
    }
    Ok(())
}

fn unique_output(source: &Path, output_root: &Path, target_id: &str) -> Result<PathBuf, String> {
    let source_name = source
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("Invalid source folder name")?;
    let name = format!("{source_name} - adapted for {target_id}");
    let mut candidate = output_root.join(&name);
    let mut index = 2;
    while candidate.exists() {
        candidate = output_root.join(format!("{name} ({index})"));
        index += 1;
    }
    Ok(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_ids_are_kept_exactly() {
        let rows = parse_csv("unit_id;name\r\nv_10_02;Sample\r\n");
        assert_eq!(rows[1][0], "v_10_02");
    }

    #[test]
    fn rejects_parent_texture_paths() {
        assert!(safe_relative("../outside.tga").is_err());
    }

    #[test]
    fn rewrites_only_target_texture_file() {
        let base = env::temp_dir().join(format!("skin-adapter-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        fs::write(base.join("source.tga"), b"test").unwrap();
        fs::write(base.join("template.tga"), b"template").unwrap();
        let text = "replace_tex{ from:t=\"target_c*\" to:t=\"template.tga\" }";
        let mappings = BTreeMap::from([("target_c*".to_string(), "source.tga".to_string())]);
        let output = adapt_text(text, &base, &mappings).unwrap();
        assert!(output.contains("from:t=\"target_c*\""));
        assert!(output.contains("to:t=\"source.tga\""));
        fs::remove_dir_all(base).unwrap();
    }
}
