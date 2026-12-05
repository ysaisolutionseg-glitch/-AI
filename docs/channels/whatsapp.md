# WhatsApp Channel (Cloud API)

WhatsApp runs on the same qualification engine as web and Telegram. A completed
conversation creates a lead with `source = "whatsapp"`.

## 1. Meta setup

1. Create a Meta app with the **WhatsApp** product.
2. Note the **Phone Number ID**, the **WhatsApp Business Account ID**, a
   permanent **Access Token**, and an **App Secret**.
3. Pick a **Verify Token** — any long random string you choose.

## 2. Configure the tenant

Admin dashboard (`/admin.html` → **قنوات التواصل**) or:

```bash
curl -X POST https://your-app.example/api/tenants/demo/channels \
  -H 'Content-Type: application/json' \
  --cookie 'ys_ai_admin=…' \
  -d '{
    "channel": "whatsapp",
    "enabled": true,
    "config": {
      "phoneNumberId": "1234567890",
      "businessAccountId": "0987654321",
      "accessToken": "EAAG…",
      "verifyToken": "my-verify-token",
      "appSecret": "meta-app-secret",
      "approvedTemplates": ["lead_followup"]
    }
  }'
```

Secrets are masked in responses; writing the mask back preserves the value.

## 3. Webhook

- Callback URL: `https://your-app.example/api/whatsapp/webhook`
  (or `/api/whatsapp/webhook/<tenantId>`).
- Verify Token: the same value stored in `config.verifyToken`.

`GET` answers Meta's challenge:

```
GET /api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…
→ 200 <challenge>
```

A wrong token or an unconfigured channel returns `403`.

`POST` verifies `X-Hub-Signature-256` when `appSecret` is set, then processes the
inbound messages.

## 4. Environment fallback

```bash
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_BUSINESS_ACCOUNT_ID=
WHATSAPP_VERIFY_TOKEN=
WHATSAPP_APP_SECRET=
```

Per-tenant config wins. An explicitly empty value in config disables the env
fallback for that tenant.

## 5. 24-hour customer service window

WhatsApp allows free-form messages only within 24 hours of the user's last
inbound message.

- Inbound timestamps are tracked on the channel session (`lastInboundAt`).
- The handler sends free text only while the window is open.
- Outside the window an approved template is required. A template name must be
  listed in `config.approvedTemplates`; otherwise the send is skipped with an
  explicit error instead of failing silently.

## 6. Opt-out / opt-in

Opt-out keywords: `stop`, `unsubscribe`, `cancel`, `إلغاء`, `الغاء`, `توقف`,
`ايقاف`.

Opt-in keywords: `start`, `subscribe`, `اشترك`, `ابدأ`, `ابدا`.

- After an opt-out the session is marked `optedOut` and no outbound reply is
  sent, even if the user keeps writing.
- An explicit opt-in clears the flag and resumes the flow.
- Opt-out keywords are ignored on non-WhatsApp channels.

## 7. Test send

```bash
curl -X POST https://your-app.example/api/channels/whatsapp/test \
  -H 'Content-Type: application/json' \
  --cookie 'ys_ai_admin=…' \
  -d '{ "tenantId": "demo", "externalUserId": "2010…", "message": "اختبار" }'
```

If the 24-hour window is closed, use an approved template; free text will be
skipped.
