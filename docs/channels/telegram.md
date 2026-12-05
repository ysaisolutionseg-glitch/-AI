# Telegram Channel

Telegram is a first-class channel: the same industry qualification flow runs
inside the bot, and a completed conversation creates a normal lead with
`source = "telegram"`.

## 1. Create the bot

1. Open [@BotFather](https://t.me/BotFather) in Telegram.
2. Send `/newbot`, pick a name and a username.
3. Copy the HTTP API token — it is the tenant `botToken`.

## 2. Configure the tenant

From the admin dashboard (`/admin.html` → **قنوات التواصل**) or the API:

```bash
curl -X POST https://your-app.example/api/tenants/demo/channels \
  -H 'Content-Type: application/json' \
  --cookie 'ys_ai_admin=…' \
  -d '{
    "channel": "telegram",
    "enabled": true,
    "config": {
      "botToken": "123456:ABC-DEF…",
      "webhookSecret": "a-long-random-secret"
    }
  }'
```

Response secrets are masked as `********`; sending the mask back keeps the
stored value.

## 3. Register the webhook

Point Telegram at one of these URLs:

- `https://your-app.example/api/telegram/webhook` — uses the default tenant `demo`.
- `https://your-app.example/api/telegram/webhook/<tenantId>` — explicit tenant.

Register it with the Bot API (the `secret_token` is sent back by Telegram in the
`x-telegram-bot-api-secret-token` header, which this app verifies):

```bash
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H 'Content-Type: application/json' \
  -d '{
    "url": "https://your-app.example/api/telegram/webhook",
    "secret_token": "a-long-random-secret"
  }'
```

Helpers `setWebhook`, `getWebhookInfo` and `deleteWebhook` live in
`lib/channels/telegram-setup.js` if you prefer to call them from code.

## 4. Environment fallback

Instead of per-tenant config you can set server-wide defaults:

```bash
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=
```

A tenant config value wins. An explicitly empty `botToken` or `webhookSecret`
in the tenant config disables the env fallback for that tenant.

## 5. Behaviour

- One conversation session per `(tenant, "telegram", chat id)`.
- Replies are sent through the Bot API; quick replies are rendered as a
  keyboard of answer options.
- `/start` and any first message begin the qualification flow.
- Invalid phone numbers are re-asked; no lead is created until the flow
  completes with a valid phone.
- If the channel is disabled the webhook returns
  `200 { ok: true, skipped: "channel_disabled" }` and processes nothing.
- A wrong secret returns `401`.

## 6. Test send

```bash
curl -X POST https://your-app.example/api/channels/telegram/test \
  -H 'Content-Type: application/json' \
  --cookie 'ys_ai_admin=…' \
  -d '{ "tenantId": "demo", "externalUserId": "<chat id>", "message": "اختبار" }'
```

The user must have started a chat with the bot first.
