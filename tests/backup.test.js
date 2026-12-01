import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBackup, restoreBackup, createZip, readZip } from "../lib/backup.js";

describe("lib/backup — backup strategy", () => {
  it("creates a zip backup of json data files and restores it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ys-backup-"));
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "tenants.json"), JSON.stringify([{ id: "demo" }]));

    const result = await createBackup({ dir, backupDir, keepDays: 7 });
    expect(result.fileName).toMatch(/\.zip$/);

    const backups = fs.readdirSync(backupDir);
    expect(backups.length).toBeGreaterThan(0);

    const zipPath = path.join(backupDir, result.fileName);
    const restored = await restoreBackup({ filePath: zipPath, dir: path.join(dir, "restored") });
    expect(restored.restored.length).toBeGreaterThan(0);
  });

  it("round-trips zip entries through the writer and reader", () => {
    const zipBuffer = createZip([{ path: "data/tenants.json", content: JSON.stringify({ id: "demo" }) }]);
    const entries = readZip(zipBuffer);
    expect(entries).toHaveLength(1);
    expect(entries[0].path).toBe("data/tenants.json");
    expect(entries[0].content).toContain("demo");
  });

  it("prunes backups older than the retention window", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ys-backup-prune-"));
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const stale = path.join(backupDir, "ys-backup-old.zip");
    fs.writeFileSync(stale, "old");
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    fs.utimesSync(stale, old, old);

    await createBackup({ dir, backupDir, keepDays: 7 });
    expect(fs.existsSync(stale)).toBe(false);
  });
});
