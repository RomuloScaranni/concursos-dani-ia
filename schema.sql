-- Concursos para Dani v1.10.0 — D1 schema aditivo e seguro para reexecução.
-- Não apaga nem recria os dados existentes.
CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_api_rate_limits_expiry ON api_rate_limits(expires_at);

CREATE TABLE IF NOT EXISTS api_cache (
  cache_key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_api_cache_expiry ON api_cache(expires_at);

-- Uma fila independente para cada provedor, compartilhada entre todos os aparelhos.
CREATE TABLE IF NOT EXISTS api_provider_queue (
  provider TEXT PRIMARY KEY,
  next_at INTEGER NOT NULL
);

-- Circuit breaker: pausa temporariamente um provedor após 429, 5xx ou erro de credencial.
CREATE TABLE IF NOT EXISTS api_provider_state (
  provider TEXT PRIMARY KEY,
  cooldown_until INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);

-- Limite diário local por provedor. Valores configuráveis no Cloudflare.
CREATE TABLE IF NOT EXISTS api_provider_daily (
  provider TEXT NOT NULL,
  day TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(provider, day)
);
CREATE INDEX IF NOT EXISTS idx_api_provider_daily_day ON api_provider_daily(day);

-- Alternância round-robin do provedor inicial para distribuir o tráfego entre as IAs ativas.
CREATE TABLE IF NOT EXISTS api_provider_rotation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_index INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO api_provider_rotation (id, next_index) VALUES (1, 0);

-- Auditoria sem prompts, respostas, chaves, IPs ou dados pessoais.
CREATE TABLE IF NOT EXISTS api_provider_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  operation TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  status INTEGER NOT NULL,
  upstream_status INTEGER,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  prompt_chars INTEGER NOT NULL DEFAULT 0,
  request_id TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_api_provider_events_created ON api_provider_events(created_at);
CREATE INDEX IF NOT EXISTS idx_api_provider_events_provider ON api_provider_events(provider, created_at);
