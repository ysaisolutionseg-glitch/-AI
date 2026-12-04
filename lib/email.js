// Transactional email delivery via nodemailer. SMTP is optional: when it is
// not configured the caller gets a structured `skipped` result instead of a
// crash, so lead capture keeps working in development and previews.

import nodemailer from "nodemailer";

let cachedTransport = null;

function smtpConfig() {
  const host = String(process.env.SMTP_HOST || "").trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const user = String(process.env.SMTP_USER || "").trim();
  const pass = String(process.env.SMTP_PASS || "");
  return { host, port, user, pass };
}

export function isEmailConfigured() {
  const { host, port, user, pass } = smtpConfig();
  return Boolean(host && port && user && pass);
}

export function createTransport() {
  if (cachedTransport) return cachedTransport;
  if (!isEmailConfigured()) return null;
  const { host, port, user, pass } = smtpConfig();
  cachedTransport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });
  return cachedTransport;
}

export function resetEmailTransport() {
  cachedTransport = null;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
  });
}

function firstValue(lead, ...keys) {
  for (const key of keys) {
    const value = lead?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return "";
}

function attributeRows(attributes) {
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) return "";
  return Object.entries(attributes)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => {
      const rendered = typeof value === "object" ? JSON.stringify(value) : String(value);
      return `<tr><td style="padding:6px 12px;color:#64748b;">${escapeHtml(key)}</td><td style="padding:6px 12px;color:#0f172a;font-weight:600;">${escapeHtml(rendered)}</td></tr>`;
    })
    .join("");
}

/**
 * Send an HTML + text email. Returns a structured result and never throws.
 *
 * @param {object} params
 * @param {string} params.to
 * @param {string} params.subject
 * @param {string} params.html
 * @param {string} params.text
 * @param {object} [params.transport] optional nodemailer-compatible transport
 * @returns {Promise<{success: boolean, skipped?: boolean, messageId?: string, error?: string}>}
 */
export async function sendEmail({ to, subject, html, text, transport } = {}) {
  const recipient = String(to || "").trim();
  if (!recipient) {
    return { success: false, skipped: true, error: "Email recipient is not configured" };
  }
  const mailer = transport || createTransport();
  if (!mailer) {
    return { success: false, skipped: true, error: "SMTP is not configured" };
  }
  try {
    const info = await mailer.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER || "no-reply@ys-ai-solutions.local",
      to: recipient,
      subject: String(subject || ""),
      html: String(html || ""),
      text: String(text || ""),
    });
    return { success: true, messageId: info?.messageId || null };
  } catch (err) {
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Build the handoff email for a Hot lead.
 *
 * @param {object} params
 * @param {object} params.lead
 * @param {object} params.tenant
 * @returns {{subject: string, html: string, text: string}}
 */
export function buildHandoffEmail({ lead, tenant } = {}) {
  const name = String(firstValue(lead, "Name", "name") || "عميل جديد");
  const phone = String(firstValue(lead, "Phone", "phone") || "");
  const topic = String(firstValue(lead, "PropertyType", "propertyType", "topicValue") || "");
  const purpose = String(firstValue(lead, "Purpose", "purpose") || "");
  const budget = String(firstValue(lead, "Budget", "budget") || "");
  const location = String(firstValue(lead, "Location", "location") || "");
  const summary = String(firstValue(lead, "Summary", "summary") || "");
  const classification = String(firstValue(lead, "Classification", "classification") || "");
  const attributes = firstValue(lead, "Attributes", "attributes") || {};
  const tenantName = String(tenant?.name || "YS AI Solutions");
  const telPhone = phone.replace(/[^\d+]/g, "");
  const subject = `🔥 Lead جديد — ${name}${classification ? ` (${classification})` : ""}`;

  const row = (label, value) =>
    value
      ? `<tr><td style="padding:6px 12px;color:#64748b;">${escapeHtml(label)}</td><td style="padding:6px 12px;color:#0f172a;font-weight:600;">${escapeHtml(value)}</td></tr>`
      : "";

  const html = `<!doctype html>
<html lang="ar" dir="rtl"><body style="margin:0;background:#f1f5f9;font-family:Tahoma,Arial,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
<tr><td style="background:#0b1120;padding:20px 24px;">
<div style="color:#14b8a6;font-size:12px;letter-spacing:1px;font-weight:700;">${escapeHtml(tenantName)}</div>
<div style="color:#f8fafc;font-size:22px;font-weight:700;margin-top:6px;">Lead جديد جاهز للمتابعة</div>
</td></tr>
<tr><td style="padding:20px 24px;">
<p style="margin:0 0 14px;color:#334155;font-size:15px;line-height:1.8;">وصل Lead جديد بدرجة <strong style="color:#0f766e;">${escapeHtml(classification || "Hot")}</strong>. اتصل بالعميل في أسرع وقت.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
${row("الاسم", name)}
${row("الموبايل", phone)}
${row("الاهتمام", topic)}
${row("الغرض", purpose)}
${row("الميزانية", budget)}
${row("المكان", location)}
${row("ملخص المحادثة", summary)}
${attributeRows(attributes)}
</table>
<div style="margin-top:20px;">
<a href="tel:${escapeHtml(telPhone)}" style="display:inline-block;background:#14b8a6;color:#06201d;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700;">📞 اتصل بالعميل</a>
</div>
</td></tr>
<tr><td style="background:#f8fafc;padding:12px 24px;color:#94a3b8;font-size:12px;">تم الإرسال تلقائياً من ${escapeHtml(tenantName)}</td></tr>
</table>
</td></tr></table></body></html>`;

  const text = [
    `${tenantName} — Lead جديد`,
    `الاسم: ${name}`,
    `الموبايل: ${phone}`,
    topic ? `الاهتمام: ${topic}` : "",
    purpose ? `الغرض: ${purpose}` : "",
    budget ? `الميزانية: ${budget}` : "",
    location ? `المكان: ${location}` : "",
    summary ? `ملخص المحادثة: ${summary}` : "",
    `اتصل: tel:${telPhone}`,
  ]
    .filter(Boolean)
    .join("\n");

  return { subject, html, text };
}

/**
 * Build a follow-up email for an existing lead.
 *
 * @param {object} params
 * @param {object} params.lead
 * @param {object} params.tenant
 * @param {string} params.message
 * @returns {{subject: string, html: string, text: string}}
 */
export function buildFollowupEmail({ lead, tenant, message } = {}) {
  const name = String(firstValue(lead, "Name", "name") || "عميلنا العزيز");
  const body = String(message || "");
  const tenantName = String(tenant?.name || "YS AI Solutions");
  const subject = `متابعة من ${tenantName}`;
  const html = `<!doctype html>
<html lang="ar" dir="rtl"><body style="margin:0;background:#f1f5f9;font-family:Tahoma,Arial,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:24px 12px;">
<tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
<tr><td style="background:#0b1120;padding:18px 24px;color:#f8fafc;font-size:18px;font-weight:700;">${escapeHtml(tenantName)}</td></tr>
<tr><td style="padding:22px 24px;color:#334155;font-size:15px;line-height:1.9;">
<p style="margin:0 0 12px;">أهلاً ${escapeHtml(name)}،</p>
<p style="margin:0 0 12px;">${escapeHtml(body)}</p>
<p style="margin:0;color:#64748b;">لو محتاج أي مساعدة، رد على الرسالة دي وهنكلمك.</p>
</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text: `${name}،\n${body}\n\n${tenantName}` };
}
