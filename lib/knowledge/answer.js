// Grounded answers from a tenant's knowledge base.
//
// The answer is built only from stored rows. When nothing matches, the reply is
// a fixed Arabic fallback, never an invented unit. Every answer names the source
// file and its last update date so the customer (and the admin) can verify it.

import { countKnowledgeFilesForTenant, searchKnowledge } from "./service.js";

export const FALLBACK_ANSWER =
  "للأسف، مفيش وحدات متطابقة حالياً. ممكن تسيب بياناتك ونتواصل معاك؟";

export const KNOWLEDGE_TOOL = {
  type: "function",
  function: {
    name: "knowledge_base_search",
    description:
      "Search the tenant's uploaded property catalogue (Excel/CSV) for units that match the customer's question. Use it when the customer asks about available units, prices, locations, sizes or amenities.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "The customer's search terms, e.g. the location, property type or budget they asked about.",
        },
      },
      required: ["query"],
    },
  },
};

const PROPERTY_NOUNS = [
  "شقه",
  "شقق",
  "فيلا",
  "فيلل",
  "دوبلكس",
  "تاون هاوس",
  "استوديو",
  "مكتب",
  "محل",
  "وحده",
  "وحدات",
  "عقار",
  "عقارات",
  "كمبوند",
  "كومباوند",
  "مشروع",
  "project",
  "unit",
  "units",
  "apartment",
  "apartments",
  "villa",
  "villas",
  "duplex",
  "townhouse",
  "studio",
  "office",
  "property",
  "properties",
  "listing",
  "listings",
  "compound",
];

const PRICE_QUESTION_PATTERN = /(?:^|[\s،])(?:بكام|السعر\s*كام|كام\s*السعر|بكم|price)(?=\s|$|[؟?،]).*[؟?]/i;

const PRICE_WORDS = [
  "سعر",
  "اسعار",
  "الاسعار",
  "price",
  "prices",
  "cost",
  "costs",
  "how much",
];

const AVAILABILITY_WORDS = [
  "متاح",
  "متاحه",
  "متوفر",
  "متوفره",
  "عندكم",
  "عندك",
  "بتوفروا",
  "بتوفر",
  "available",
  "availability",
  "do you have",
  "have any",
];

const CATALOGUE_WORDS = [
  "كتالوج",
  "بروشور",
  "قائمه",
  "قايمه",
  "كتالوج الوحدات",
  "catalogue",
  "catalog",
  "brochure",
  "listing sheet",
];

const LOCATION_WORDS = ["فين", "where", "location", "موجود فين"];

function containsAny(normalized, phrases) {
  return phrases.some((phrase) => normalized.includes(phrase));
}

/**
 * Whether a message is asking about the catalogue rather than answering a
 * qualification question. A bare property noun ("شقة") is a qualification
 * answer, not a catalogue question.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function hasKnowledgeIntent(text) {
  const normalized = String(text ?? "").toLowerCase().trim();
  if (!normalized) return false;
  // Normalize Arabic letter variants for keyword checks.
  const arabic = normalized
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ");
  const isQuestion = /[?؟]/.test(normalized);
  const hasProperty = containsAny(arabic, PROPERTY_NOUNS);

  // "ايه المتوفر عندكم" (live defect D7) asks about stock with no property
  // noun — an availability lead-in ("ايه/إيه…", or a question mark) plus an
  // availability word is a catalogue question even without the noun.
  const availabilityLeadIn =
    /^(?:ايه|إيه|اي|إي|مين|ما\s*هو|ماهو|هل)(?=\s|$)/.test(arabic) || isQuestion;

  if (containsAny(arabic, CATALOGUE_WORDS)) return true;
  if (PRICE_QUESTION_PATTERN.test(normalized)) return true;
  if (containsAny(arabic, PRICE_WORDS)) return true;
  if (containsAny(arabic, AVAILABILITY_WORDS) && (hasProperty || availabilityLeadIn)) return true;
  if (containsAny(arabic, LOCATION_WORDS) && hasProperty) return true;
  if (isQuestion && hasProperty) return true;
  return false;
}

/**
 * Run the knowledge tool for one tenant.
 *
 * @param {{tenantId?: string, query?: string, limit?: number}} input
 * @returns {Promise<{query: string, matched: boolean, results: object[], files: object[]}>}
 */
