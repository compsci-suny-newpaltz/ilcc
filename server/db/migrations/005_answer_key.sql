-- 005 — the answer key a new lab is filled in from.
--
-- Staff upload it as a zip (services/answer-key.js). It is not in the repository or the image:
-- this table is the site's only copy, and only staff routes read it.
CREATE TABLE answer_key (
  ref              TEXT NOT NULL,              -- what it answers: 'c0401', 'ch3/q12', 'practice/q1', 'lab12/q2'
  ext              TEXT NOT NULL,              -- 'a', 'bin', 'hex', 'txt', 'c'
  text             TEXT NOT NULL,
  updated_by_email TEXT NOT NULL,
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (ref, ext)
);
