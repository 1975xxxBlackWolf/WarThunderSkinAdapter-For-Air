import {
  buildTargetBlk,
  createZip,
  parseAircraftCsv,
  parseReplaceTex,
  safeRelativePath,
} from "./adapter-core.js";

const localizationInput = document.querySelector("#localization");
const aircraftSelect = document.querySelector("#aircraft");
const templateInput = document.querySelector("#template");
const templateStatus = document.querySelector("#template-status");
const skinInput = document.querySelector("#skin");
const skinFilesInput = document.querySelector("#skin-files");
const skinStatus = document.querySelector("#skin-status");
const mappingRows = document.querySelector("#mapping-rows");
const generateButton = document.querySelector("#generate");
const status = document.querySelector("#status");

let aircraft = new Map();
let templateFile = null;
let templateText = "";
let templateSlots = [];
let skinFiles = [];
let skinRootName = "";
let mappings = new Map();
let skinHasBlk = false;

function isSafeTargetId(targetId) {
  return Boolean(targetId) &&
    !/[<>:"/\\|?*\x00-\x1f]/.test(targetId) &&
    targetId === targetId.trim() &&
    targetId !== "." &&
    targetId !== "..";
}

function setStatus(message, kind = "") {
  status.textContent = message;
  status.dataset.kind = kind;
}

function selectedTargetMatchesTemplate() {
  const targetId = aircraftSelect.value;
  if (!targetId || !templateFile) {
    return false;
  }
  return isSafeTargetId(targetId) &&
    templateFile.name.toLowerCase().endsWith(".blk") &&
    templateFile.name.slice(0, -4) === targetId;
}

function updateReadiness() {
  if (aircraftSelect.value && !isSafeTargetId(aircraftSelect.value)) {
    generateButton.disabled = true;
    setStatus("CSV'deki uçak ID'si geçerli dosya adı değil; değer değiştirilmeden işlem durduruldu.", "error");
    return;
  }
  const ready = Boolean(
    aircraftSelect.value &&
    templateFile &&
    selectedTargetMatchesTemplate() &&
    skinHasBlk &&
    templateSlots.length > 0 &&
    templateSlots.every((slot) => mappings.has(slot.from))
  );
  generateButton.disabled = !ready;

  if (ready) {
    setStatus(
      `${templateSlots.length} hedef yuvası eşleştirildi. ZIP oluşturulmaya hazır.`,
      "success"
    );
  } else if (templateFile && aircraftSelect.value && !selectedTargetMatchesTemplate()) {
    setStatus(
      `Şablon adı seçili ID ile aynı değil. ${aircraftSelect.value}.blk dosyasını seç; ID değiştirilmeyecek.`,
      "error"
    );
  } else if (skinFiles.length && !skinHasBlk) {
    setStatus("Kaynak klasöründe .blk bulunamadı; skin klasörünü kontrol et.", "error");
  } else {
    setStatus("Devam etmek için CSV, hedef şablon, kaynak skin ve tüm doku eşleşmeleri gerekli.");
  }
}

function relativeSkinPath(file) {
  const path = file.webkitRelativePath || file.name;
  const parts = path.split("/");
  if (file.webkitRelativePath && parts.length > 1) {
    parts.shift();
  }
  return safeRelativePath(parts.join("/"));
}

function addEmptyMappingRow(message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = 3;
  cell.className = "empty";
  cell.textContent = message;
  row.append(cell);
  mappingRows.replaceChildren(row);
}

function renderMappings() {
  mappings = new Map();
  mappingRows.replaceChildren();
  if (!templateSlots.length || !skinFiles.length) {
    addEmptyMappingRow("Önce hedef BLK şablonu ve kaynak skin seç.");
    updateReadiness();
    return;
  }

  const sourceFiles = skinFiles
    .filter((file) => !file.name.toLowerCase().endsWith(".blk"))
    .map((file) => ({ file, path: relativeSkinPath(file) }));

  for (const slot of templateSlots) {
    const row = document.createElement("tr");
    const slotCell = document.createElement("td");
    const templateCell = document.createElement("td");
    const sourceCell = document.createElement("td");
    const select = document.createElement("select");
    const placeholder = new Option("Kaynak dosya seç", "");
    select.add(placeholder);

    slotCell.textContent = slot.from;
    templateCell.textContent = slot.to;
    for (const { path } of sourceFiles) {
      select.add(new Option(path, path));
    }

    const exact = sourceFiles.find(({ path }) => path === slot.to);
    if (exact) {
      select.value = exact.path;
      mappings.set(slot.from, exact.path);
    }
    select.setAttribute("aria-label", `${slot.from} için kaynak doku`);
    select.addEventListener("change", () => {
      if (select.value) {
        mappings.set(slot.from, select.value);
      } else {
        mappings.delete(slot.from);
      }
      updateReadiness();
    });

    sourceCell.append(select);
    row.append(slotCell, templateCell, sourceCell);
    mappingRows.append(row);
  }
  updateReadiness();
}

localizationInput.addEventListener("change", async () => {
  aircraft = new Map();
  const files = Array.from(localizationInput.files || []);
  const errors = [];
  for (const file of files) {
    try {
      for (const { modelId, country } of parseAircraftCsv(await file.text(), file.name)) {
        const countries = aircraft.get(modelId) || new Set();
        countries.add(country);
        aircraft.set(modelId, countries);
      }
    } catch (error) {
      errors.push(`${file.name}: ${error.message}`);
    }
  }

  aircraftSelect.replaceChildren(new Option(
    aircraft.size ? "Hedef uçak seç" : "Geçerli CSV seçilmedi",
    ""
  ));
  for (const [modelId, countries] of Array.from(aircraft).sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const countryList = Array.from(countries).sort().join(", ");
    aircraftSelect.add(new Option(`${modelId} — ${countryList}`, modelId));
  }
  aircraftSelect.disabled = aircraft.size === 0;
  if (errors.length) {
    templateStatus.textContent = errors.join(" ");
  } else {
    templateStatus.textContent =
      `${aircraft.size} benzersiz ID yüklendi. ID'ler aynen korundu.`;
  }
  updateReadiness();
});

aircraftSelect.addEventListener("change", updateReadiness);

templateInput.addEventListener("change", async () => {
  templateFile = templateInput.files?.[0] || null;
  templateSlots = [];
  templateText = "";
  if (!templateFile) {
    templateStatus.textContent = "Hedef BLK şablonu seçilmedi.";
    renderMappings();
    return;
  }
  try {
    templateText = await templateFile.text();
    templateSlots = parseReplaceTex(templateText);
    templateStatus.textContent =
      `${templateSlots.length} replace_tex yuvası bulundu. Dosya adı seçili unit_id ile aynı olmalı.`;
  } catch (error) {
    templateStatus.textContent = error.message;
    templateFile = null;
  }
  renderMappings();
});

function handleSkinSelection(files, rootName) {
  skinFiles = files;
  mappings = new Map();
  skinRootName = rootName || "adapted-skin";
  skinHasBlk = skinFiles.some((file) => file.name.toLowerCase().endsWith(".blk"));
  const textureCount = skinFiles.filter((file) =>
    !file.name.toLowerCase().endsWith(".blk")
  ).length;
  skinStatus.textContent = skinFiles.length
    ? `${skinRootName}: ${textureCount} varlık, ${skinHasBlk ? "BLK bulundu" : "BLK bulunamadı"}.`
    : "Skin klasörü seçilmedi.";
  renderMappings();
}

skinInput.addEventListener("change", () => {
  const files = Array.from(skinInput.files || []);
  skinFilesInput.value = "";
  const firstPath = files[0]?.webkitRelativePath || "";
  handleSkinSelection(files, firstPath.split("/")[0]);
});

skinFilesInput.addEventListener("change", () => {
  const files = Array.from(skinFilesInput.files || []);
  skinInput.value = "";
  const blkName = files.find((file) => file.name.toLowerCase().endsWith(".blk"))?.name;
  handleSkinSelection(files, blkName?.replace(/\.blk$/i, ""));
});

generateButton.addEventListener("click", async () => {
  generateButton.disabled = true;
  setStatus("ZIP hazırlanıyor; dosyalar yalnızca bu tarayıcıda işleniyor.");
  let outcome = "";
  let outcomeKind = "";
  try {
    const targetId = aircraftSelect.value;
    const targetText = buildTargetBlk(templateText, templateSlots, mappings);
    const folderName = `${skinRootName} - adapted for ${targetId}`;
    const entries = [];
    for (const file of skinFiles) {
      if (file.name.toLowerCase().endsWith(".blk")) {
        continue;
      }
      const path = relativeSkinPath(file);
      entries.push({
        name: `${folderName}/${path}`,
        data: new Uint8Array(await file.arrayBuffer()),
      });
    }
    entries.push({
      name: `${folderName}/${targetId}.blk`,
      data: targetText,
    });
    const archive = createZip(entries);
    const url = URL.createObjectURL(archive);
    const link = document.createElement("a");
    link.href = url;
    link.download = `skin-adapter_${targetId}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    outcome = `Hazır: ${link.download}. Arşivi açıp oluşan klasörü UserSkins içine kopyala.`;
    outcomeKind = "success";
  } catch (error) {
    outcome = `Oluşturma başarısız: ${error.message}`;
    outcomeKind = "error";
  } finally {
    updateReadiness();
    if (outcome) {
      setStatus(outcome, outcomeKind);
    }
  }
});

addEmptyMappingRow("Önce hedef BLK şablonu ve kaynak skin seç.");
