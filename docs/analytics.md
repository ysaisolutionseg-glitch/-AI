# Analytics

Analytics endpoints aggregate lead data over a date range. All endpoints require the
admin session cookie and share the same query parameters:

- `days` — window size, `1..365` (default `30`).
- `from` — start date `YYYY-MM-DD` (overrides the `days` start).
- `to` — optional end date `YYYY-MM-DD`.
- `tenantId` — optional tenant filter.

## GET /api/analytics/overview

The dashboard payload:

```json
{
  "range": { "days": 30, "from": "2026-11-05", "to": null },
  "totals": {
    "leads": 120,
    "hot": 42,
    "warm": 38,
    "cold": 25,
    "unqualified": 15,
    "new": 60,
    "contacted": 30,
    "qualified": 15,
    "won": 9,
    "lost": 6,
    "conversionRate": 8,
    "hotRate": 35
  },
  "byStatus": { "new": 60, "contacted": 30, "qualified": 15, "won": 9, "lost": 6 },
  "byClassification": { "Hot": 42, "Warm": 38, "Cold": 25, "Unqualified": 15 },
  "bySource": { "chat": 80, "widget": 40 },
  "byDay": [{ "date": "2026-11-05", "count": 3 }],
  "funnel": [
    { "stage": "leads", "label": "Leads", "count": 120, "rate": 100 },
    { "stage": "contacted", "label": "Contacted", "count": 60, "rate": 50 },
    { "stage": "qualified", "label": "Qualified", "count": 24, "rate": 20 },
    { "stage": "won", "label": "Won", "count": 9, "rate": 8 }
  ],
  "topLocations": [{ "location": "التجمع الخامس", "count": 18 }]
}
```

- `byDay` is zero-filled across the window so charts have no gaps.
- `funnel` is cumulative: a `won` lead also counts as `contacted` and `qualified`.
- `Deleted` leads are excluded from totals.

## GET /api/analytics/leads-by-day

```json
{ "days": 30, "series": [{ "date": "2026-11-05", "count": 3 }] }
```

## GET /api/analytics/leads-by-source

```json
{ "total": 120, "sources": [{ "source": "chat", "count": 80, "percentage": 67 }] }
```

Sorted by count descending.

## GET /api/analytics/conversion-funnel

```json
{ "total": 120, "funnel": [{ "stage": "leads", "label": "Leads", "count": 120, "rate": 100 }] }
```

## GET /api/analytics/export

Returns `text/csv; charset=utf-8` with a UTF-8 BOM (Excel-safe) and
`Content-Disposition: attachment`. Supports the shared range parameters plus:

- `status`
- `classification`

The export is capped at 500 leads.

Columns: `Timestamp, Name, Phone, PropertyType, Purpose, Budget, Location, Score,
Classification, Status, Summary, ContactedAt, StatusChangedAt, HandoffStatus,
HandoffSentAt`.

## Dashboard

`/admin` includes an analytics panel: range selector (7/30/90 days), overview cards
(total leads, conversion rate, hot rate, won), a daily bar chart, the conversion funnel,
and the source table. Changing a lead status refreshes analytics automatically.

## Database view

`analytics_daily` is a read-only SQL view over non-deleted leads:

```sql
SELECT
  tenant_id,
  (created_at AT TIME ZONE 'UTC')::date AS day,
  COUNT(*)::int AS leads,
  COUNT(*) FILTER (WHERE classification = 'Hot')::int AS hot_leads,
  COUNT(*) FILTER (WHERE lower(status) = 'won')::int AS won_leads,
  COUNT(*) FILTER (WHERE lower(status) = 'lost')::int AS lost_leads
FROM leads
WHERE lower(status) <> 'deleted'
GROUP BY tenant_id, (created_at AT TIME ZONE 'UTC')::date;
```

The API computes its payload from lead rows so the same code works on PostgreSQL and the
in-memory fallback. The view is available for ad-hoc SQL and BI tools.
