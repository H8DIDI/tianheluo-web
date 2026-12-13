-- 宿主「申请上架」写入的表（只存元数据，脚本本体走邮件附件，不入库）。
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
  emailed INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_submissions_ts ON submissions (ts);
