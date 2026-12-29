import zlib from "node:zlib";
import { UserError } from "../errors.js";

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
const END_SIZE = 22;
const MAX_COMMENT = 65_535;
const MAX_FILES = 500;
const MAX_TOTAL = 30_000_000;
const ENCRYPTED = 1;
const FILE_TYPE = 0o170000;
const SYMLINK = 0o120000;

const broken = () => new UserError("This is not a zip file that can be read");

/** @typedef {{ path: string, data: Buffer, executable: boolean }} ArchivedFile */

/**
 * The files of a zip archive, in memory. The archive comes from somewhere else, so nothing of it is
 * trusted: a path that leaves the archive is refused, links are left out, and size is counted while
 * unpacking instead of believing what the archive says.
 *
 * @param {Buffer} zip
 * @returns {ArchivedFile[]}
 */
export function readZip(zip) {
  try {
    return entriesOf(zip)
      .filter((entry) => !entry.path.endsWith("/") && !entry.isLink)
      .reduce(unpack(zip), { files: [], left: MAX_TOTAL }).files;
  } catch (error) {
    if (error instanceof UserError) throw error;
    if (error.code === "ERR_BUFFER_TOO_LARGE") throw tooLarge();
    throw broken(); // an offset that points nowhere, or data that cannot be unpacked
  }
}

const tooLarge = () => new UserError(`The archive holds more than ${MAX_TOTAL / 1_000_000} MB`, 413);

function entriesOf(zip) {
  const end = findEnd(zip);
  const count = zip.readUInt16LE(end + 10);
  if (count > MAX_FILES) throw new UserError(`The archive holds more than ${MAX_FILES} files`, 413);
  const entries = [];
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== ENTRY) throw broken();
    const [name, extra, comment] = [28, 30, 32].map((offset) => zip.readUInt16LE(at + offset));
    const mode = zip.readUInt32LE(at + 38) >>> 16;
    if (zip.readUInt16LE(at + 8) & ENCRYPTED) throw new UserError("The archive is protected with a password");
    entries.push({
      path: safePath(zip.toString("utf8", at + 46, at + 46 + name)),
      method: zip.readUInt16LE(at + 10),
      size: zip.readUInt32LE(at + 20),
      start: zip.readUInt32LE(at + 42),
      isLink: (mode & FILE_TYPE) === SYMLINK,
      executable: (mode & 0o111) !== 0,
    });
    at += 46 + name + extra + comment;
  }
  return entries;
}

function findEnd(zip) {
  const first = Math.max(0, zip.length - END_SIZE - MAX_COMMENT);
  for (let at = zip.length - END_SIZE; at >= first; at--) if (zip.readUInt32LE(at) === END) return at;
  throw broken();
}

function safePath(name) {
  const file = name.replaceAll("\\", "/");
  const parts = file.replace(/\/$/, "").split("/");
  if (/^[a-z]:|\0/i.test(file) || parts.some((part) => part === "" || part === "." || part === ".."))
    throw new UserError(`The archive holds a path that is not allowed: ${JSON.stringify(name.slice(0, 80))}`);
  return file;
}

const unpack =
  (zip) =>
  (state, { path, method, size, start, executable }) => {
    if (zip.readUInt32LE(start) !== LOCAL) throw broken();
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const packed = zip.subarray(from, from + size);
    if (packed.length !== size || (method !== 0 && method !== 8)) throw broken();
    const data =
      method === 0 ? Buffer.from(packed) : zlib.inflateRawSync(packed, { maxOutputLength: Math.max(1, state.left) });
    if (data.length > state.left) throw tooLarge();
    return { files: [...state.files, { path, data, executable }], left: state.left - data.length };
  };
