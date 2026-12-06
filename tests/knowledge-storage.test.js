import { describe, it, expect, beforeEach } from "vitest";
import {
  createKnowledgeFile,
  createTenant,
  deleteKnowledgeFile,
  getKnowledgeFile,
  getKnowledgeFileByChecksum,
  getKnowledgeRows,
  listKnowledgeFiles,
  replaceKnowledgeRows,
  resetMemoryStore,
  searchKnowledgeRows,
  updateKnowledgeFile,
} from "../lib/memory-store.js";

const TENANT = "demo";

function fileInput(overrides = {}) {
  return {
    tenantId: TENANT,
    name: "catalogue.xlsx",
    originalName: "catalogue.xlsx",
    fileType: "xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    sizeBytes: 2048,
    buffer: Buffer.from("demo-bytes"),
    columns: ["name", "price", "location"],
    mapping: { name: "Unit", price: "Price", location: "Location" },
    metadata: { sheetName: "Sheet1" },
    errors: [],
    checksum: "checksum-1",
    status: "ready",
    rowCount: 2,
    errorCount: 0,
    ...overrides,
  };
}

function rowsFor(fileId) {
  return [
    {
      rowIndex: 2,
      data: { name: "شقة التجمع", price: "3,000,000", location: "التجمع الخامس" },
      searchText: "شقة التجمع 3,000,000 التجمع الخامس",
    },
    {
      rowIndex: 3,
      data: { name: "فيلا الشيخ زايد", price: "8,000,000", location: "الشيخ زايد" },
      searchText: "فيلا الشيخ زايد 8,000,000 الشيخ زايد",
    },
  ].map((row) => ({ ...row, fileId }));
}

beforeEach(() => {
  resetMemoryStore();
});

describe("knowledge storage", () => {
  it("creates a file and lists it for its tenant only", () => {
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    const demoFile = createKnowledgeFile(fileInput());
    createKnowledgeFile(fileInput({ tenantId: "acme", checksum: "checksum-2" }));

    expect(demoFile).toMatchObject({ tenantId: TENANT, name: "catalogue.xlsx", rowCount: 2 });
    expect(demoFile).not.toHaveProperty("fileData");
    expect(demoFile).not.toHaveProperty("buffer");
    expect(listKnowledgeFiles(TENANT)).toHaveLength(1);
    expect(listKnowledgeFiles("acme")).toHaveLength(1);
  });

  it("returns a file by id only inside the owning tenant", () => {
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    const file = createKnowledgeFile(fileInput());

    expect(getKnowledgeFile(TENANT, file.id)).toMatchObject({ id: file.id });
    expect(getKnowledgeFile("acme", file.id)).toBeNull();
    expect(getKnowledgeFile("demo", "missing")).toBeNull();
  });

  it("looks a file up by its tenant checksum for idempotent re-import", () => {
    const file = createKnowledgeFile(fileInput());
    expect(getKnowledgeFileByChecksum(TENANT, "checksum-1").id).toBe(file.id);
    expect(getKnowledgeFileByChecksum(TENANT, "nope")).toBeNull();
  });

  it("updates metadata without leaking the stored buffer", () => {
    const file = createKnowledgeFile(fileInput());
    const updated = updateKnowledgeFile(TENANT, file.id, {
      status: "failed",
      errorCount: 3,
      errors: [{ row: 4, field: "name", message: "missing" }],
    });
    expect(updated).toMatchObject({ status: "failed", errorCount: 3 });
    expect(updated.errors).toHaveLength(1);
    expect(updated).not.toHaveProperty("buffer");
    expect(updateKnowledgeFile("acme", file.id, { status: "ready" })).toBeNull();
  });

  it("replaces rows atomically and reads them back in order", () => {
    const file = createKnowledgeFile(fileInput());
    replaceKnowledgeRows(TENANT, file.id, rowsFor(file.id));

    const { rows } = getKnowledgeRows(TENANT, file.id, { limit: 10, offset: 0 });
    expect(rows.map((row) => row.data.name)).toEqual(["شقة التجمع", "فيلا الشيخ زايد"]);
    expect(rows[0]).toMatchObject({ tenantId: TENANT, fileId: file.id, rowIndex: 2 });

    replaceKnowledgeRows(TENANT, file.id, [rowsFor(file.id)[0]]);
    expect(getKnowledgeRows(TENANT, file.id).rows).toHaveLength(1);
  });

  it("never exposes rows from another tenant", () => {
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    const file = createKnowledgeFile(fileInput());
    replaceKnowledgeRows(TENANT, file.id, rowsFor(file.id));

    expect(getKnowledgeRows("acme", file.id).rows).toHaveLength(0);
  });

  it("searches only the caller tenant and matches all terms", () => {
    createTenant({ id: "acme", name: "Acme", slug: "acme" });
    const file = createKnowledgeFile(fileInput());
    replaceKnowledgeRows(TENANT, file.id, rowsFor(file.id));
    const other = createKnowledgeFile(fileInput({ tenantId: "acme", checksum: "checksum-2" }));
    replaceKnowledgeRows("acme", other.id, rowsFor(other.id));

    const results = searchKnowledgeRows(TENANT, { terms: ["التجمع"], limit: 5 });
    expect(results).toHaveLength(1);
    expect(results[0].data.location).toBe("التجمع الخامس");
    expect(results.every((row) => row.tenantId === TENANT)).toBe(true);

    const both = searchKnowledgeRows(TENANT, { terms: ["شقة", "التجمع"], limit: 5 });
    expect(both).toHaveLength(1);
    const none = searchKnowledgeRows(TENANT, { terms: ["شقة", "زايد"], limit: 5 });
    expect(none).toHaveLength(0);
  });

  it("deletes the file and every row that belongs to it", () => {
    const file = createKnowledgeFile(fileInput());
    replaceKnowledgeRows(TENANT, file.id, rowsFor(file.id));

    expect(deleteKnowledgeFile(TENANT, file.id)).toEqual({ deleted: true });
    expect(getKnowledgeFile(TENANT, file.id)).toBeNull();
    expect(getKnowledgeRows(TENANT, file.id).rows).toHaveLength(0);
    expect(deleteKnowledgeFile(TENANT, file.id)).toEqual({ deleted: false });
  });

  it("keeps the same checksum unique to one file per tenant", () => {
    const first = createKnowledgeFile(fileInput());
    const second = createKnowledgeFile(fileInput({ name: "copy.xlsx" }));
    expect(second.id).toBe(first.id);
    expect(listKnowledgeFiles(TENANT)).toHaveLength(1);
  });
});
