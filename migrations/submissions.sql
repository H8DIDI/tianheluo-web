-- 宿主「申请上架」写入的表。脚本文件 base64 先存 file_b64（发信失败/超额度时用来补发），发信成功后清空。
-- 新建数据库或首次启用上架功能时执行一次。
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  day TEXT,
  pid TEXT,
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  notes TEXT NOT NULL,
  email TEXT,
  version TEXT,
  type TEXT,
  revit TEXT,
  size INTEGER,
  ip TEXT,
  country TEXT,
  city TEXT,
  emailed INTEGER DEFAULT 0,
  filename TEXT,
  file_b64 TEXT
);
CREATE INDEX IF NOT EXISTS idx_submissions_ts ON submissions (ts);

-- 2026-12-13 补丁：已有旧表时执行（新建库不用，上面的 CREATE 已含这两列）。线上已执行过一次。
-- ALTER TABLE submissions ADD COLUMN filename TEXT;
-- ALTER TABLE submissions ADD COLUMN file_b64 TEXT;
