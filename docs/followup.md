# Follow-up Automation

Follow-ups are scheduled automatically after a lead is captured. Jobs are stored in the
`followup_jobs` table (PostgreSQL) or the in-memory store, and a cron processor sends
due jobs.

## Settings API

`GET /api/tenants/:id/followup` returns:

```json
{
  "tenantId": "demo",
  "followup": {
    "enabled": false,
    "sequence": [],
    "quietHours": { "start": "22:00", "end": "08:00", "timezone": "Africa/Cairo" },
    "maxTouches": 5
  }
}
```

`PATCH /api/tenants/:id/followup` accepts:

- `enabled` — boolean.
- `sequence` — array of `{ delayHours, channel, messageAr }`. Up to 5 touches.
- `quietHours` — `{ start, end, timezone }` in `HH:MM`; timezone is an IANA name.
- `maxTouches` — integer `0..5`.

Errors: `400 INVALID_FOLLOWUP_SEQUENCE`, `400 INVALID_QUIET_HOURS`,
`400 INVALID_MAX_TOUCHES`, `400 VALIDATION_FAILED`, `404 TENANT_NOT_FOUND`.

## Scheduling rules

- Jobs are created for every touch when a lead is saved, starting from lead creation.
- Scheduling is idempotent: an existing `(lead_id, touch_index)` job is never duplicated.
- `nextAllowedTime` shifts a scheduled send out of quiet hours to the next allowed slot
  in the configured timezone.
- Touches beyond `maxTouches` are not scheduled.

## Stop conditions

A pending job is cancelled (`status = cancelled`) when:

- The lead replies after the job was created (any `user` conversation message).
- The lead reaches `won`, `lost`, or `deleted`.
- The tenant disables follow-ups.

Disabled tenants are not scheduled at all.

## Processor / cron

`GET` or `POST /api/cron/followups` processes due jobs. Protect it with `CRON_SECRET`:

```bash
CRON_SECRET=replace-with-random-secret
```

Authentication accepts either:

```http
Authorization: Bearer <CRON_SECRET>
```

or:

```http
x-cron-secret: <CRON_SECRET>
```

If `CRON_SECRET` is not configured the endpoint returns `503 CRON_NOT_CONFIGURED`.
Optional `?limit=50` caps the batch (max 200).

Response:

```json
{ "ok": true, "processed": 3, "sent": 2, "skipped": 1, "failed": 0, "rescheduled": 0 }
```

- `sent` — email delivered.
- `skipped` — no recipient, channel not configured (SMS/WhatsApp), replied, or closed.
- `rescheduled` — moved out of quiet hours back to `pending`.
- `failed` — delivery error; recorded in `last_error`.

## Channels

Email is implemented. `sms` jobs are created but marked `skipped` with an explicit
`last_error` until that provider is configured. A `whatsapp` job with a configured
follow-up template is delivered as an approved template message; if that delivery is
skipped (WhatsApp channel unconfigured, template unapproved, or the lead has no phone)
it falls back to the collected lead email, and without an email it is skipped with an
explicit `last_error`.

## Recipient resolution

The recipient is read from `lead.Email` / `lead.email`, falling back to
`lead.Attributes.email`. Leads without an email are skipped with
`Lead email is not configured` — they are never sent to a guessed address.

## Scheduling in production

Add a Vercel cron (or any external scheduler) that calls the endpoint with the secret:

```json
{
  "crons": [{ "path": "/api/cron/followups", "schedule": "0 * * * *" }]
}
```

Hobby projects are limited to daily crons; on Pro you can run hourly. The processor is
safe to call more often than jobs are due — it only claims pending jobs whose
`scheduled_at` has passed.
