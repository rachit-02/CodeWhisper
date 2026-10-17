// Builds the Chrome Web Store upload: dist/codewhisper-v<version>.zip
//
//   node tools/build.js
//
// Packs only what the extension needs (manifest, scripts, styles, popup,
// icons). Never packs backend/, tools/, .git, node_modules, tests or
// Markdown files. Uses only Node's built-in modules (zlib compresses).

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');

// Folders and files that make up the extension (relative to the repo root).
const INCLUDE = ['manifest.json', 'background.js', 'content', 'utils', 'popup', 'icons'];
// File types allowed inside those folders.
const ALLOWED_EXTENSIONS = new Set(['.json', '.js', '.css', '.html', '.png']);

// Every file to pack, as forward-slash paths like "content/content.js".
function listFiles() {
  const files = [];
  const walk = (relative) => {
    const full = path.join(ROOT, relative);
    if (fs.statSync(full).isDirectory()) {
      for (const name of fs.readdirSync(full).sort()) walk(path.join(relative, name));
    } else if (ALLOWED_EXTENSIONS.has(path.extname(relative))) {
      files.push(relative.split(path.sep).join('/'));
    }
  };
  for (const entry of INCLUDE) walk(entry);
  return files;
}

// Makes sure every file the manifest points to is in the package.
function checkManifest(manifest, files) {
  const referenced = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((script) => [...(script.js || []), ...(script.css || [])]),
    ...manifest.web_accessible_resources.flatMap((entry) => entry.resources),
  ];
  // Files loaded by the popup page.
  const popupHtml = fs.readFileSync(path.join(ROOT, manifest.action.default_popup), 'utf8');
  for (const match of popupHtml.matchAll(/(?:src|href)="([^"]+\.(?:js|css|png))"/g)) {
    referenced.push(path.posix.normalize(path.posix.join(path.posix.dirname(manifest.action.default_popup), match[1])));
  }
  const missing = [...new Set(referenced)].filter((file) => !files.includes(file));
  if (missing.length) throw new Error(`Files used by the extension are missing from the package: ${missing.join(', ')}`);
}

// ---------- Minimal ZIP writer ----------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// A fixed date for every file, so building twice gives the same zip.
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = ((2025 - 1980) << 9) | (1 << 5) | 1; // 2025-01-01

function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // flags: UTF-8 names
    local.writeUInt16LE(8, 8); // method: deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28); // no extra field
    localParts.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central directory header
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    // extra/comment length, disk number, attributes stay 0
    central.writeUInt32LE(offset, 42); // where the local header starts
    centralParts.push(central, nameBytes);

    offset += local.length + nameBytes.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

// ---------- Build ----------

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const files = listFiles();
checkManifest(manifest, files);

// Safety check: the shipped code must not have debug logging switched on.
const debugFile = fs.readFileSync(path.join(ROOT, 'utils/debug.js'), 'utf8');
if (!/const CW_DEBUG = false;/.test(debugFile)) throw new Error('Set CW_DEBUG to false in utils/debug.js before building.');

const zip = makeZip(files.map((name) => ({ name, data: fs.readFileSync(path.join(ROOT, name)) })));
const outDir = path.join(ROOT, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `codewhisper-v${manifest.version}.zip`);
fs.writeFileSync(outFile, zip);

console.log(`Packed ${files.length} files:`);
for (const name of files) console.log(`  ${name}`);
console.log(`\nWrote ${path.relative(ROOT, outFile)} (${(zip.length / 1024).toFixed(1)} KB)`);
