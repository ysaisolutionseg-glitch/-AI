// Validation and parsing for Excel/CSV knowledge base uploads.
//
// Uploaded files are untrusted data: nothing here evaluates formulas, macros or
// scripts. Cell values are read as text and only mapped into known fields.

import crypto from "node:crypto";
import path from "node:path";
import readXlsxFile from "read-excel-file/node";
import { normalizeArabicText } from "./search-terms.js";

const DEFAULT_MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/**
 * Resolve the upload cap from process.env.MAX_UPLOAD_BYTES, defaulting to
 * 4 MiB. Invalid values (non-numeric/NaN/0/negative) fall back to the
 * default so a typo cannot disable or invert the cap.
 *
 * Single source of truth: api/knowledge.js imports MAX_UPLOAD_BYTES from
 * this module, so the multer limit, the Arabic error message and the
 * validateUpload parse check can never drift apart. (The separate 10 MiB PDF
 * cap in lib/knowledge/pdf-parse.js is intentional and untouched.)
 *
 * @returns {number} cap in bytes
 */
export function resolveMaxUploadBytes() {
  const parsed = Number(process.env.MAX_UPLOAD_BYTES || DEFAULT_MAX_UPLOAD_BYTES);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_UPLOAD_BYTES;
}

export const MAX_UPLOAD_BYTES = resolveMaxUploadBytes();
export const MAX_ROWS = 5000;
export const ALLOWED_EXTENSIONS = [".xlsx", ".csv"];
export const REQUIRED_FIELDS = ["name"];

const XLSX_MIME_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/zip",
  "application/octet-stream",
  "",
]);

const CSV_MIME_TYPES = new Set([
  "text/csv",
  "application/csv",
  "text/plain",
  "application/vnd.ms-excel",
  "application/octet-stream",
  "",
]);

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0];
const ZIP_MAGIC = [0x50, 0x4b];

// Canonical field -> accepted header aliases (Arabic and English). Aliases are
// normalized on load, so case, spaces, parentheses and Arabic letter variants
// do not matter.
const FIELD_ALIASES = {
  name: [
    "name",
    "unit",
    "unit name",
    "property",
    "property name",
    "title",
    "listing",
    "اسم",
    "الاسم",
    "اسم الوحدة",
    "الوحدة",
    "اسم العقار",
    "العقار",
    "اسم المشروع",
    "المشروع",
    "العنوان",
  ],
  price: [
    "price",
    "total price",
    "unit price",
    "cost",
    "amount",
    "سعر",
    "السعر",
    "سعر الوحدة",
    "السعر الاجمالي",
    "السعر الإجمالي",
    "المبلغ",
    "التكلفة",
  ],
  location: [
    "location",
    "city",
    "district",
    "region",
    "compound",
    "project location",
    "موقع",
    "الموقع",
    "المنطقة",
    "المدينة",
    "الحي",
    "الكمبوند",
    "الكومباوند",
    "المكان",
  ],
  area: [
    "area",
    "size",
    "sqm",
    "square meters",
    "built up area",
    "bua",
    "مساحة",
    "المساحة",
    "مساحة الوحدة",
    "عدد الامتار",
    "عدد الأمتار",
    "متر",
  ],
  bedrooms: [
    "bedrooms",
    "bedroom",
    "beds",
    "rooms",
    "غرف",
    "غرف النوم",
    "عدد الغرف",
    "عدد غرف النوم",
  ],
  bathrooms: ["bathrooms", "bathroom", "baths", "حمام", "حمامات", "الحمامات", "عدد الحمامات"],
  type: [
    "type",
    "property type",
    "unit type",
    "category",
    "نوع",
    "نوع العقار",
    "نوع الوحدة",
  ],
  purpose: ["purpose", "usage", "غرض", "الغرض", "الاستخدام"],
  description: ["description", "details", "notes", "الوصف", "التفاصيل", "ملاحظات", "تفاصيل"],
  phone: [
    "phone",
    "mobile",
    "telephone",
    "whatsapp",
    "تليفون",
    "الهاتف",
    "الموبايل",
    "رقم الموبايل",
    "واتساب",
  ],
  url: ["url", "link", "website", "رابط", "لينك"],
  status: ["status", "حالة", "متاح"],
  // Catalog v1 fields
  property_type: [
    "property_type",
    "property type",
    "unit type",
    "unit_type",
    "نوع العقار",
    "نوع الوحدة",
    "النوع",
    "Property Type",
  ],
  finishing: [
    "finishing",
    "finish",
    "التشطيب",
    "التشطيبات",
    "Finishing",
  ],
  down_payment_pct: [
    "down_payment_pct",
    "down payment %",
    "downpayment %",
    "down payment percent",
    "الدفعة المقدمة %",
    "الدفعة المقدمة نسبة",
    "نسبة الدفعة المقدمة",
    "Down Payment %",
  ],
  installment_years: [
    "installment_years",
    "installment years",
    "installment duration",
    "سنوات التقسيط",
    "مدة التقسيط",
    "سنوات السداد",
    "Installment Years",
  ],
  installment_freq: [
    "installment_freq",
    "installment frequency",
    "payment frequency",
    "دورية السداد",
    "دورية الدفع",
    "تكرار السداد",
    "Installment Frequency",
  ],
  maturity_payments: [
    "maturity_payments",
    "maturity payments",
    "balloon payments",
    "دفعات الاستحقاق",
    "دفعات نهاية المدة",
    "Maturity Payments",
  ],
  availability: [
    "availability",
    "state",
    "التوفر",
    "الحالة",
    "Availability",
    "Status",
  ],
  project: [
    "project",
    "compound",
    "project name",
    "compound name",
    "المشروع",
    "الكمبوند",
    "اسم المشروع",
    "Project",
    "Compound",
  ],
  external_id: [
    "external_id",
    "external id",
    "id",
    "key",
    "unit id",
    "unit_key",
    "المفتاح",
    "المعرف",
    "معرف الوحدة",
    "External ID",
    "Unit ID",
  ],
};

