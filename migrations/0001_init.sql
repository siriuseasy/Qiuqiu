-- 打卡喂球球 · Cloudflare D1 (SQLite) 数据库架构
-- 支持家庭双人实时并发同步 + 版本号增量检测 + ESP32 硬件设备 Token 鉴权

CREATE TABLE IF NOT EXISTS family_state (
  family_id TEXT PRIMARY KEY,
  passcode_hash TEXT NOT NULL DEFAULT '',
  state_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  last_actor TEXT NOT NULL DEFAULT '系统',
  last_action TEXT NOT NULL DEFAULT '初始化',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS device_tokens (
  token TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_family_time ON audit_events(family_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_family ON device_tokens(family_id);
