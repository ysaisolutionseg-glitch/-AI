# Lead Handoff

Handoff delivers a qualified lead to the sales team as soon as it is captured (or when
the lead reaches the configured status). Two delivery methods are supported:

- **Email** — sent through SMTP with `nodemailer`.
- **Webhook** — signed HTTPS `POST` to the tenant's endpoint.

Both are configured per tenant and are disabled by default.

## Settings API

`GET /api/tenants/:id/handoff` returns:

```json
{
  "tenantId": "demo",
  "handoff": {
    "enabled": false,
    "method": "email",
    "email": "",
    "webhookUrl": "",
    "onStatus": "Hot"
  }
}
```

`PATCH /api/tenants/:id/handoff` accepts any of `enabled`, `method`
(`email` | `webhook` | `whatsapp`), `email`, `webhookUrl`, `onStatus`.
At least one field is required.

Errors:

- `400 INVALID_HANDOFF_METHOD` — unsupported method.
- `400 INVALID_HANDOFF_EMAIL` — malformed email address.
- `400 INVALID_WEBHOOK_URL` — URL failed the SSRF/safety check.
- `400 VALIDATION_FAILED` — empty body or invalid `onStatus`.
- `404 TENANT_NOT_FOUND`.

## Trigger points

Handoff runs after a lead is saved and after a lifecycle status change:

- New lead capture (`POST /api/lead`, `POST /api/widget/lead`).
- `PATCH /api/leads/:id/status` when the lead reaches `onStatus`.

Delivery is idempotent: a lead is handed off at most once per method, tracked by
`handoff_status`, `handoff_sent_at` and `handoff_error` on the lead row.

## Email delivery

Configure SMTP with environment variables:

```bash
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=no-reply@example.com
SMTP_PASS=secret
SMTP_FROM="YS AI Solutions <no-reply@example.com>"
```

When SMTP is not configured, delivery is recorded as `skipped` (not `failed`) so lead
capture never breaks in development or preview. Port `465` uses implicit TLS.

## Webhook delivery

- Only public `https://` URLs are accepted.
- Loopback, private ranges (`10.*`, `127.*`, `192.168.*`, `172.16–31.*`, `169.254.*`),
  and non-HTTPS schemes are rejected before any request is made.
- Requests carry an HMAC-SHA256 signature in `X-YS-Signature` computed with the tenant
  webhook secret, plus `X-YS-Timestamp`.
- Retries: 3 attempts with exponential backoff and a 5s timeout.
- Failures are stored in `handoff_error` and logged.

### Webhook payload

```json
{
  "event": "lead.handoff",
  "tenantId": "demo",
  "lead": { "id": "...", "name": "...", "phone": "...", "status": "won", "classification": "Hot" }
}
```

## Security notes

- The webhook URL is validated twice: on settings save and again before delivery, so a
  DNS rebinding attempt cannot reach an internal address.
- Email addresses are validated on save; delivery failures never throw to the caller.
