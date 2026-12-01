# API Documentation — YS AI Solutions

Base URL: `https://ys-ai.vercel.app` (local: `http://localhost:3000`).

## Health

### GET /health

Returns service health.

```json
{ "status": "ok", "uptime": 123, "timestamp": "2026-11-30T00:00:00.000Z", "version": "0.0.0", "sheets": "connected", "tenants": 1 }
```

### GET /ping

Returns `pong` for uptime monitors.

## Chat

### POST /api/chat

Body: `{ "message": "...", "quickReply": "...", "state": {...}, "clientId": "..." }`

Response: `{ reply, quickReplies, state, extracted, isComplete }`.

Errors: `400 SANITIZATION_FAILED`, `429 RATE_LIMITED`, injection → friendly Arabic reply.

## Leads

### POST /api/lead

Body: `{ name, propertyType, purpose, budget, location, phone, ... }`

Response: `201 { lead, score, classification, saved }`. Errors: `400 VALIDATION_FAILED`.

### POST /api/widget/lead

Same as `/api/lead` + client tracking. Body includes `clientId`.

## Widget

### GET /api/widget/:clientId

Returns tenant config: `{ clientId, tenantId, name, primaryColor, accentColor, greeting, logo, phone, email, status, subscription }`. Only active tenants are returned. Errors: `404 TENANT_NOT_FOUND`.

## Leads Admin (protected)

### GET /api/leads

Query: `classification`, `status`, `from`, `to`, `search`. Response: `{ leads, count, filteredCount, analytics: { bySource, byDay, funnel, topLocations } }`.

### GET /api/leads/:row

### PATCH /api/leads/:row

Body: `{ status?, notes? }`. Response: `{ success, lead }`.

### DELETE /api/leads/:row

Soft delete: sets `Status = "Deleted"`. Response: `{ success, lead }`.

## Analytics

### GET /api/analytics (admin)

Aggregates: bySource, byDay (7 days), funnel, topLocations.

## Admin

### POST /api/admin/login

Body: `{ password }`. Response: `200 { ok }` + session cookie.

### POST /api/admin/logout

### POST /api/admin/backup

Creates ZIP backup of local data JSON files.

### POST /api/admin/restore

Body: `{ filePath }`.

## Error format

All errors: `{ "error": { "code": "...", "message": "..." } }`.
