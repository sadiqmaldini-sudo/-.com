-- ============================================================
--  مخطط قاعدة البيانات — منصة الحلقات
--  يُنفَّذ تلقائياً عند إقلاع الخادم (CREATE TABLE IF NOT EXISTS)
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clean_username TEXT UNIQUE NOT NULL,
  raw_username   TEXT NOT NULL,
  password_hash  TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('teacher', 'student')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS login_lockouts (
  clean_username TEXT PRIMARY KEY,
  attempts       INT NOT NULL DEFAULT 0,
  locked_until   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS circles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT NOT NULL,
  privacy     TEXT NOT NULL CHECK (privacy IN ('public', 'private')) DEFAULT 'public',
  type        TEXT NOT NULL CHECK (type IN ('live', 'recorded')) DEFAULT 'live',
  image_url   TEXT,
  teacher_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS circle_allowed_users (
  circle_id UUID NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (circle_id, user_id)
);

CREATE TABLE IF NOT EXISTS content (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id   UUID NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('audio', 'videos', 'book')),
  file_url    TEXT NOT NULL,
  file_size   BIGINT,
  mime_type   TEXT,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id  UUID NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  author_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- kind = 'lesson' (تلقائي عند إكمال محتوى مكتبة) أو 'live' (يدوي بتاريخ)
CREATE TABLE IF NOT EXISTS attendance (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          TEXT NOT NULL CHECK (kind IN ('lesson', 'live')),
  circle_id     UUID NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  content_id    UUID REFERENCES content(id) ON DELETE CASCADE,
  session_date  DATE,
  student_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  present       BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- فهارس فريدة جزئية (بدل UNIQUE عادي) لأن session_date/content_id قد تكون NULL
-- حسب النوع، و NULL لا يُعامَل كقيمة متطابقة في قيود UNIQUE العادية.
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_lesson_unique
  ON attendance (circle_id, content_id, student_id) WHERE kind = 'lesson';
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_live_unique
  ON attendance (circle_id, session_date, student_id) WHERE kind = 'live';

CREATE TABLE IF NOT EXISTS exams (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id        UUID NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  teacher_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  description      TEXT,
  questions        JSONB NOT NULL, -- [{id,text,type,options?,correctIndex?}]
  duration_minutes INT NOT NULL DEFAULT 90,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exam_submissions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id      UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answers      JSONB NOT NULL DEFAULT '[]',
  score        NUMERIC,
  max_score    NUMERIC,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  UNIQUE (exam_id, student_id)
);

CREATE TABLE IF NOT EXISTS live_sessions (
  circle_id    UUID PRIMARY KEY REFERENCES circles(id) ON DELETE CASCADE,
  is_active    BOOLEAN NOT NULL DEFAULT false,
  host_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_circle_allowed_users_circle ON circle_allowed_users(circle_id);
CREATE INDEX IF NOT EXISTS idx_content_circle ON content(circle_id);
CREATE INDEX IF NOT EXISTS idx_notes_circle ON notes(circle_id);
CREATE INDEX IF NOT EXISTS idx_attendance_circle ON attendance(circle_id);
CREATE INDEX IF NOT EXISTS idx_exams_circle ON exams(circle_id);
CREATE INDEX IF NOT EXISTS idx_submissions_exam ON exam_submissions(exam_id);
