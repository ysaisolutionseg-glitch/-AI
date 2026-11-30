import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBackup, restoreBackup, createZip, readZip } from "../lib/backup.js";

describe("lib/backup — backup strategy", () => {
  it("creates a zip backup of json data files and restores it", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ys-backup-"));
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "tenants.json"), JSON.stringify([{ id: "demo" }]));

    const result = createBackup({ dir, backupDir, keepDays: 7 });
    expect(result.fileName).toMatch(/\.zip$/);

    const backups = fs.readdirSync(backupDir);
    expect(backups.length).toBeGreaterThan(0);

    const zipPath = path.join(backupDir, result.fileName);
    const restored = restoreBackup({ filePath: zipPath, dir: path.join(dir, "restored") });
    expect(restored.restored.length).toBeGreaterThan(0);
  });

  it("round-trips zip entries through the writer and reader", () => {
    const zipBuffer = createZip([{ path: "data/tenants.json", content: JSON.stringify({ id: "demo" }) }]);
    const entries = readZip(zipBuffer);
    expect(entries).toHaveLength(1);
    expect(entries[0].path).toBe("data/tenants.json");
    expect(entries[0].content).toContain("demo");
  });
});
