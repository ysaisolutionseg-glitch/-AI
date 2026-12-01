// Backup — ZIP snapshots of the data layer. When DATABASE_URL is configured
// the snapshot comes from PostgreSQL (tenants/leads/conversations tables);
// otherwise the local JSON files are archived as before.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { isDatabaseConfigured } from "./database.js";
import { exportSnapshot, restoreSnapshot } from "./db-service.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = config.dataDir;
const BACKUPS_DIR = path.join(DATA_DIR, "backups");
const SNAPSHOT_ENTRY = "data/db-snapshot.json";

export const BACKUP_KEEP_DAYS = 7;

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

/**
 * Read entries from a ZIP buffer.
 *
 * @param {Buffer} buffer
 * @returns {Array<{path: string, content: string}>}
 */
export function readZip(buffer) {
  const eocdOffset = findEocd(buffer);
  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP: EOCD not found");
  }
  const entries = [];
  const count = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  let cursor = cdOffset;
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid ZIP: bad central directory entry");
    }
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const name = buffer.toString("utf8", cursor + 46, cursor + 46 + nameLen);
    const size = buffer.readUInt32LE(cursor + 24);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = buffer.subarray(dataStart, dataStart + size);
    entries.push({ path: name, content: data.toString("utf8") });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function findEocd(buffer) {
  const maxOffset = Math.max(0, buffer.length - 22 - 65535);
  for (let i = buffer.length - 22; i >= maxOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      return i;
    }
  }
  return -1;
}

function listJsonFiles(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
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
    const files = listJsonFiles(dir).sort();
    for (const file of files) {
      entries.push({
        path: path.relative(projectRoot, file).split(path.sep).join("/"),
        content: fs.readFileSync(file, "utf8"),
      });
    }
  }

  const zipBuffer = createZip(entries);
  fs.mkdirSync(backupDir, { recursive: true });
  const fileName = `ys-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
  fs.writeFileSync(path.join(backupDir, fileName), zipBuffer);
  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  for (const existing of fs.readdirSync(backupDir)) {
    if (!existing.endsWith(".zip")) continue;
    const filePath = path.join(backupDir, existing);
    const stats = fs.statSync(filePath);
    if (stats.mtimeMs < cutoff) {
      fs.unlinkSync(filePath);
    }
  }
  return { fileName, backups: fs.readdirSync(backupDir).filter((f) => f.endsWith(".zip")) };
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
  const buffer = fs.readFileSync(filePath);
  const entries = readZip(buffer);
  const restored = [];
  let database = null;

  for (const entry of entries) {
    if (entry.path === SNAPSHOT_ENTRY) {
      const snapshot = JSON.parse(entry.content);
      if (isDatabaseConfigured()) {
        database = (await restoreSnapshot(snapshot)).restored;
      }
      restored.push(entry.path);
      continue;
    }
    const targetPath = path.join(dir, path.basename(entry.path));
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, entry.content);
    restored.push(entry.path);
  }

  return database ? { restored, database } : { restored };
}
