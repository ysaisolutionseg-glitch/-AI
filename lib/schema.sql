-- YS AI Solutions — Neon PostgreSQL schema.
-- Run with: psql "$DATABASE_URL" -f lib/schema.sql
-- or:      npm run db:init

CREATE TABLE IF NOT EXISTS tenants (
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
);

-- Industry template fields: template_id / industry / attributes / allowed_origins.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS template_id TEXT NOT NULL DEFAULT 'realestate';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS industry TEXT NOT NULL DEFAULT 'real-estate';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Lead handoff settings.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_method TEXT NOT NULL DEFAULT 'email';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_email TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_webhook_url TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS handoff_on_status TEXT NOT NULL DEFAULT 'Hot';

-- Follow-up settings.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_sequence JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_quiet_hours JSONB NOT NULL DEFAULT '{"start":"22:00","end":"08:00","timezone":"Africa/Cairo"}'::jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS followup_max_touches INTEGER NOT NULL DEFAULT 5;

CREATE TABLE IF NOT EXISTS leads (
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
);

ALTER TABLE leads ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS contacted_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_status TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_sent_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_error TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS handoff_method TEXT;
ALTER TABLE leads ALTER COLUMN status SET DEFAULT 'new';

CREATE TABLE IF NOT EXISTS conversations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     UUID REFERENCES leads(id) ON DELETE CASCADE,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,
  message     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Multi-channel conversation metadata. Existing rows default to the web
-- channel so the pre-channel behaviour is unchanged.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'web';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS external_user_id TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS external_message_id TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS state JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS channel_configs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel     TEXT NOT NULL,
  config      JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled     BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel)
);

CREATE TABLE IF NOT EXISTS channel_sessions (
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
);

CREATE TABLE IF NOT EXISTS followup_jobs (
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
);

CREATE INDEX IF NOT EXISTS idx_leads_tenant_id ON leads (tenant_id);
CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads (created_at);
CREATE INDEX IF NOT EXISTS idx_leads_classification ON leads (classification);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads (status);
CREATE INDEX IF NOT EXISTS idx_leads_status_created ON leads (status, created_at);
CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads (phone);
CREATE INDEX IF NOT EXISTS idx_leads_location ON leads (location);
CREATE INDEX IF NOT EXISTS idx_conversations_lead_id ON conversations (lead_id);
CREATE INDEX IF NOT EXISTS idx_conversations_tenant_id ON conversations (tenant_id);
CREATE INDEX IF NOT EXISTS idx_conversations_created_at ON conversations (created_at);
CREATE INDEX IF NOT EXISTS idx_conversations_channel_user ON conversations (tenant_id, channel, external_user_id);
CREATE INDEX IF NOT EXISTS idx_channel_configs_tenant ON channel_configs (tenant_id);
CREATE INDEX IF NOT EXISTS idx_channel_sessions_user ON channel_sessions (tenant_id, channel, external_user_id);

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS knowledge_files (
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
);

