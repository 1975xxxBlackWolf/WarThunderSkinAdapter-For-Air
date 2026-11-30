import {
  buildTargetBlk,
  createZip,
  parseAircraftCsv,
  parseReplaceTex,
  safeRelativePath,
} from "./adapter-core.js";

const results = document.querySelector("#results");
const passed = [];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function run() {
  const aircraft = parseAircraftCsv(
    "\uFEFFunit_id;name\r\nv_10_02;Test plane\r\n",
    "france_air.csv"
  );
  assert(aircraft[0].modelId === "v_10_02", "CSV unit_id must remain unchanged");
  assert(aircraft[0].country === "FRANCE", "Country should be inferred from filename");
  passed.push("CSV IDs are preserved exactly");

  const template = [
    'replace_tex{ from:t="target_c*" to:t="template.tga" }',
    'replace_tex{ from:t="target_n*" to:t="normal.tga" }',
  ].join("\n");
  const slots = parseReplaceTex(template);
  const rewritten = buildTargetBlk(template, slots, new Map([
    ["target_c*", "skin.dds"],
    ["target_n*", "normal.dds"],
  ]));
  assert(rewritten.includes('from:t="target_c*" to:t="skin.dds"'), "Mapped BLK slot missing");
  assert(rewritten.includes('from:t="target_n*" to:t="normal.dds"'), "Second BLK slot missing");
  passed.push("BLK target slots are rewritten without changing unit IDs");

  let unsafePathRejected = false;
  try {
    safeRelativePath("../outside.tga");
  } catch {
    unsafePathRejected = true;
  }
  assert(unsafePathRejected, "Parent-directory texture paths must be rejected");
  passed.push("Unsafe texture paths are rejected");

  const archive = createZip([
    { name: "Skin/aircraft.blk", data: 'name:t="test"' },
    { name: "Skin/texture.tga", data: "texture" },
  ]);
  const bytes = new Uint8Array(await archive.arrayBuffer());
  const view = new DataView(bytes.buffer);
  assert(view.getUint32(0, true) === 0x04034b50, "ZIP local header signature is invalid");
  const endOffset = bytes.length - 22;
  assert(view.getUint32(endOffset, true) === 0x06054b50, "ZIP end record is invalid");
  assert(view.getUint16(endOffset + 10, true) === 2, "ZIP entry count is incorrect");
  passed.push("Generated ZIP has valid local and end records");

  results.textContent = `PASS (${passed.length})\n${passed.join("\n")}`;
}

run().catch((error) => {
  results.textContent = `FAIL\n${error.message}`;
  results.dataset.kind = "error";
  throw error;
});
