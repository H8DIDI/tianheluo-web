-- 宿主「反馈」按钮写入的表。新建数据库或首次启用反馈功能时执行一次（tools/d1.ps1）。
-- 保留 1 年，到期由 functions/api/feedback.js 顺手清理整行（含 IP）。
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  day TEXT,
  email TEXT,
  message TEXT NOT NULL,
  product TEXT,
  version TEXT,
  revit TEXT,
  ip TEXT,
  country TEXT,
  city TEXT,
  emailed INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_feedback_ts ON feedback (ts);