CREATE TABLE IF NOT EXISTS knowledge_rows (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  file_id     UUID NOT NULL REFERENCES knowledge_files(id) ON DELETE CASCADE,
  row_index   INTEGER NOT NULL,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  search_text TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (file_id, row_index)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_files_tenant ON knowledge_files (tenant_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_files_checksum ON knowledge_files (tenant_id, checksum);
CREATE INDEX IF NOT EXISTS idx_knowledge_rows_tenant_file ON knowledge_rows (tenant_id, file_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_rows_search ON knowledge_rows USING GIN (search_text gin_trgm_ops);

-- pgvector extension for PDF embeddings
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  file_id             UUID NOT NULL REFERENCES knowledge_files(id) ON DELETE CASCADE,
  chunk_index         INTEGER NOT NULL,
  content             TEXT NOT NULL,
  embedding           vector(1536),
  tokens              INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, file_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_tenant_file ON knowledge_chunks (tenant_id, file_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_embedding ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);

-- Add pgvector columns to knowledge_files
ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS chunks_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS embedding_model TEXT;
ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS embedding_dimension INTEGER;
ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS vector_indexed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_followup_jobs_due ON followup_jobs (status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_followup_jobs_lead ON followup_jobs (lead_id);
CREATE INDEX IF NOT EXISTS idx_followup_jobs_tenant ON followup_jobs (tenant_id);

-- Daily analytics view used for cheap dashboard rollups.
CREATE OR REPLACE VIEW analytics_daily AS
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

-- LLM usage tracking for cost control.
CREATE TABLE IF NOT EXISTS llm_usage (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  date        DATE NOT NULL,
  tokens      BIGINT NOT NULL DEFAULT 0,
  messages    INTEGER NOT NULL DEFAULT 0,
  cost        NUMERIC(10, 4) NOT NULL DEFAULT 0,
  by_provider JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, date)
);

-- AI Provider Registry — per-tenant (or global) AI provider configurations.
-- tenant_id = '' (empty string) means global fallback provider.
CREATE TABLE IF NOT EXISTS ai_providers (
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
);

-- Add model column for existing tables (idempotent)
ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_ai_providers_tenant ON ai_providers (tenant_id);
CREATE INDEX IF NOT EXISTS idx_ai_providers_tenant_enabled ON ai_providers (tenant_id, enabled, priority);

CREATE INDEX IF NOT EXISTS idx_llm_usage_tenant ON llm_usage (tenant_id);
CREATE INDEX IF NOT EXISTS idx_llm_usage_date ON llm_usage (date);

-- Default demo tenant. id "demo" is also the widget client id, so it must stay
-- stable across environments.
INSERT INTO tenants (id, name, slug, config, status, subscription)
VALUES (
  'demo',
  'YS AI Solutions Demo',
  'ys-demo',
  '{"primaryColor":"#14b8a6","accentColor":"#f59e0b","greeting":"","logo":"","phone":"","email":"","webhookUrl":"","webhookSecret":""}'::jsonb,
  'active',
  'trial'
)
ON CONFLICT (id) DO NOTHING;

-- Brand rollout: tenants still on the legacy navy/gold palette move to the
-- brand palette. Tenants that customised either colour keep their values.
UPDATE tenants
SET config = jsonb_set(
      jsonb_set(config, '{primaryColor}', '"#14b8a6"'),
      '{accentColor}', '"#f59e0b"'
    ),
    updated_at = now()
WHERE config->>'primaryColor' = '#1a2332'
  AND config->>'accentColor' = '#d4af37';

-- Idempotency key for widget lead submissions (design §7.2): one lead per
-- (tenant, Idempotency-Key). Mirrors migration version 3 in lib/migrate.js.
CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_tenant_idempotency_key
  ON leads (tenant_id, (attributes->>'idempotency_key'))
  WHERE attributes ? 'idempotency_key';

-- Catalog v1: projects table
CREATE TABLE IF NOT EXISTS projects (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL,
  description   TEXT,
  location      TEXT,
  developer     TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_projects_tenant_id ON projects (tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_tenant_slug ON projects (tenant_id, slug);

-- Catalog v1: units table
CREATE TABLE IF NOT EXISTS units (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id          UUID REFERENCES projects(id) ON DELETE SET NULL,
  external_id         TEXT NOT NULL,
  name                TEXT NOT NULL,
  property_type       TEXT,
  purpose             TEXT,
  area_m2             NUMERIC,
  bedrooms            INTEGER,
  bathrooms           INTEGER,
  finishing           TEXT,
  price               NUMERIC,
  down_payment_pct    NUMERIC,
  installment_years   INTEGER,
  installment_freq    TEXT,
  maturity_payments   JSONB NOT NULL DEFAULT '[]'::jsonb,
  availability        TEXT NOT NULL DEFAULT 'available',
  description         TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_units_tenant_id ON units (tenant_id);
CREATE INDEX IF NOT EXISTS idx_units_project_id ON units (project_id);
CREATE INDEX IF NOT EXISTS idx_units_availability ON units (availability);
CREATE INDEX IF NOT EXISTS idx_units_price ON units (price);
CREATE INDEX IF NOT EXISTS idx_units_type_purpose ON units (property_type, purpose);
CREATE UNIQUE INDEX IF NOT EXISTS uq_units_tenant_external_id ON units (tenant_id, external_id);
CREATE INDEX IF NOT EXISTS idx_units_search_text ON units USING GIN (to_tsvector('arabic', coalesce(name, '') || ' ' || coalesce(description, '')));

-- Catalog v1: bot_paused columns on channel_sessions
ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS bot_paused BOOLEAN DEFAULT false;
ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS paused_by TEXT;
ALTER TABLE channel_sessions ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ;

-- Catalog v1: unique partial index on conversations for inbound dedupe
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_inbound ON conversations (tenant_id, channel, external_message_id) WHERE external_message_id IS NOT NULL;

-- Knowledge files: add last_synced_at and content_hash
ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;
ALTER TABLE knowledge_files ADD COLUMN IF NOT EXISTS content_hash TEXT;

-- Client portal: per-tenant portal users, separate from platform admin.
-- Mirrors migration version 5 in lib/migrate.js.
CREATE TABLE IF NOT EXISTS tenant_users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'owner',
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ,
  UNIQUE (email)
);

CREATE INDEX IF NOT EXISTS idx_tenant_users_tenant_id ON tenant_users (tenant_id);

-- Client portal notifications: hot-lead alerts, handoff notices and system
-- messages. Mirrors migration version 6 in lib/migrate.js.
CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('hot_lead','handoff','knowledge_gap','system')),
  title      TEXT NOT NULL,
  body       TEXT,
  lead_id    UUID REFERENCES leads(id) ON DELETE SET NULL,
  channel    TEXT NOT NULL DEFAULT 'portal',
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_tenant_created ON notifications (tenant_id, created_at DESC);

-- AI model layer: provider health/purpose/preset columns for the multi-model
-- pool. Mirrors migration version 7 in lib/migrate.js.
ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS preset TEXT NOT NULL DEFAULT 'custom';
ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'chat-fast';
ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'healthy';
ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
ALTER TABLE ai_providers ADD COLUMN IF NOT EXISTS cooldown_until TIMESTAMPTZ;

-- One-time URL normalization: base_url values are stored without a trailing
-- /v1 (all call sites append the versioned prefix themselves). Strips /v1,
-- /v1/ and //v1 suffixes from rows stored before the convention; Google's
-- /v1beta/openai prefix is normalized on read/create/update in
-- lib/ai/presets.js instead of here. Mirrors migration version 7 in lib/migrate.js.
UPDATE ai_providers SET base_url = regexp_replace(base_url, '/+v1/*$', '') WHERE base_url ~ '/+v1/*$';

-- Ask-and-learn loop: questions the bot could not answer. Mirrors migration
-- version 7 in lib/migrate.js.
CREATE TABLE IF NOT EXISTS knowledge_gaps (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  question        TEXT NOT NULL,
  answer          TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  channel         TEXT NOT NULL DEFAULT 'web',
  lead_id         UUID REFERENCES leads(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  answered_by     TEXT,
  closed_at       TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_gaps_tenant_status ON knowledge_gaps (tenant_id, status, created_at DESC);

-- LLM event audit log: provider failures/recoveries, guardrail violations and
-- rate-limit events. Deliberately has no foreign keys so events survive
-- provider/tenant row deletion. Mirrors migration version 7 in lib/migrate.js.
CREATE TABLE IF NOT EXISTS llm_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     TEXT,
  provider_id   UUID,
  provider_name TEXT,
  model         TEXT,
  event_type    TEXT NOT NULL,
  detail        TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_llm_events_created ON llm_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_llm_events_tenant_type ON llm_events (tenant_id, event_type, created_at DESC);

-- Leads search/filter performance. Mirrors migration version 8 in lib/migrate.js.
-- The admin leads list filters by tenant + status/date and searches text
-- columns with ILIKE '%term%'; without these indexes every filter is a
-- sequential scan.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_leads_name_trgm ON leads USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_phone_trgm ON leads USING GIN (phone gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_leads_location_trgm ON leads USING GIN (location gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_leads_tenant_created ON leads (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_status_lower ON leads (lower(status));