const FIELD_ORDER = Object.keys(FIELD_ALIASES);

export const KNOWLEDGE_FIELDS = FIELD_ORDER;

// Catalog v1 fields that map to the units table
// Only catalog-specific fields (not basic fields like name/area/price/purpose that exist in legacy imports)
// These fields indicate the import is a full catalog upload, not just a price list
export const CATALOG_UNIT_FIELDS = [
  "property_type",
  "finishing",
  "down_payment_pct",
  "installment_years",
  "installment_freq",
  "maturity_payments",
  "availability",
  "project",
  "external_id",
];

export class KnowledgeError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "KnowledgeError";
    this.code = code;
    this.details = details;
  }
}

function knowledgeError(code, message, details) {
  return new KnowledgeError(code, message, details);
}

function fail(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * Normalize a header label for alias matching.
 *
 * @param {string} value
 * @returns {string}
 */
export function normalizeHeader(value) {
  return String(value ?? "")
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[\u064B-\u0652\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[_\-/\\]+/g, " ")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NORMALIZED_ALIASES = Object.fromEntries(
  FIELD_ORDER.map((field) => [field, new Set(FIELD_ALIASES[field].map(normalizeHeader))]),
);

/**
 * Sanitize an uploaded filename into a display-only name. The result is never
 * used as a filesystem path.
 *
 * @param {string} name
 * @returns {string}
 */
export function sanitizeFilename(name) {
  const base = String(name ?? "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .replace(/^\.+/, "");
  return base || "upload";
}

function startsWithBytes(buffer, bytes) {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

function isZip(buffer) {
  return (
    startsWithBytes(buffer, ZIP_MAGIC) &&
    [0x03, 0x05, 0x07].includes(buffer[2]) &&
    buffer[3] <= 0x08
  );
}

function containsMacroProject(buffer) {
  return buffer.toString("latin1").toLowerCase().includes("vbaproject.bin");
}

/**
 * Validate an upload before any parsing happens.
 *
 * @param {{buffer?: Buffer, filename?: string, mimetype?: string}} input
 * @returns {{ok: true, kind: "xlsx"|"csv"} | {ok: false, error: {code: string, message: string}}}
 */
export function validateUpload({ buffer, filename, mimetype } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return fail("empty_file", "الملف فاضي. ارفع ملف فيه بيانات.");
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return fail(
      "too_large",
      `الملف أكبر من الحد المسموح (${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} ميجا) — قسّمه أو ارفعه لاحقًا من نظام التخزين`,
    );
  }
  const extension = path.extname(sanitizeFilename(filename)).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return fail("unsupported_type", "مسموح بملفات .xlsx و .csv فقط.");
  }
  const mime = String(mimetype ?? "").toLowerCase().split(";")[0].trim();
  const kind = extension === ".csv" ? "csv" : "xlsx";
  if (kind === "csv") {
    if (!CSV_MIME_TYPES.has(mime)) {
      return fail("unsupported_type", "نوع الملف مش مدعوم. استخدم .csv أو .xlsx.");
    }
    if (startsWithBytes(buffer, OLE_MAGIC) || buffer.includes(0x00)) {
      return fail("invalid_content", "الملف مش CSV نصي صالح.");
    }
    return { ok: true, kind };
  }
  if (!XLSX_MIME_TYPES.has(mime)) {
    return fail("unsupported_type", "نوع الملف مش مدعوم. استخدم .xlsx أو .csv.");
  }
  if (!isZip(buffer) || !buffer.includes("[Content_Types].xml")) {
    return fail("invalid_content", "الملف مش ملف Excel صالح.");
  }
  if (containsMacroProject(buffer)) {
    return fail("macro_not_allowed", "الملفات اللي فيها ماكرو مش مسموحة. احفظها .xlsx عادية.");
  }
  return { ok: true, kind };
}

/**
 * Convert a spreadsheet cell into a trimmed string.
 *
 * @param {unknown} value
 * @returns {string}
 */
function cellToString(value) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    const day = String(value.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value).trim();
}

/**
 * Detect the delimiter of a CSV file from its first line.
 *
 * @param {string} text
 * @returns {string}
 */
function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const candidates = [",", ";", "\t"];
  let best = ",";
  let bestCount = -1;
  for (const candidate of candidates) {
    const count = firstLine.split(candidate).length - 1;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/**
 * RFC4180-style CSV parser: quoted fields, escaped quotes, CRLF and BOM.
 *
 * @param {string} input
 * @param {string} delimiter
 * @returns {string[][]}
 */
export function parseCsv(input, delimiter = ",") {
  let text = String(input ?? "");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === "") {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Turn a raw matrix into unique headers and string rows, dropping leading and
 * trailing empty rows but keeping blank rows in the middle so row numbers stay
 * aligned with the spreadsheet.
 *
 * @param {unknown[][]} matrix
 * @returns {{headers: string[], rows: string[][]}}
 */
function normalizeMatrix(matrix) {
  const isBlank = (row) => !Array.isArray(row) || row.every((cell) => cellToString(cell) === "");
  let start = 0;
  while (start < matrix.length && isBlank(matrix[start])) start += 1;
  let end = matrix.length;
  while (end > start && isBlank(matrix[end - 1])) end -= 1;
  if (start >= end) {
    throw knowledgeError("empty_file", "الملف مفيهوش بيانات.");
  }

  const headerCells = (matrix[start] || []).map(cellToString);
  let width = headerCells.length;
  while (width > 0 && headerCells[width - 1] === "") width -= 1;
  if (width === 0) {
    throw knowledgeError("empty_file", "الملف مفيهوش عنوان للأعمدة.");
  }

  const used = new Map();
  const headers = headerCells.slice(0, width).map((label, index) => {
    const base = label || `Column ${index + 1}`;
    const count = (used.get(base) || 0) + 1;
    used.set(base, count);
    return count === 1 ? base : `${base} ${count}`;
  });

  const rows = [];
  for (let index = start + 1; index < end; index += 1) {
    const cells = (matrix[index] || []).map(cellToString);
    rows.push(Array.from({ length: width }, (_, column) => cells[column] ?? ""));
  }
  if (rows.length === 0) {
    throw knowledgeError("empty_file", "الملف مفيهوش صفوف بيانات تحت العناوين.");
  }
  return { headers, rows };
}

/**
 * Parse an uploaded workbook or CSV into headers and string rows.
 *
 * @param {{buffer: Buffer, kind: "xlsx"|"csv", maxRows?: number}} input
 * @returns {Promise<{headers: string[], rows: string[][], sheetName: string, truncated: boolean}>}
 */
export async function parseSpreadsheet({ buffer, kind, maxRows = MAX_ROWS } = {}) {
  let sheetName = "CSV";
  let matrix;
  if (kind === "csv") {
    const text = buffer.toString("utf8");
    if (text.includes("\u0000")) {
      throw knowledgeError("invalid_content", "الملف مش CSV نصي صالح.");
    }
    matrix = parseCsv(text, detectDelimiter(text));
  } else if (kind === "xlsx") {
    try {
      const sheets = await readXlsxFile(buffer);
      const first = Array.isArray(sheets) ? sheets[0] : null;
      if (!first || !Array.isArray(first.data)) {
        throw knowledgeError("invalid_content", "الملف مش ملف Excel صالح.");
      }
      matrix = first.data;
      sheetName = first.sheet || "Sheet1";
    } catch (error) {
      if (error instanceof KnowledgeError) throw error;
      throw knowledgeError("invalid_content", "مش قادرين نقرأ ملف Excel ده.");
    }
  } else {
    throw knowledgeError("unsupported_type", "نوع الملف مش مدعوم.");
  }

  const { headers, rows } = normalizeMatrix(matrix);
  const limit = Math.max(1, Number(maxRows) || MAX_ROWS);
  const truncated = rows.length > limit;
  return { headers, rows: truncated ? rows.slice(0, limit) : rows, sheetName, truncated };
}

/**
 * Match spreadsheet headers to canonical fields.
 *
 * @param {string[]} headers
 * @returns {{mapping: Record<string,string>, columns: string[], missing: string[]}}
 */
export function autoMapColumns(headers = []) {
  const mapping = {};
  headers.forEach((header) => {
    const normalized = normalizeHeader(header);
    if (!normalized) return;
    for (const field of FIELD_ORDER) {
      if (mapping[field]) continue;
      if (NORMALIZED_ALIASES[field].has(normalized)) {
        mapping[field] = header;
        return;
      }
    }
  });
  const missing = REQUIRED_FIELDS.filter((field) => !mapping[field]);
  return { mapping, columns: [...headers], missing };
}

/**
 * Build canonical knowledge rows and collect per-row errors.
 *
 * @param {{headers: string[], rows: string[][], mapping: Record<string,string>, requiredFields?: string[]}} input
 * @returns {{rows: Array<{rowIndex: number, data: Record<string,string>, searchText: string}>, errors: Array<{row: number, field: string, message: string}>}}
 */
export function buildKnowledgeRows({
  headers = [],
  rows = [],
  mapping = {},
  requiredFields = REQUIRED_FIELDS,
} = {}) {
  const columns = new Map(headers.map((header, index) => [header, index]));
  const pairs = FIELD_ORDER.filter((field) => mapping[field] && columns.has(mapping[field])).map(
    (field) => [field, columns.get(mapping[field])],
  );
  const errors = [];

  const missingRequired = requiredFields.filter((field) => !pairs.some(([name]) => name === field));
  if (missingRequired.length > 0) {
    for (const field of missingRequired) {
      errors.push({ row: 1, field, message: `Missing required column for "${field}"` });
    }
    return { rows: [], errors };
  }

  const built = [];
  rows.forEach((cells, index) => {
    const rowNumber = index + 2;
    const data = {};
    for (const [field, column] of pairs) {
      const value = cellToString(cells[column]);
      if (value !== "") data[field] = value;
    }
    if (Object.keys(data).length === 0) return;
    const missing = requiredFields.filter((field) => !data[field]);
    if (missing.length > 0) {
      for (const field of missing) {
        errors.push({ row: rowNumber, field, message: `Row ${rowNumber} is missing "${field}"` });
      }
      return;
    }
    built.push({
      rowIndex: rowNumber,
      data,
      searchText: normalizeArabicText(Object.values(data).join(" ")),
    });
  });

  return { rows: built, errors };
}

/**
 * SHA-256 hex digest of an upload, used for idempotent re-import.
 *
 * @param {Buffer} buffer
 * @returns {string}
 */
export function computeChecksum(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}
