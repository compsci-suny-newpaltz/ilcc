-- 004 — grade labs by the course policy ("attempt is credit").
--
-- An assignment now has a grading mode:
--   'tests'      the original autograder: score = weights of the passed test cases
--   'completion' the lab policy: start from `points`, take off `question_penalty`
--                for every required question that was not attempted and
--                `late_penalty` for every FULL day late; nothing submitted = 0.
--                Whether an answer is right only shapes the comment.
--
-- Everything below is additive, so existing assignments keep working unchanged.

ALTER TABLE assignments ADD COLUMN grading_mode     TEXT NOT NULL DEFAULT 'tests';
ALTER TABLE assignments ADD COLUMN points           REAL NOT NULL DEFAULT 15;
ALTER TABLE assignments ADD COLUMN question_penalty REAL NOT NULL DEFAULT 2;
ALTER TABLE assignments ADD COLUMN late_penalty     REAL NOT NULL DEFAULT 2;
ALTER TABLE assignments ADD COLUMN term             TEXT NOT NULL DEFAULT '';   -- "Fall 2026": which class list applies

-- A question says which uploaded files belong to it and what kind of answer it is.
ALTER TABLE questions ADD COLUMN patterns    TEXT NOT NULL DEFAULT '';          -- file name fragments: "c0401, ex0401"
ALTER TABLE questions ADD COLUMN kind        TEXT NOT NULL DEFAULT 'program';   -- 'program' (LCC, run) | 'written' (any file, TA reads)
ALTER TABLE questions ADD COLUMN is_optional INTEGER NOT NULL DEFAULT 0;        -- optional work never costs points
ALTER TABLE questions ADD COLUMN key_text    TEXT NOT NULL DEFAULT '';          -- answer key program; never sent to students

-- What Brightspace knows about a submission, and the TA's calls on it.
ALTER TABLE submissions ADD COLUMN turned_in_at       TEXT;                     -- when the student really submitted (NULL = unknown)
ALTER TABLE submissions ADD COLUMN folders_json       TEXT;                     -- [{ folder, when, files }] — two or more = resubmitted
ALTER TABLE submissions ADD COLUMN student_comment    TEXT NOT NULL DEFAULT ''; -- comment typed into Brightspace
ALTER TABLE submissions ADD COLUMN is_missing         INTEGER NOT NULL DEFAULT 0; -- on the class list, nothing submitted
ALTER TABLE submissions ADD COLUMN late_excused       INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN late_days_override INTEGER;                  -- TA's count of full days late (NULL = computed)
ALTER TABLE submissions ADD COLUMN review_json        TEXT NOT NULL DEFAULT '[]'; -- cases a TA has to look at
ALTER TABLE submissions ADD COLUMN confirmed_at       TEXT;                     -- nothing is final until a TA confirms
ALTER TABLE submissions ADD COLUMN confirmed_by_email TEXT;

-- The autograder's own result is kept next to the grade so a hand edit never hides it.
ALTER TABLE grades ADD COLUMN draft_score    REAL;
ALTER TABLE grades ADD COLUMN draft_feedback TEXT;

-- One row per student per question: was it attempted, and was it right?
CREATE TABLE question_marks (
  submission_id   INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  question_id     INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  attempted       INTEGER,                    -- autograder: 1 yes, 0 no, NULL can't tell
  attempted_by_ta INTEGER,                    -- TA's call: 1 yes, 0 no, NULL none (use the autograder's)
  correct         INTEGER,                    -- 1 right, 0 wrong, NULL not checked
  reason          TEXT NOT NULL DEFAULT '',   -- why it was not attempted (goes into the deduction)
  note            TEXT NOT NULL DEFAULT '',   -- what was wrong (goes into the comment's notes)
  flags_json      TEXT NOT NULL DEFAULT '[]',
  run_json        TEXT,                       -- { stdout, error } when the question has no test cases
  PRIMARY KEY (submission_id, question_id)
);

-- Class list per term. Filled automatically from every imported zip, so a
-- student who skips one lab still gets a row (and a 0) for it.
CREATE TABLE roster (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  term           TEXT NOT NULL DEFAULT '',
  org_defined_id TEXT NOT NULL,
  name           TEXT NOT NULL DEFAULT '',
  added_by_email TEXT NOT NULL,
  added_at       TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (term, org_defined_id)
);
