-- 0001_initial.sql
-- 橙築國際 LINE 團購機器人 v1 schema
-- 對應 ARCHITECTURE.md §6

CREATE TABLE merchants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  bank_account TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE merchant_admins (
  merchant_id TEXT NOT NULL,
  line_user_id TEXT NOT NULL,
  display_name TEXT,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (merchant_id, line_user_id),
  FOREIGN KEY (merchant_id) REFERENCES merchants(id)
);

CREATE TABLE internal_groups (
  group_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  registered_at INTEGER NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants(id)
);

CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  title TEXT NOT NULL,
  short_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed', 'shipped')),
  customer_group_id TEXT NOT NULL,
  deadline_at INTEGER NOT NULL,
  bank_account TEXT,
  created_at INTEGER NOT NULL,
  closed_at INTEGER,
  FOREIGN KEY (merchant_id) REFERENCES merchants(id)
);

CREATE INDEX idx_campaigns_active_by_group
  ON campaigns(customer_group_id, status, deadline_at);

CREATE INDEX idx_campaigns_merchant_status
  ON campaigns(merchant_id, status);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  price INTEGER NOT NULL,
  unit TEXT,
  stock INTEGER,
  UNIQUE (campaign_id, code),
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id)
);

CREATE INDEX idx_products_campaign ON products(campaign_id);

CREATE TABLE customers (
  line_user_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  display_name TEXT,
  is_friend INTEGER NOT NULL DEFAULT 0,
  phone TEXT,
  address TEXT,
  first_seen_at INTEGER NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants(id)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  customer_line_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_confirm', 'confirmed', 'cancelled', 'shipped')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('transfer', 'cod')),
  total_amount INTEGER NOT NULL,
  raw_message TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  cancelled_at INTEGER,
  shipped_at INTEGER,
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id),
  FOREIGN KEY (customer_line_user_id) REFERENCES customers(line_user_id)
);

CREATE INDEX idx_orders_campaign_status ON orders(campaign_id, status);
CREATE INDEX idx_orders_customer ON orders(customer_line_user_id, created_at DESC);

CREATE TABLE order_items (
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  subtotal INTEGER NOT NULL,
  PRIMARY KEY (order_id, product_id),
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE TABLE pending_orders (
  line_user_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  raw_message TEXT NOT NULL,
  parsed_items TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (line_user_id, campaign_id),
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id)
);

CREATE TABLE broadcast_buffer (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id TEXT NOT NULL,
  message_type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  flushed_at INTEGER,
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id)
);

CREATE INDEX idx_broadcast_pending ON broadcast_buffer(flushed_at, created_at);

-- Seed: 阿慶（v1 唯一商家）
-- 真實 merchant_id 在 bootstrap 時透過 #註冊管理群 建立，這裡不預先 seed
