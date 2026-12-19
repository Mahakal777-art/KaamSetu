PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  type TEXT NOT NULL CHECK (type IN ('one_time','subscription')),
  period_days INTEGER NOT NULL DEFAULT 0 CHECK (period_days >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  unique_ref TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL CHECK (provider = 'manual_upi'),
  status TEXT NOT NULL CHECK (status IN ('CREATED','SUBMITTED','APPROVED','REJECTED','EXPIRED','REFUNDED')),
  expires_at INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, idempotency_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_live_amount ON orders(amount_paise) WHERE status IN ('CREATED','SUBMITTED');
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  utr TEXT NOT NULL UNIQUE CHECK (length(utr) = 12 AND utr NOT GLOB '*[^0-9]*'),
  provider_ref TEXT,
  verified_by TEXT,
  verified_at INTEGER,
  raw_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_payments_utr ON payments(utr);

CREATE TRIGGER IF NOT EXISTS payments_before_insert_validate
BEFORE INSERT ON payments
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM orders WHERE id=NEW.order_id AND status='CREATED' AND expires_at>unixepoch()
  ) THEN RAISE(ABORT, 'order is not open for payment submission') END;
END;
CREATE TRIGGER IF NOT EXISTS payments_after_insert_submit_order
AFTER INSERT ON payments
BEGIN
  UPDATE orders SET status='SUBMITTED', updated_at=unixepoch()
  WHERE id=NEW.order_id AND status='CREATED';
END;

CREATE TABLE IF NOT EXISTS entitlements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','EXPIRED','REVOKED')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  event_key TEXT NOT NULL UNIQUE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SENT','PENDING')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  number TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  gst_paise INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invoice_counters (year INTEGER PRIMARY KEY, last_number INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id TEXT PRIMARY KEY,
  total INTEGER NOT NULL,
  matched INTEGER NOT NULL,
  unmatched INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO products(id,name,price_paise,type,period_days,active,created_at)
VALUES
 ('premium-document-review','Premium Document Review',9900,'one_time',0,1,unixepoch()),
 ('kendra-monthly','Kendra Professional - Monthly',49900,'subscription',30,1,unixepoch()),
 ('kendra-annual','Kendra Professional - Annual',499000,'subscription',365,1,unixepoch());
