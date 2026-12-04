# Industry Conversation Templates

YS AI Solutions ships six declarative conversation templates. Every tenant picks one template, and
the same conversation engine, lead capture pipeline, widget and admin dashboard work for that
industry without code changes.

## Template registry

Location: `lib/templates/index.js`.

```js
{
  id: "realestate",
  industry: "real-estate",
  name: "Real Estate",
  greeting: "أهلاً بيك! 👋 ...",
  greetings: ["...", "..."],           // optional rotation
  steps: [
    { key: "name", question: "..." },
    {
      key: "propertyType",
      question: "تمام يا {name}! ...",
      options: ["شقة", "فيلا", "مكتب"]  // choice steps
    },
    { key: "phone", question: "..." }
  ],
  quickReplies: ["شقة", "فيلا", "مكتب"],
  summaryFormat: "ده ملخص طلبك يا {name}: {propertyType} في {location}، ... صح؟",
  closeReply: "...",                   // after confirmation
  doneReply: "...",                    // any later message
  requiredLeadFields: ["name", "propertyType", "phone"],
  propertyTypes: ["..."],              // real-estate choice values
  purposes: ["..."],                   // real-estate purpose values
  locations: ["..."]                   // location suggestions
}
```

| id | industry | collected topic | lead field |
| --- | --- | --- | --- |
| `realestate` | `real-estate` | property type, purpose, budget, location | `propertyType` |
| `clinic` | `clinic` | specialty, concern, preferred time, branch | `specialty` |
| `restaurant` | `restaurant` | cuisine, occasion, preferred time, branch | `cuisine` |
| `beauty` | `beauty` | service, goal, preferred time, branch | `service` |
| `education` | `education` | subject, level, preferred time, branch/online | `subject` |
| `gym` | `gym` | goal, level, preferred time, branch | `goal` |

Every template also collects `name` and `phone`. Phone validation and budget parsing are shared.

## How the engine resolves a template

1. `api/chat.js` resolves the tenant (`clientId` → `getTenantConfig`) and reads `templateId`.
2. `getTemplate(templateId)` returns the registry entry; unknown or missing ids fall back to
   `realestate`.
3. `createConversationEngine(template)` runs a generic state machine over `template.steps`:
   - `name` and `phone` are required and use the shared extractors.
   - `budget` uses the Arabic budget parser (real estate).
   - `location` matches the tenant's location list, then accepts free text.
   - Steps with `options` are choice steps; other steps accept free text (2–200 chars).
   - Skipping is allowed on every optional step; `name` and `phone` cannot be skipped.
4. After the last step the engine renders `summaryFormat` with the collected data, then `closeReply`
   on confirmation and `doneReply` afterwards.

The real-estate template is the golden template: `tests/conversation-engine.test.js`,
`tests/summary-repeat.test.js` and `tests/p2-fixes.test.js` pin its exact behaviour.

## Adding a template

1. Add the object to `lib/templates/index.js` and register it in `TEMPLATES`.
2. Keep `id`, `industry`, `name`, `greeting`, `steps`, `summaryFormat`, `closeReply`,
   `doneReply`, `requiredLeadFields`.
3. Add the topic field to `LEAD_TOPIC_KEYS` in `lib/lead-fields.js` when the template introduces a
   new primary answer (for example `ticketType`).
4. Run `npx vitest run`. `tests/templates.test.js` and `tests/industry-templates.test.js` verify the
   registry shape and run a full conversation for each industry.

## APIs

- `GET /api/templates` — public catalogue of every template.
- `GET /api/tenants` — admin: tenants with `templateId`, `industry`, `attributes`, `allowedOrigins`.
- `PATCH /api/tenants/:id` — admin: `{ templateId }` switches the template and mirrors `industry`;
  `{ attributes }` stores tenant-specific attributes.
- `GET /api/tenants/:id/origins` — admin: allowed widget origins.
- `PUT /api/tenants/:id/origins` — admin: `{ origins: ["https://example.com"] }`.
- `GET /api/widget/:clientId` — now also returns `templateId`, `industry`, `requiredLeadFields`,
  `quickReplies`.

## Lead capture

Lead handlers accept any template topic field (`propertyType`, `specialty`, `cuisine`, `service`,
`subject`, `goal`). The resolved topic is stored in `property_type` for backwards compatibility and
the full answer set is stored in the lead's `attributes` JSONB column. The admin API returns it as
`Attributes`.

## Admin dashboard

`/admin.html` includes an **إعدادات البوت** panel:

- select a tenant,
- pick its template,
- manage allowed widget origins (one per line).

Saving calls `PATCH /api/tenants/:id` and `PUT /api/tenants/:id/origins`.
