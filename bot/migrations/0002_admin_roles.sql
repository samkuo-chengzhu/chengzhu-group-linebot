-- 0002_admin_roles.sql
-- 加入 admin 階層：owner (最高管理員) / admin (一般管理員)
-- - owner 才能 #授權 / #撤銷 其他管理員
-- - 第一個 #註冊管理群 的人 = owner
-- - 之後新加入內部群的成員不再自動變 admin
--   需要 owner 在群裡用 #授權 @某人 才會升為 admin

ALTER TABLE merchant_admins ADD COLUMN role TEXT NOT NULL DEFAULT 'admin';

-- 現有 admin（v1.0 自動加入的）保留為 'admin'。
-- 若需要把某人升為 owner，由 owner 自己 UPDATE 或重新 bootstrap。
