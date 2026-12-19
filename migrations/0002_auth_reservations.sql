PRAGMA foreign_keys = ON;

ALTER TABLE products ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1));
ALTER TABLE products ADD COLUMN amount_mode TEXT NOT NULL DEFAULT 'unique_suffix'
  CHECK (amount_mode IN ('unique_suffix','fixed'));

DROP INDEX IF EXISTS idx_orders_live_amount;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS amount_reservations (
  amount_paise INTEGER PRIMARY KEY CHECK (amount_paise > 0),
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  reserved_until INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_amount_reservations_until ON amount_reservations(reserved_until);

-- Preserve recent pending/expired allocations. Expired orders retain the amount
-- until 48 hours after their original expires_at timestamp.
INSERT OR IGNORE INTO amount_reservations(amount_paise,order_id,reserved_until,created_at)
SELECT amount_paise,id,expires_at + 172800,created_at
FROM orders
WHERE status IN ('CREATED','SUBMITTED')
   OR (status='EXPIRED' AND expires_at + 172800 > unixepoch())
ORDER BY created_at DESC;

-- This internal SKU is hidden from the public catalogue and is available only
-- through the admin API. It uses a fixed ₹1.00 amount for a live smoke payment.
INSERT OR IGNORE INTO products(
  id,name,price_paise,type,period_days,active,created_at,hidden,amount_mode
) VALUES (
  'internal-live-test-rupee','Internal Payment Verification Test',
  100,'one_time',0,1,unixepoch(),1,'fixed'
);
