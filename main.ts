// main.ts — news-image-20261127 entry program (Node 22, stdlib only).
// Gate-checks entry.png and copies it byte-for-byte to MAKEFUN_OUTPUT_DIR.
// The copy is never re-encoded, so two runs produce identical bytes.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(HERE, "entry.png");
const DEST_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? "./output";
const DEST = join(DEST_DIR, "entry.png");
const LIMIT = 1024 * 1024; // 1 MiB

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function die(reason) {
  throw new Error(`entry.png rejected: ${reason}`);
}

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

// Build the CRC-32 lookup table once (polynomial 0xedb88320, reflected).
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Read one chunk header at `pos`; return its type, length and byte ranges.
function chunkAt(buf, pos) {
  if (pos + 8 > buf.length) die("truncated chunk header");
  const length = buf.readUInt32BE(pos);
  const type = buf.toString("latin1", pos + 4, pos + 8);
  const dataStart = pos + 8;
  const dataEnd = dataStart + length;
  if (dataEnd + 4 > buf.length) die(`chunk ${type} runs past end of file`);
  return { type, length, dataStart, dataEnd, next: dataEnd + 4 };
}

function checkChunkCrc(buf, chunk) {
  const stored = buf.readUInt32BE(chunk.dataEnd);
  const computed = crc32(buf.subarray(chunk.dataStart - 4, chunk.dataEnd));
  if (stored !== computed) die(`chunk ${chunk.type} CRC mismatch`);
}

// Walk the PNG chunks, validate CRCs and return the image dimensions.
function parsePng(buf) {
  if (buf.length === 0) die("file is empty");
  if (buf.length > LIMIT) die(`file is ${buf.length} bytes, over the ${LIMIT} byte limit`);
  if (!buf.subarray(0, 8).equals(Buffer.from(PNG_MAGIC))) die("not a PNG file");
  let pos = 8;
  let dims = null;
  let idatTotal = 0;
  let closed = false;
  while (pos + 8 <= buf.length) {
    const chunk = chunkAt(buf, pos);
    checkChunkCrc(buf, chunk);
    if (chunk.type === "IHDR") {
      if (dims) die("two IHDR chunks");
      dims = {
        width: buf.readUInt32BE(chunk.dataStart),
        height: buf.readUInt32BE(chunk.dataStart + 4),
        bitDepth: buf[chunk.dataStart + 8],
        colorType: buf[chunk.dataStart + 9],
      };
    } else if (chunk.type === "IDAT") {
      idatTotal += chunk.length;
    } else if (chunk.type === "IEND") {
      if (chunk.next !== buf.length) die("bytes after IEND");
      closed = true;
      break;
    }
    pos = chunk.next;
  }
  if (!dims) die("no IHDR chunk");
  if (idatTotal === 0) die("no image data (IDAT is empty)");
  if (!closed) die("no IEND chunk");
  if (dims.width !== 1024 || dims.height !== 1024) die(`image is ${dims.width}x${dims.height}, must be 1024x1024`);
  if (dims.bitDepth !== 8) die(`bit depth is ${dims.bitDepth}, must be 8`);
  if (![0, 2, 3, 4, 6].includes(dims.colorType)) die(`color type ${dims.colorType} is not supported`);
  return dims;
}

const png = readFileSync(SOURCE);
const dims = parsePng(png);

mkdirSync(DEST_DIR, { recursive: true });
writeFileSync(DEST, png);
if (!existsSync(DEST)) die("output file was not created");
const copy = readFileSync(DEST);
if (copy.length !== png.length) die(`output is ${copy.length} bytes, expected ${png.length}`);
if (!copy.subarray(0, 8).equals(Buffer.from(PNG_MAGIC))) die("output lost its PNG signature");
if (sha256Hex(copy) !== sha256Hex(png)) die("output hash does not match the source");
if (statSync(DEST).size !== png.length) die("output size on disk does not match");
// Re-parse the copy to prove it is still a complete, valid PNG.
const copyDims = parsePng(copy);
if (copyDims.width !== dims.width || copyDims.height !== dims.height) die("output dimensions changed");

console.log(`OK entry.png ${png.length} bytes ${dims.width}x${dims.height} bitDepth=${dims.bitDepth} colorType=${dims.colorType} sha256=${sha256Hex(png)}`);
