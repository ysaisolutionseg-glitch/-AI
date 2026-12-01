# YS AI Solutions — Lead Qualification System

AI-powered real estate lead qualification system for the Egyptian market. Turns website
chats into scored, qualified sales leads for real estate agencies.

## 1. Project Overview

YS AI Solutions builds an AI chat assistant (Egyptian Arabic, Egyptian dialect) that
qualifies real estate leads end-to-end: name → property type → purpose → budget → location →
phone → summary. The backend validates, scores (0–100 → Hot/Warm/Cold/Unqualified) and persists
leads, and an admin dashboard manages the pipeline.

## 2. Features

- AI conversation engine with full qualification state machine (mock provider in dev, OpenAI-compatible in production).
- Lead validation: Egyptian phone normalization (`^(\+?20|0020|0)?1[0-9]{9}$`), Arabic budget parsing.
- Lead scoring: Hot / Warm / Cold / Unqualified.
- Google Sheets persistence (Leads + Conversations sheets) via REST API v4.
- Admin auth (HMAC session cookie) + rate limiting.
- Admin dashboard: stats, filters, sorting, pagination, lead detail, status updates, CSV export.
- Embeddable chat widget (Shadow DOM, customizable colors/greeting, auto-open, mobile full-screen).
- Multi-tenant foundation (default tenant + config per client).
- Lead webhook notifications (retry, backoff, HMAC signature, error log).
- Landing page template (RTL Arabic, hero, property highlights, embedded widget, contact form fallback).
- Analytics helpers (source breakdown, daily counts, funnel, top locations).
- Monitoring (health, ping, error log, slow request log, daily summary).
- Backup (ZIP of local data JSON, restore, sheets CSV backup).
- Security hardening (helmet, CSP, CORS allowlist, sanitization, prompt injection guard, rate limits).

## 3. Tech Stack

- Node.js 20+ (ESM)
- Express 5
- helmet, cors, cookie-parser, express-rate-limit, dotenv
- Vitest (testing)
- Google Sheets REST API v4 (via fetch)

## 4. Architecture

```
Client Widget / Landing
        │  POST /api/chat, POST /api/widget/lead
        ▼
API (api/chat.js, api/lead.js, api/widget.js)
        │  AI adapter → engine → validate → score
        ▼
lib (ai, conversation, phones, budget, scoring, sanitize, prompt-guard, security, tenant, webhook, monitoring, backup, analytics)
        │  save → Google Sheets
        ▼
Sheets / Local JSON
        ▼
Admin Dashboard (public/admin.html) ← GET /api/leads, PATCH /api/leads/:row, POST /api/admin/*
```

## 5. Quick Start

```bash
cp .env.example .env
npm install
npm run dev
```

Server: `http://localhost:3000` — health: `GET /health` — ping: `GET /ping`.

## 6. Environment Variables

| Variable | Description |
|---|---|
| `PORT` | Server port (default 3000) |
| `NODE_ENV` | development / production / test |
| `APP_URL` | Public app URL |
| `ADMIN_PASSWORD` | Admin login password (required in production) |
| `ADMIN_SESSION_SECRET` | HMAC session secret (required in production) |
| `DATABASE_URL` | Neon PostgreSQL pooled connection string |
| `LLM_PROVIDER` / `AI_PROVIDER` | `mock` or `openai` |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | OpenAI-compatible config |
| `CHAT_RATE_LIMIT_MAX` / `CHAT_RATE_LIMIT_WINDOW_MS` | Chat rate limit (default 30 / 1h) |
| `LEAD_RATE_LIMIT_MAX` / `LEAD_RATE_LIMIT_WINDOW_MS` | Lead rate limit (default 5 / 1h) |
| `LEADS_RATE_LIMIT_MAX` / `LEADS_RATE_LIMIT_WINDOW_MS` | Admin leads rate limit (default 60 / min) |
| `ADMIN_LOGIN_RATE_LIMIT_MAX` / `ADMIN_LOGIN_RATE_LIMIT_WINDOW_MS` | Admin login rate limit (default 5 / min) |
| `ALLOWED_ORIGINS` | Extra CORS origins (comma-separated) |

## 7. Deployment to Vercel

`vercel.json` configures: `@vercel/node` for `src/server.js`, `@vercel/static` for `public/**`, routes for `/api`, `/admin`, static; env `NODE_ENV=production`; function memory 1024 / maxDuration 10.

Post-deployment checklist: health 200, widget loads on external site, admin dashboard accessible, database connected, rate limiting active, HTTPS enforced.

## 8. Database Setup (Neon PostgreSQL)

