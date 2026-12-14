// Automatic database migration — runs once per process on startup.
// Executes CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, and the
// default tenant seed. Skipped entirely (with a warning) when DATABASE_URL is
// not configured, in which case the in-memory fallback store is used.

import { query } from "./database.js";

export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS tenants (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    slug          TEXT NOT NULL UNIQUE,
    config        JSONB NOT NULL DEFAULT '{}'::jsonb,
    status        TEXT NOT NULL DEFAULT 'active',
    subscription  TEXT NOT NULL DEFAULT 'trial',
    template_id   TEXT NOT NULL DEFAULT 'realestate',
    industry      TEXT NOT NULL DEFAULT 'real-estate',
    attributes    JSONB NOT NULL DEFAULT '{}'::jsonb,
    allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb,
    handoff_enabled BOOLEAN NOT NULL DEFAULT false,
    handoff_method TEXT NOT NULL DEFAULT 'email',
    handoff_email TEXT,
    handoff_webhook_url TEXT,
    handoff_on_status TEXT NOT NULL DEFAULT 'Hot',
    followup_enabled BOOLEAN NOT NULL DEFAULT false,
    followup_sequence JSONB NOT NULL DEFAULT '[]'::jsonb,
    followup_quiet_hours JSONB NOT NULL DEFAULT '{"start":"22:00","end":"08:00","timezone":"Africa/Cairo"}'::jsonb,
    followup_max_touches INTEGER NOT NULL DEFAULT 5,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS template_id TEXT NOT NULL DEFAULT 'realestate'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS industry TEXT NOT NULL DEFAULT 'real-estate'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_enabled BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_method TEXT NOT NULL DEFAULT 'email'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_email TEXT`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_webhook_url TEXT`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_on_status TEXT NOT NULL DEFAULT 'Hot'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_enabled BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_sequence JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_quiet_hours JSONB NOT NULL DEFAULT '{"start":"22:00","end":"08:00","timezone":"Africa/Cairo"}'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_max_touches INTEGER NOT NULL DEFAULT 5`,
  `CREATE TABLE IF NOT EXISTS leads (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    property_type     TEXT,
    purpose           TEXT,
    budget_min        NUMERIC,
    budget_max        NUMERIC,
    budget_currency   TEXT DEFAULT 'EGP',
    location          TEXT,
    phone             TEXT NOT NULL,
    score             INTEGER DEFAULT 0,
    classification    TEXT DEFAULT 'Unqualified',
    status            TEXT DEFAULT 'new',
    source            TEXT DEFAULT 'chat',
    utm_source        TEXT,
    utm_campaign      TEXT,
    transcript        JSONB,
    summary           TEXT,
    notes             TEXT,
    attributes        JSONB NOT NULL DEFAULT '{}'::jsonb,
    contacted_at      TIMESTAMPTZ,
    status_changed_at TIMESTAMPTZ,
    handoff_status    TEXT,
    handoff_sent_at   TIMESTAMPTZ,
    handoff_error     TEXT,
    handoff_method    TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS contacted_at TIMESTAMPTZ`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_status TEXT`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_sent_at TIMESTAMPTZ`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_error TEXT`,
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_method TEXT`,
  `ALTER TABLE leads ALTER COLUMN status SET DEFAULT 'new'`,
  `CREATE TABLE IF NOT EXISTS conversations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_id     UUID REFERENCES leads(id) ON DELETE CASCADE,
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    role        TEXT NOT NULL,
    message     TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'web'`,
  `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS external_user_id TEXT`,
  `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS external_message_id TEXT`,
  `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS state JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `CREATE TABLE IF NOT EXISTS channel_configs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    channel     TEXT NOT NULL,
    config      JSONB NOT NULL DEFAULT '{}'::jsonb,
    enabled     BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, channel)
  )`,
  `CREATE TABLE IF NOT EXISTS channel_sessions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    channel         TEXT NOT NULL,
    external_user_id TEXT NOT NULL,
    lead_id         UUID REFERENCES leads(id) ON DELETE SET NULL,
    state           JSONB NOT NULL DEFAULT '{}'::jsonb,
    opted_out       BOOLEAN NOT NULL DEFAULT false,
    last_inbound_at TIMESTAMPTZ,
    last_outbound_at TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, channel, external_user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS followup_jobs (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    lead_id       UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    touch_index   INTEGER NOT NULL,
    delay_hours   NUMERIC NOT NULL DEFAULT 0,
    channel       TEXT NOT NULL DEFAULT 'email',
    message_ar    TEXT NOT NULL,
    message_en    TEXT,
    status        TEXT NOT NULL DEFAULT 'pending',
    attempts      INTEGER NOT NULL DEFAULT 0,
    scheduled_at  TIMESTAMPTZ NOT NULL,
    sent_at       TIMESTAMPTZ,
    last_error    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (lead_id, touch_index)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_leads_tenant_id ON leads (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads (created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_classification ON leads (classification)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_status ON leads (status)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_status_created ON leads (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads (phone)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_location ON leads (location)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_lead_id ON conversations (lead_id)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_tenant_id ON conversations (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_created_at ON conversations (created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_channel_user ON conversations (tenant_id, channel, external_user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_channel_configs_tenant ON channel_configs (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_channel_sessions_user ON channel_sessions (tenant_id, channel, external_user_id)`,
  `CREATE EXTENSION IF NOT EXISTS pg_trgm`,
  `CREATE TABLE IF NOT EXISTS knowledge_files (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    original_name TEXT NOT NULL,
    file_type     TEXT NOT NULL,
    mime_type     TEXT,
    size_bytes    BIGINT NOT NULL DEFAULT 0,
    row_count     INTEGER NOT NULL DEFAULT 0,
    error_count   INTEGER NOT NULL DEFAULT 0,
    columns       JSONB NOT NULL DEFAULT '[]'::jsonb,
    mapping       JSONB NOT NULL DEFAULT '{}'::jsonb,
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    errors        JSONB NOT NULL DEFAULT '[]'::jsonb,
    checksum      TEXT,
    status        TEXT NOT NULL DEFAULT 'ready',
    file_data     BYTEA,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, checksum)
  )`,
  `CREATE TABLE IF NOT EXISTS knowledge_rows (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    file_id     UUID NOT NULL REFERENCES knowledge_files(id) ON DELETE CASCADE,
    row_index   INTEGER NOT NULL,
    data        JSONB NOT NULL DEFAULT '{}'::jsonb,
    search_text TEXT NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (file_id, row_index)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_files_tenant ON knowledge_files (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_files_checksum ON knowledge_files (tenant_id, checksum)`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_rows_tenant_file ON knowledge_rows (tenant_id, file_id)`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_rows_search ON knowledge_rows USING GIN (search_text gin_trgm_ops)`,
  // pgvector extension for PDF embeddings
  `CREATE EXTENSION IF NOT EXISTS vector`,
  `CREATE TABLE IF NOT EXISTS knowledge_chunks (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    file_id             UUID NOT NULL REFERENCES knowledge_files(id) ON DELETE CASCADE,
    chunk_index         INTEGER NOT NULL,
    content             TEXT NOT NULL,
    embedding           vector(1536),
    tokens              INTEGER NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, file_id, chunk_index)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_tenant_file ON knowledge_chunks (tenant_id, file_id)`,
  // HNSW index with CONCURRENTLY-like safety via DO block
  `DO $$ BEGIN
    CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);
  EXCEPTION WHEN duplicate_table THEN
    -- Index already exists, ignore
  END $$`,
  `CREATE INDEX IF NOT EXISTS idx_followup_jobs_due ON followup_jobs (status, scheduled_at)`,
  `CREATE INDEX IF NOT EXISTS idx_followup_jobs_lead ON followup_jobs (lead_id)`,
  `CREATE INDEX IF NOT EXISTS idx_followup_jobs_tenant ON followup_jobs (tenant_id)`,
  `CREATE TABLE IF NOT EXISTS llm_usage (
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    date        DATE NOT NULL,
    tokens      BIGINT NOT NULL DEFAULT 0,
    messages    INTEGER NOT NULL DEFAULT 0,
    cost        NUMERIC(10, 4) NOT NULL DEFAULT 0,
    by_provider JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_llm_usage_tenant ON llm_usage (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_llm_usage_date ON llm_usage (date)`,
  // AI Provider Registry
  `CREATE TABLE IF NOT EXISTS ai_providers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           TEXT NOT NULL DEFAULT '',
    name                TEXT NOT NULL,
    base_url            TEXT NOT NULL,
    model               TEXT NOT NULL DEFAULT '',
    api_key_encrypted   TEXT NOT NULL,
    enabled             BOOLEAN NOT NULL DEFAULT true,
    priority            INTEGER NOT NULL DEFAULT 100,
    rate_limit_rpm      INTEGER NOT NULL DEFAULT 60,
    rate_limit_tpm      INTEGER NOT NULL DEFAULT 100000,
    monthly_budget_usd  NUMERIC(10, 2) NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_providers_tenant ON ai_providers (tenant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_providers_tenant_enabled ON ai_providers (tenant_id, enabled, priority)`,
  // Add model column for existing tables (idempotent)
  `ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT ''`,
  // Add pgvector columns to knowledge_files
  `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS chunks_count INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS embedding_model TEXT`,
  `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS embedding_dimension INTEGER`,
  `ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS vector_indexed_at TIMESTAMPTZ`,
  `CREATE OR REPLACE VIEW analytics_daily AS
   SELECT
     tenant_id,
     (created_at AT TIME ZONE 'UTC')::date AS day,
     COUNT(*)::int AS leads,
     COUNT(*) FILTER (WHERE classification = 'Hot')::int AS hot_leads,
     COUNT(*) FILTER (WHERE lower(status) = 'won')::int AS won_leads,
     COUNT(*) FILTER (WHERE lower(status) = 'lost')::int AS lost_leads
   FROM leads
   WHERE lower(status) <> 'deleted'
   GROUP BY tenant_id, (created_at AT TIME ZONE 'UTC')::date`,
  `INSERT INTO tenants (id, name, slug, config, status, subscription)
   VALUES ('demo', 'YS AI Solutions Demo', 'ys-demo',
           '{"primaryColor":"#14b8a6","accentColor":"#f59e0b","greeting":"","logo":"","phone":"","email":"","webhookUrl":"","webhookSecret":"","googleSheetId":""}'::jsonb,
           'active', 'trial')
   ON CONFLICT (id) DO NOTHING`,
  // Industry template fields: which qualification template a tenant uses and
  // which widget origins may embed the bot. Idempotent for existing databases.
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS template_id TEXT NOT NULL DEFAULT 'realestate'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS industry TEXT NOT NULL DEFAULT 'real-estate'`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE tenants ADD COLUMN IF NOT EXISTS allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb`,
  // Brand rollout: tenants still on the legacy navy/gold palette move to the
  // brand palette. Tenants that customised either colour keep their values.
  `UPDATE tenants
   SET config = jsonb_set(
         jsonb_set(config, '{primaryColor}', '"#14b8a6"'),
         '{accentColor}', '"#f59e0b"'
       ),
       updated_at = now()
   WHERE config->>'primaryColor' = '#1a2332'
     AND config->>'accentColor' = '#d4af37'`,
];

let migrationPromise = null;

/**
 * Run all database migrations. Safe to call repeatedly; the work is serialized
 * and performed at most once per process.
 *
 * @returns {Promise<{migrated: boolean, reason?: string}>}
 */
export async function run() {
  if (migrationPromise) {
    return migrationPromise;
  }
  migrationPromise = (async () => {
    const { isDatabaseConfigured } = await import("./database.js");
    if (!isDatabaseConfigured()) {
      console.warn("DATABASE_URL is not set — skipping database migration, using in-memory fallback store.");
      return { migrated: false, reason: "DATABASE_URL is not set" };
    }
    for (const statement of SCHEMA_STATEMENTS) {
      await query(statement);
    }
    console.log("Database migration completed successfully");
    return { migrated: true };
  })();

  return migrationPromise;
}
