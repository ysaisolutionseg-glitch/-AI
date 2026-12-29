// Backup — ZIP snapshots of the data layer. When DATABASE_URL is configured
// the snapshot comes from PostgreSQL (tenants/leads/conversations tables);
// otherwise the local JSON files are archived as before.

import fsp from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { isDatabaseConfigured } from "./database.js";
import { exportSnapshot, restoreSnapshot } from "./db-service.js";

const DATA_DIR = config.dataDir;
const BACKUPS_DIR = path.join(DATA_DIR, "backups");
const SNAPSHOT_ENTRY = "data/db-snapshot.json";

export const BACKUP_KEEP_DAYS = 7;

// ZIP reader bounds (pinned by tests/backup-zip-hardening.test.js): entry
// count, per-entry uncompressed size and total uncompressed size are all
// attacker-influenced header fields — a zip-bomb shape must be rejected
// before any content is materialized.
const ZIP_MAX_ENTRIES = 2000;
const ZIP_MAX_ENTRY_BYTES = 25 * 1024 * 1024;
const ZIP_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const ZIP_EOCD_SIZE = 22;
const ZIP_CD_HEADER_SIZE = 46;
const ZIP_LOCAL_HEADER_SIZE = 30;
const ZIP_STORED_METHOD = 0;
const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CD_SIGNATURE = 0x02014b50;
const ZIP_LOCAL_SIGNATURE = 0x04034b50;

