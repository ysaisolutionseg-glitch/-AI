// #15 — backup ZIP reader hardening (zip-bomb shape, malformed offsets,
// traversal paths) + corrupted-snapshot restore guard.
//
// readZip must stay synchronous (tests/backup.test.js pins the sync export
// contract); the bounds are enforced inside it. createBackup/restoreBackup
// keep their async signatures but move file I/O off the sync fs calls.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createZip, readZip, restoreBackup } from "../lib/backup.js";

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;

function findSignature(buffer, sig, from = 0) {
  for (let i = from; i <= buffer.length - 4; i += 1) {
    if (buffer.readUInt32LE(i) === sig) return i;
  }
  return -1;
}

function centralDirectoryEntries(buffer) {
  const offsets = [];
  let cursor = 0;
  while ((cursor = findSignature(buffer, CD_SIG, cursor)) !== -1) {
    offsets.push(cursor);
    cursor += 4;
  }
  return offsets;
}

function validZip() {
  return createZip([
    { path: "data/a.json", content: JSON.stringify({ id: "a" }) },
    { path: "data/b.json", content: JSON.stringify({ id: "b" }) },
  ]);
}

describe("#15 readZip — bounds and path validation", () => {
  it("still reads well-formed archives", () => {
    const entries = readZip(validZip());
    expect(entries).toHaveLength(2);
    expect(entries[0].path).toBe("data/a.json");
    expect(JSON.parse(entries[0].content).id).toBe("a");
  });

  it("rejects an entry whose declared uncompressed size exceeds the per-entry cap", () => {
    const buffer = Buffer.from(validZip());
    const [cd] = centralDirectoryEntries(buffer);
    // 26 MB declared for a handful of real bytes: zip-bomb shape.
    buffer.writeUInt32LE(26 * 1024 * 1024, cd + 24);
    expect(() => readZip(buffer)).toThrow(/Invalid ZIP/i);
  });

  it("rejects an archive whose total uncompressed size exceeds the cap", () => {
    const buffer = Buffer.from(
      createZip(
        Array.from({ length: 5 }, (_, i) => ({ path: `data/f${i}.json`, content: "x" })),
      ),
    );
    const cds = centralDirectoryEntries(buffer);
    expect(cds).toHaveLength(5);
    // Each entry passes the 25 MB per-entry cap; 5 × 24 MB = 120 MB > 100 MB.
    for (const cd of cds) {
      buffer.writeUInt32LE(24 * 1024 * 1024, cd + 24);
    }
    expect(() => readZip(buffer)).toThrow(/Invalid ZIP/i);
  });

  it("rejects more entries than the cap before walking the directory", () => {
    const buffer = Buffer.from(validZip());
    const eocd = findSignature(buffer, EOCD_SIG);
    buffer.writeUInt16LE(2500, eocd + 10);
    expect(() => readZip(buffer)).toThrow(/Invalid ZIP/i);
  });

  it("rejects a local-header offset outside the buffer", () => {
    const buffer = Buffer.from(validZip());
    const [cd] = centralDirectoryEntries(buffer);
    buffer.writeUInt32LE(0xfffffff0, cd + 42);
    expect(() => readZip(buffer)).toThrow(/Invalid ZIP/i);
  });

  it("rejects a central-directory offset outside the buffer", () => {
    const buffer = Buffer.from(validZip());
    const eocd = findSignature(buffer, EOCD_SIG);
    buffer.writeUInt32LE(buffer.length + 100, eocd + 16);
    expect(() => readZip(buffer)).toThrow(/Invalid ZIP/i);
  });

  it("rejects a truncated central directory instead of clamping reads", () => {
    const buffer = Buffer.from(validZip());
    const eocd = findSignature(buffer, EOCD_SIG);
    // Point the CD a few bytes before the end: the first 46-byte header can
    // no longer fit.
    buffer.writeUInt32LE(buffer.length - 10, eocd + 16);
    expect(() => readZip(buffer)).toThrow(/Invalid ZIP/i);
  });

  it("rejects entry data that would be silently truncated", () => {
    const buffer = Buffer.from(validZip());
    const [cd] = centralDirectoryEntries(buffer);
    // Declare a size that fits the per-entry cap but runs past the buffer.
    buffer.writeUInt32LE(buffer.length, cd + 24);
    expect(() => readZip(buffer)).toThrow(/Invalid ZIP/i);
  });

  it("rejects traversal and absolute entry paths", () => {
    for (const evil of ["../evil.json", "a/../../etc/passwd", "/etc/passwd", "C:\\windows\\win.ini"]) {
      const buffer = createZip([{ path: evil, content: "x" }]);
      expect(() => readZip(buffer), `path not rejected: ${evil}`).toThrow(/Invalid ZIP/i);
    }
  });

  it("rejects archives using a compression method other than stored", () => {
    const buffer = Buffer.from(validZip());
    const [cd] = centralDirectoryEntries(buffer);
    // createZip only ever emits stored (method 0); a deflate header would
    // yield garbage content downstream.
    buffer.writeUInt16LE(8, cd + 10);
    expect(() => readZip(buffer)).toThrow(/Invalid ZIP/i);
  });
});

describe("#15 restoreBackup — corrupted snapshot guard + async I/O", () => {
  it("rejects a corrupted snapshot entry with a clean error, not a raw parse crash", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ys-restore-corrupt-"));
    const filePath = path.join(dir, "broken.zip");
    fs.writeFileSync(filePath, createZip([{ path: "data/db-snapshot.json", content: "{{{bad" }]));

    let caught = null;
    try {
      await restoreBackup({ filePath, dir: path.join(dir, "restored") });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught?.code).toBe("INVALID_BACKUP_SNAPSHOT");

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("still restores a well-formed archive through the async path", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ys-restore-ok-"));
    const filePath = path.join(dir, "good.zip");
    fs.writeFileSync(
      filePath,
      createZip([
        { path: "data/db-snapshot.json", content: JSON.stringify({ tenants: [], leads: [] }) },
        { path: "data/tenants.json", content: JSON.stringify([{ id: "demo" }]) },
      ]),
    );

    const restored = await restoreBackup({ filePath, dir: path.join(dir, "restored") });
    expect(restored.restored).toHaveLength(2);
    expect(fs.existsSync(path.join(dir, "restored", "tenants.json"))).toBe(true);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});