Set `DATABASE_URL` to your Neon pooled connection string. On startup the app runs the schema migration automatically (`CREATE TABLE IF NOT EXISTS` + indexes + the default `demo` tenant) and logs `Database migration completed successfully`. Without `DATABASE_URL` it falls back to an in-memory store for development.

## 9. Embedding the Widget

```html
<script src="https://ys-ai.vercel.app/widget/embed.js" data-bot-id="CLIENT_ID"></script>
```

Options: `data-primary-color`, `data-accent-color`, `data-greeting`, `data-position` (bottom-right | bottom-left), `data-auto-open`.

## 10. Multi-Tenant Setup

Tenants are stored in PostgreSQL; the default tenant is `demo` (`ys-demo`). Config per tenant: primaryColor, accentColor, greeting, logo, phone, email, webhookUrl, webhookSecret. Only active tenants are served publicly.

## 11. Webhook Integration

`POST /api/widget/lead` fires webhook `{ event: 'lead.created', lead, tenant }` to tenant webhook URL with HMAC-SHA256 signature, 3 retries with exponential backoff, a 5s timeout; only public `https://` targets are allowed (loopback and private ranges are blocked). Failures are logged to `data/webhook-errors.json`.

## 12. Security

- helmet: CSP (self + Google Fonts + Botpress), COEP off, HSTS in production, nosniff, noSniff, dnsPrefetchControl.
- CORS: localhost, the configured `APP_URL`, and explicit `ALLOWED_ORIGINS`.
- Sanitization: HTML strip, field limits (name 50, location 100, propertyType 50, purpose 50, status 50, message 1000), phone sanitize, 400 SANITIZATION_FAILED.
- Prompt injection guard: blocks ignore/system/act-as/base64/URL-encoded patterns; friendly Arabic reply + log.
- Rate limits: chat 30/hr, lead 5/hr, leads 60/min, admin login 5/min; 429 Arabic message.

## 13. Troubleshooting

- AI provider not configured → mock used.
- Sheets not configured → fallback.
- Admin lockout → reset ADMIN_PASSWORD.

## 14. Contributing, 15. License, 16. Contact

See repo metadata. YS Software.

---

Now docs/client-guide.md (Arabic) and docs/api.md (OpenAPI-style). Let me write them.</think>Now writing the three documentation files:<tool_call>write<arg_key>content</arg_key><arg_value># دليل عميل YS AI Solutions — البوت الذكي ولوحة التحكم

مرحباً بك في YS AI Solutions. هذا الدليل مخصص لعملاء الوكالات والمستثمرين المصريين.

## كيف تركب البوت على موقعك

1. أضف الكود التالي في موقعك (مثال: `https://ys-ai.vercel.app/widget/embed.js`):
   ```html
   <script src="https://ys-ai.vercel.app/widget/embed.js" data-bot-id="CLIENT_ID"></script>
   ```
2. عرّض الألوان: `data-primary-color` و `data-accent-color`.
3. عرّض رسالة الترحيب: `data-greeting`.
4. موضع الزر: `data-position` (`bottom-right` أو `bottom-left`).
5. فعّل `data-auto-open="true"` ليفتح البوت تلقائياً بعد 5 ثوانٍ.

## كيف تقرأ Dashboard

- تدخل عبر `https://ys-ai.vercel.app/admin-login.html` بكلمة المرور.
- بطاقات الإحصاء: إجمالي Leads اليوم، Leads الأسبوع، Hot Leads، معدل التحويل.
- الفلاتر: حسب التصنيف، الحالة، التاريخ، البحث.
- البحث بالاسم / الموبايل / المكان.
- عرض تفاصيل Lead كاملة + Notes + تغيير الحالة.
- Export CSV للـ Excel.

## كيف تضيف Webhook

- من لوحة التحكم أو من ملف التنفيذ، حدد `webhookUrl` في إعدادات العميل.
- عند حفظ Lead يُرسل payload: `{ event: 'lead.created', lead, tenant }` مع توقيع HMAC-SHA256.
- عدد المحاولات: 3 مع backoff موجي (1s, 2s, 4s) و timeout 10s.

## كيف تصدر البيانات

- Export CSV من لوحة التحكم.
- Backup تلقائي/يدوي للـ data files + backup دوري للـ Google Sheets.

## الأسئلة الشائعة

- هل البوت يفهم اللهجة المصرية؟ نعم.
- هل يطلب رقم الموبايل إجبارياً؟ نعم — بدون رقم لا يُحفظ Lead.
- كيف أغير رسالة البوت؟ عبر `data-greeting` أو إعدادات العميل.

## دعم

- Email: support@ys.ai · Phone: +20 100 000 0000