function crc32(buffer) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = (crc >>> 8) ^ table[(crc ^ buffer[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

export function createZip(entries) {
  const encoder = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.path, "utf8");
    const data = typeof entry.content === "string" ? encoder.encode(entry.content) : Buffer.from(entry.content);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const localBlock = Buffer.concat([local, nameBytes, data]);
    chunks.push(localBlock);
    central.push({ nameBytes, data, crc, offset, size: data.length });
    offset += localBlock.length;
  }
  const centralBufs = [];
  const cdStart = offset;
  let cdOffset = cdStart;
  for (const entry of central) {
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt32LE(entry.crc, 16);
    cd.writeUInt32LE(entry.size, 20);
    cd.writeUInt32LE(entry.size, 24);
    cd.writeUInt16LE(entry.nameBytes.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt32LE(0, 36);
    cd.writeUInt32LE(0, 40);
    cd.writeUInt32LE(entry.offset, 42);
    centralBufs.push(Buffer.concat([cd, entry.nameBytes]));
    cdOffset += 46 + entry.nameBytes.length;
  }
  const cdBuf = Buffer.concat(centralBufs);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(central.length, 8);
  eocd.writeUInt16LE(central.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(cdStart, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

function invalidZip(detail) {
  const error = new Error(`Invalid ZIP: ${detail}`);
  error.code = "INVALID_ZIP";
  return error;
}

/**
 * Entry paths must stay inside the restore directory: no absolute paths, no
 * traversal segments, no backslashes (Windows separators / drive letters),
 * no empty or dot segments. createZip never emits these; a crafted archive
 * might (pinned by tests/backup-zip-hardening.test.js).
 */
function isSafeEntryPath(name) {
  if (!name || typeof name !== "string") return false;
  if (name.startsWith("/") || name.startsWith("\\")) return false;
  if (name.includes("\\")) return false;
  if (name.includes("\0")) return false;
  const segments = name.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return false;
  }
  if (/^[a-zA-Z]:/.test(segments[0])) return false;
  return true;
}

/**
 * Read entries from a ZIP buffer.
 *
 * Every header field is validated against the buffer bounds before use:
 * entry count, central-directory offset/size, per-entry and total
 * uncompressed size, local-header offset, and the compression method (only
 * stored/method 0 is supported — createZip only ever emits it). Traversal
 * and absolute entry paths are rejected. Throws Error("Invalid ZIP: …")
 * (code INVALID_ZIP) on any violation — never a raw RangeError or clamped
 * subarray read.
 *
 * @param {Buffer} buffer
 * @returns {Array<{path: string, content: string}>}
 */
export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw invalidZip("input must be a Buffer");
  }
  const eocdOffset = findEocd(buffer);
  if (eocdOffset === -1) {
    throw invalidZip("EOCD not found");
  }
  if (eocdOffset + ZIP_EOCD_SIZE > buffer.length) {
    throw invalidZip("truncated EOCD");
  }
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  // Entry-count cap before walking the directory: a hostile EOCD can claim
  // up to 65535 entries; this reader never materializes more than 2000.
  if (entryCount > ZIP_MAX_ENTRIES) {
    throw invalidZip(`entry count ${entryCount} exceeds the cap of ${ZIP_MAX_ENTRIES}`);
  }
  if (cdOffset + cdSize > buffer.length) {
    throw invalidZip("central directory outside the buffer");
  }
  const entries = [];
  let totalUncompressed = 0;
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + ZIP_CD_HEADER_SIZE > buffer.length) {
      throw invalidZip("truncated central directory");
    }
    if (buffer.readUInt32LE(cursor) !== ZIP_CD_SIGNATURE) {
      throw invalidZip("bad central directory entry");
    }
    const method = buffer.readUInt16LE(cursor + 10);
    if (method !== ZIP_STORED_METHOD) {
      throw invalidZip(`unsupported compression method ${method}`);
    }
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    if (nameLen === 0 || cursor + ZIP_CD_HEADER_SIZE + nameLen > buffer.length) {
      throw invalidZip("truncated entry name");
    }
    const name = buffer.toString("utf8", cursor + ZIP_CD_HEADER_SIZE, cursor + ZIP_CD_HEADER_SIZE + nameLen);
    if (!isSafeEntryPath(name)) {
      throw invalidZip("unsafe entry path");
    }
    // Per-entry cap: a handful of real bytes may not declare 25 MB of
    // uncompressed content (zip-bomb shape).
    if (uncompressedSize > ZIP_MAX_ENTRY_BYTES) {
      throw invalidZip(`entry ${name} exceeds the per-entry uncompressed cap`);
    }
    if (localOffset + ZIP_LOCAL_HEADER_SIZE > buffer.length) {
      throw invalidZip("local header offset outside the buffer");
    }
    if (buffer.readUInt32LE(localOffset) !== ZIP_LOCAL_SIGNATURE) {
      throw invalidZip("bad local file header");
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + ZIP_LOCAL_HEADER_SIZE + localNameLen + localExtraLen;
    // Never clamp: data running past the buffer is malformed, not short.
    if (dataStart + uncompressedSize > buffer.length) {
      throw invalidZip(`entry ${name} data runs past the buffer`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > ZIP_MAX_TOTAL_BYTES) {
      throw invalidZip("archive exceeds the total uncompressed size cap");
    }
    entries.push({ path: name, content: buffer.subarray(dataStart, dataStart + uncompressedSize).toString("utf8") });
    cursor += ZIP_CD_HEADER_SIZE + nameLen + extraLen + commentLen;
    if (cursor > buffer.length) {
      throw invalidZip("central directory overruns the buffer");
    }
  }
  return entries;
}

function findEocd(buffer) {
  const maxOffset = Math.max(0, buffer.length - ZIP_EOCD_SIZE - 65535);
  for (let i = buffer.length - ZIP_EOCD_SIZE; i >= maxOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === ZIP_EOCD_SIGNATURE) {
      return i;
    }
  }
  return -1;
}

async function listJsonFiles(dir) {
  const files = [];
  let dirents;
  try {
    dirents = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    // Missing directory: nothing to archive.
    return files;
  }
  for (const entry of dirents) {
    if (entry.isDirectory()) continue;
    if (!entry.name.endsWith(".json")) continue;
    files.push(path.join(dir, entry.name));
  }
  return files;
}

/**
 * Create a ZIP backup of the data layer.
 *
 * - DATABASE_URL configured: exports a database snapshot (tenants, leads,
 *   conversations) as data/db-snapshot.json inside the archive.
 * - Otherwise: archives the local JSON files in `dir`.
 *
 * @param {object} params
 * @param {string} params.dir
 * @param {string} params.backupDir
 * @param {number} params.keepDays
 * @returns {Promise<object>}
 */
export async function createBackup({ dir = DATA_DIR, backupDir = BACKUPS_DIR, keepDays = BACKUP_KEEP_DAYS } = {}) {
  const entries = [];
  if (isDatabaseConfigured()) {
    const snapshot = await exportSnapshot();
    entries.push({ path: SNAPSHOT_ENTRY, content: JSON.stringify(snapshot, null, 2) });
  } else {
    const files = (await listJsonFiles(dir)).sort();
    for (const file of files) {
      // Entry names stay inside `data/`: the hardened readZip rejects
      // traversal segments, and a project-root-relative path would contain
      // ".." whenever DATA_DIR lives outside the repository (e.g. /tmp on
      // Vercel). Restore consumes the basename anyway.
      entries.push({
        path: `data/${path.basename(file)}`,
        content: await fsp.readFile(file, "utf8"),
      });
    }
  }

  const zipBuffer = createZip(entries);
  await fsp.mkdir(backupDir, { recursive: true });
  const fileName = `ys-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
  await fsp.writeFile(path.join(backupDir, fileName), zipBuffer);
  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  for (const existing of await fsp.readdir(backupDir)) {
    if (!existing.endsWith(".zip")) continue;
    const filePath = path.join(backupDir, existing);
    const stats = await fsp.stat(filePath);
    if (stats.mtimeMs < cutoff) {
      await fsp.unlink(filePath);
    }
  }
  const backups = (await fsp.readdir(backupDir)).filter((f) => f.endsWith(".zip"));
  return { fileName, backups };
}

/**
 * Resolve a client-supplied backup file name inside the backups directory.
 * Rejects absolute paths, traversal, separators, and non-zip files.
 *
 * @param {string} filePath
 * @param {string} backupDir
 * @returns {string} absolute path inside backupDir
 */
export function resolveBackupFilePath(filePath, backupDir = BACKUPS_DIR) {
  const raw = String(filePath || "").trim();
  const invalid = (message) => {
    const error = new Error(message);
    error.status = 400;
    error.code = "INVALID_BACKUP_PATH";
    return error;
  };
  if (!raw) throw invalid("Backup file path is required");
  if (path.isAbsolute(raw) || raw.includes("..") || raw.includes("/") || raw.includes("\\")) {
    throw invalid("Backup file path must be a file name inside data/backups");
  }
  if (!raw.toLowerCase().endsWith(".zip")) {
    throw invalid("Backup file must be a .zip archive");
  }
  const base = path.resolve(backupDir);
  const resolved = path.resolve(base, raw);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw invalid("Backup file path must be inside data/backups");
  }
  return resolved;
}

/**
 * Restore a backup archive. A database snapshot entry restores PostgreSQL
 * tables; remaining JSON entries are written to `dir`.
 *
 * @param {object} params
 * @param {string} params.filePath
 * @param {string} params.dir
 * @returns {Promise<{restored: string[], database?: object}>}
 */
export async function restoreBackup({ filePath, dir = DATA_DIR } = {}) {
  // All file I/O is async (fs/promises) — the restore must not block the
  // event loop. readZip stays synchronous: tests/backup.test.js pins the
  // sync export contract, and the bounds are enforced inside it.
  const buffer = await fsp.readFile(filePath);
  const entries = readZip(buffer);
  const restored = [];
  let database = null;

  for (const entry of entries) {
    if (entry.path === SNAPSHOT_ENTRY) {
      // A corrupted snapshot must surface as a clean error, never a raw
      // JSON.parse crash (pinned by tests/backup-zip-hardening.test.js).
      let snapshot;
      try {
        snapshot = JSON.parse(entry.content);
      } catch {
        const error = new Error("Backup snapshot entry is not valid JSON");
        error.code = "INVALID_BACKUP_SNAPSHOT";
        throw error;
      }
      if (isDatabaseConfigured()) {
        database = (await restoreSnapshot(snapshot)).restored;
      }
      restored.push(entry.path);
      continue;
    }
    const targetPath = path.join(dir, path.basename(entry.path));
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    await fsp.writeFile(targetPath, entry.content);
    restored.push(entry.path);
  }

  return database ? { restored, database } : { restored };
}
