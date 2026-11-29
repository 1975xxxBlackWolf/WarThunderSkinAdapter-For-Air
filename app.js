const localizationInput = document.querySelector("#localization");
const aircraftSelect = document.querySelector("#aircraft");
const status = document.querySelector("#status");

function parseSemicolonCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ";" && !quoted) {
      row.push(field);
      field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      if (row.some((cell) => cell.trim())) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  row.push(field);
  if (row.some((cell) => cell.trim())) {
    rows.push(row);
  }
  return rows;
}

function getCountry(fileName) {
  const match = fileName.match(/(?:units_)?([a-z]+)_air\.csv$/i);
  return match ? match[1].toUpperCase() : fileName;
}

localizationInput.addEventListener("change", async () => {
  const files = Array.from(localizationInput.files || []);
  if (files.length === 0) {
    return;
  }

  const aircraft = new Map();
  const errors = [];
  for (const file of files) {
    const country = getCountry(file.name);
    let rows;
    try {
      rows = parseSemicolonCsv(await file.text());
    } catch (error) {
      errors.push(`${file.name}: dosya okunamadı (${error.message})`);
      continue;
    }

    if ((rows[0]?.[0] || "").trim().toLowerCase() !== "unit_id") {
      errors.push(`${file.name}: "unit_id" başlıklı air_units_csv biçiminde değil`);
      continue;
    }

    for (const row of rows.slice(1)) {
      const modelId = row[0] || "";
      if (!modelId.trim()) {
        continue;
      }
      const existing = aircraft.get(modelId) || { countries: new Set() };
      existing.countries.add(country);
      aircraft.set(modelId, existing);
    }
  }

  aircraftSelect.replaceChildren(new Option("Uçak seç", ""));
  const sortedAircraft = Array.from(aircraft, ([modelId, details]) => ({
    modelId,
    ...details,
  })).sort((a, b) => a.modelId.localeCompare(b.modelId));
  for (const { modelId, countries } of sortedAircraft) {
    const countryList = Array.from(countries).sort().join(", ");
    aircraftSelect.add(new Option(
      `${modelId} — ${countryList}`,
      modelId,
    ));
  }
  aircraftSelect.disabled = aircraft.size === 0;
  const summary = aircraft.size
    ? `${aircraft.size} benzersiz uçak ID'si yerel olarak yüklendi. ID'ler aynen korundu; dosyalar sunucuya gönderilmedi.`
    : "Geçerli air_units_csv dosyasında uçak ID'si bulunamadı.";
  status.textContent = errors.length
    ? `${summary} ${errors.join("; ")}`
    : summary;
});