export async function executeKnowledgeTool({ tenantId, query, limit = 5 } = {}) {
  const result = await searchKnowledge({ tenantId, query, limit });
  return {
    query: String(query ?? ""),
    matched: result.matched,
    results: result.results,
    files: result.files,
  };
}

function formatPrice(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const numeric = raw.replace(/[,\s]/g, "");
  if (/^\d+(\.\d+)?$/.test(numeric)) {
    return `${Number(numeric).toLocaleString("en-US")} جنيه`;
  }
  return raw;
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function rowDetails(data = {}) {
  const parts = [];
  const price = formatPrice(data.price);
  if (price) parts.push(price);
  if (data.location) parts.push(data.location);
  if (data.area) parts.push(`المساحة ${data.area} م²`);
  if (data.bedrooms) parts.push(`${data.bedrooms} غرف`);
  if (data.bathrooms) parts.push(`${data.bathrooms} حمام`);
  if (data.type) parts.push(data.type);
  if (data.status) parts.push(data.status);
  return parts;
}

/**
 * Render a grounded Arabic answer from search results. Returns the exact
 * fallback when there is nothing to cite.
 * Handles both Excel rows (type: "row") and PDF chunks (type: "chunk").
 *
 * @param {{query?: string, results?: object[], files?: object[]}} input
 * @returns {string}
 */
export function formatKnowledgeAnswer({ results = [], files = [] } = {}) {
  const allResults = Array.isArray(results) ? results : [];

  // Filter valid Excel rows
  const rowMatches = allResults.filter(
    (row) => row && row.type === "row" && row.data && row.data.name,
  );

  // Filter valid PDF chunks
  const chunkMatches = allResults.filter(
    (row) => row && row.type === "chunk" && row.content,
  );

  if (rowMatches.length === 0 && chunkMatches.length === 0) return FALLBACK_ANSWER;

  const lines = [];
  const totalMatches = rowMatches.length + chunkMatches.length;
  lines.push(`لقيت لك ${totalMatches} نتيجة مناسبة:`);

  // Excel rows
  rowMatches.forEach((row, index) => {
    const details = rowDetails(row.data);
    lines.push("");
    lines.push(`${index + 1}) ${row.data.name}${details.length ? ` — ${details[0]}` : ""}`);
    if (details.length > 1) {
      lines.push(`   ${details.slice(1).join(" • ")}`);
    }
    if (row.data.description) {
      lines.push(`   ${row.data.description}`);
    }
    if (row.data.url) {
      lines.push(`   ${row.data.url}`);
    }
  });

  // PDF chunks
  chunkMatches.forEach((chunk, index) => {
    const displayIndex = rowMatches.length + index + 1;
    const preview = chunk.content.length > 160 ? chunk.content.slice(0, 160) + "…" : chunk.content;
    lines.push("");
    lines.push(`${displayIndex}) [PDF] ${preview}`);
    if (chunk.pageNumber) {
      lines.push(`   الصفحة ~${chunk.pageNumber} من ${chunk.fileName}`);
    } else {
      lines.push(`   من ${chunk.fileName}`);
    }
  });

  // Sources
  const sources = [];
  const seen = new Set();
  const pushSource = (file) => {
    if (!file || !file.name) return;
    const key = file.id || file.name;
    if (seen.has(key)) return;
    seen.add(key);
    sources.push(file);
  };
  (Array.isArray(files) ? files : []).forEach(pushSource);
  rowMatches.forEach((row) => pushSource(row.file));
  chunkMatches.forEach((chunk) => pushSource(chunk.file));

  if (sources.length > 0) {
    lines.push("");
    lines.push(
      `المصدر: ${sources.map((file) => file.name).join("، ")} — آخر تحديث: ${sources
        .map((file) => formatDate(file.updatedAt))
        .filter(Boolean)
        .join("، ")}`,
    );
  }

  return lines.join("\n");
}

/**
 * Cheap pre-check used by the conversation handlers: only answer when the tenant
 * has files and the message asks a catalogue question.
 *
 * @param {{tenantId?: string, text?: string}} input
 * @returns {Promise<string|null>}
 */
export async function maybeAnswerKnowledge({ tenantId, text } = {}) {
  if (!hasKnowledgeIntent(text)) return null;
  const count = await countKnowledgeFilesForTenant(tenantId);
  if (!count) return null;
  const result = await executeKnowledgeTool({ tenantId, query: text });
  return formatKnowledgeAnswer({ query: text, results: result.results, files: result.files });
}
