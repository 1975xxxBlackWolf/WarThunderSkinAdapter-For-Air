const FIELD_PATTERNS = {
  from: /\bfrom\s*:\s*t\s*=\s*"([^"]+)"/i,
  to: /\bto\s*:\s*t\s*=\s*"([^"]+)"/i,
};

export function parseSemicolonCsv(text) {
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
  if (quoted) {
    throw new Error("CSV içinde kapanmamış tırnak var.");
  }
  return rows;
}

export function countryFromFilename(fileName) {
  return fileName.replace(/(?:units_)?(.+)_air\.csv$/i, "$1").toUpperCase();
}

export function parseAircraftCsv(text, fileName) {
  const rows = parseSemicolonCsv(text);
  const header = (rows[0]?.[0] || "").replace(/^\uFEFF/, "").trim().toLowerCase();
  if (header !== "unit_id") {
    throw new Error('"unit_id" başlıklı air_units_csv biçiminde değil.');
  }
  const country = countryFromFilename(fileName);
  return rows.slice(1)
    .map((row) => row[0] || "")
    .filter((modelId) => modelId.trim())
    .map((modelId) => ({ modelId, country }));
}

export function safeRelativePath(value) {
  const normalized = value.replace(/\\/g, "/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    /^[a-z]:/i.test(normalized) ||
    normalized.split("/").some((part) =>
      !part ||
      part === "." ||
      part === ".." ||
      /[<>:"|?*\x00-\x1f]/.test(part)
    )
  ) {
    throw new Error(`Güvenli olmayan dosya yolu: ${value}`);
  }
  return normalized;
}

export function parseReplaceTex(templateText) {
  const blocks = [];
  const pattern = /replace_tex\s*\{[^{}]*\}/gi;
  for (const match of templateText.matchAll(pattern)) {
    const from = FIELD_PATTERNS.from.exec(match[0]);
    const to = FIELD_PATTERNS.to.exec(match[0]);
    if (!from || !to) {
      throw new Error("replace_tex bloğunda from:t veya to:t alanı eksik.");
    }
    blocks.push({
      start: match.index,
      end: match.index + match[0].length,
      block: match[0],
      from: from[1],
      to: to[1],
      toStart: to.index + to[0].indexOf(to[1]),
      toEnd: to.index + to[0].indexOf(to[1]) + to[1].length,
    });
  }
  if (!blocks.length) {
    throw new Error("Hedef BLK içinde replace_tex bloğu bulunamadı.");
  }
  return blocks;
}

export function buildTargetBlk(templateText, slots, mappings) {
  let output = templateText;
  const replacements = slots.map((slot) => {
    const sourcePath = mappings.get(slot.from);
    if (!sourcePath) {
      throw new Error(`Kaynak dokusu seçilmedi: ${slot.from}`);
    }
    const safePath = safeRelativePath(sourcePath);
    const block = slot.block.slice(0, slot.toStart) +
      safePath +
      slot.block.slice(slot.toEnd);
    return { start: slot.start, end: slot.end, block };
  });
  for (const replacement of replacements.reverse()) {
    output = output.slice(0, replacement.start) +
      replacement.block +
      output.slice(replacement.end);
  }
  return output;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function write16(view, offset, value) {
  view.setUint16(offset, value, true);
}

function write32(view, offset, value) {
  view.setUint32(offset, value, true);
}

export function createZip(entries) {
  const encoder = new TextEncoder();
  const names = new Set();
  const files = entries.map(({ name, data }) => {
    const safeName = safeRelativePath(name);
    if (names.has(safeName)) {
      throw new Error(`ZIP içinde aynı yol birden fazla kez kullanıldı: ${safeName}`);
    }
    names.add(safeName);
    const nameBytes = encoder.encode(safeName);
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    return { nameBytes, bytes, crc: crc32(bytes) };
  });
  const totalBytes = files.reduce((total, file) =>
    total + file.bytes.length + file.nameBytes.length * 2 + 76, 22);
  if (files.length > 0xffff) {
    throw new Error("ZIP biçiminin desteklediği dosya sayısı aşıldı.");
  }
  if (totalBytes > 250 * 1024 * 1024) {
    throw new Error("Çıktı 250 MB sınırını aşıyor; daha küçük bir skin seç.");
  }
  if (files.some((file) => file.bytes.length > 0xffffffff)) {
    throw new Error("Bir dosya ZIP biçiminin desteklediği boyutu aşıyor.");
  }

  let offset = 0;
  const localParts = [];
  const centralParts = [];
  for (const file of files) {
    const local = new Uint8Array(30 + file.nameBytes.length);
    const localView = new DataView(local.buffer);
    write32(localView, 0, 0x04034b50);
    write16(localView, 4, 20);
    write16(localView, 6, 0x0800);
    write16(localView, 8, 0);
    write32(localView, 14, file.crc);
    write32(localView, 18, file.bytes.length);
    write32(localView, 22, file.bytes.length);
    write16(localView, 26, file.nameBytes.length);
    local.set(file.nameBytes, 30);
    localParts.push(local, file.bytes);

    const central = new Uint8Array(46 + file.nameBytes.length);
    const centralView = new DataView(central.buffer);
    write32(centralView, 0, 0x02014b50);
    write16(centralView, 4, 20);
    write16(centralView, 6, 20);
    write16(centralView, 8, 0x0800);
    write16(centralView, 10, 0);
    write32(centralView, 16, file.crc);
    write32(centralView, 20, file.bytes.length);
    write32(centralView, 24, file.bytes.length);
    write16(centralView, 28, file.nameBytes.length);
    write32(centralView, 42, offset);
    central.set(file.nameBytes, 46);
    centralParts.push(central);
    offset += local.length + file.bytes.length;
  }

  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  write32(endView, 0, 0x06054b50);
  write16(endView, 8, files.length);
  write16(endView, 10, files.length);
  write32(endView, 12, centralSize);
  write32(endView, 16, centralOffset);
  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}
