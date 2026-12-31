/*
 * grader.js — TA/admin autograder API. Mounted at /api/grader behind requireRole('ta').
 *
 * Model (see db/migrations/002): assignment → questions → test_cases;
 * submission → submission_files (one per question + attachments) → results.
 *
 * An assignment is graded in one of two modes (db/migrations/004):
 *   'tests'       score = weights of the passed test cases
 *   'completion'  the lab policy — attempt is credit, −2 per question not
 *                 attempted, −2 per full day late (services/criteria.js).
 *                 The TA-facing parts of that mode live in routes/policy.js.
 */
const express = require('express');
const multer  = require('multer');
const db      = require('../db');
const config  = require('../config');
const logger  = require('../logger');
const { parseSubmissionsZip } = require('../services/submissions-zip');
const { gradeSubmission, gradeAssignment, syncMissing } = require('../services/grader');
const { storeSubmission, questionIdFor, questionsFor, questionsForMatching, filesFor, taDecisions, fileKey } = require('../services/submissions');
const criteria = require('../services/criteria');
const answerKey = require('../services/answer-key');
const policy = require('./policy');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxZipMb * 1024 * 1024, files: 1 } });

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const toBool = (v) => (v === true || v === 1 || v === '1' || v === 'true') ? 1 : 0;

/* ---------- prepared statements ---------- */

const q = {
  listAssignments: db.prepare(`
    SELECT a.*,
      (SELECT COUNT(*) FROM questions qq WHERE qq.assignment_id = a.id)  AS question_count,
      (SELECT COUNT(*) FROM test_cases t WHERE t.assignment_id = a.id)  AS test_case_count,
      (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id) AS submission_count,
      (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id AND s.is_missing = 0) AS handed_in_count,
      (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id AND s.confirmed_at IS NOT NULL) AS confirmed_count,
      (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id AND s.confirmed_at IS NULL AND s.review_json != '[]') AS review_count
    FROM assignments a ORDER BY a.created_at DESC`),
  getAssignment: db.prepare('SELECT * FROM assignments WHERE id = ?'),
  insertAssignment: db.prepare(`INSERT INTO assignments (title, chapter, description, due_at, is_open, created_by_email,
      grading_mode, points, question_penalty, late_penalty, term)
    VALUES (@title, @chapter, @description, @due_at, @is_open, @created_by_email,
      @grading_mode, @points, @question_penalty, @late_penalty, @term)`),
  updateAssignment: db.prepare(`UPDATE assignments SET title=@title, chapter=@chapter, description=@description,
    due_at=@due_at, is_open=@is_open, grading_mode=@grading_mode, points=@points, question_penalty=@question_penalty,
    late_penalty=@late_penalty, term=@term, updated_at=datetime('now') WHERE id=@id`),
  deleteAssignment: db.prepare('DELETE FROM assignments WHERE id = ?'),

  questions: db.prepare('SELECT * FROM questions WHERE assignment_id = ? ORDER BY ordinal, number, id'),
  getQuestion: db.prepare('SELECT * FROM questions WHERE id = ?'),
  insertQuestion: db.prepare(`INSERT INTO questions (assignment_id, number, title, description, ordinal)
    VALUES (@assignment_id, @number, @title, @description, @ordinal)`),
  updateQuestion: db.prepare('UPDATE questions SET number=@number, title=@title, description=@description, ordinal=@ordinal WHERE id=@id'),
  updateQuestionPolicy: db.prepare('UPDATE questions SET patterns=@patterns, kind=@kind, is_optional=@is_optional, key_text=@key_text WHERE id=@id'),
  deleteQuestion: db.prepare('DELETE FROM questions WHERE id = ?'),

  testCases: db.prepare('SELECT * FROM test_cases WHERE assignment_id = ? ORDER BY ordinal, id'),
  questionCases: db.prepare('SELECT * FROM test_cases WHERE question_id = ? ORDER BY ordinal, id'),
  deleteQuestionCases: db.prepare('DELETE FROM test_cases WHERE question_id = ?'),
  insertTestCase: db.prepare(`INSERT INTO test_cases (assignment_id, question_id, name, stdin, expected_stdout, weight, ordinal)
    VALUES (@assignment_id, @question_id, @name, @stdin, @expected_stdout, @weight, @ordinal)`),
  updateTestCase: db.prepare(`UPDATE test_cases SET name=@name, stdin=@stdin, expected_stdout=@expected_stdout,
    weight=@weight, ordinal=@ordinal WHERE id=@id`),
  deleteTestCase: db.prepare('DELETE FROM test_cases WHERE id = ?'),
  getTestCase: db.prepare('SELECT * FROM test_cases WHERE id = ?'),
  deleteCaseResults: db.prepare('DELETE FROM results WHERE test_case_id = ?'),

  results: db.prepare(`
    SELECT s.id AS submission_id, s.assignment_id, s.student_email, s.student_name, s.org_defined_id, s.submitted_at, s.status,
           s.turned_in_at, s.folders_json, s.student_comment, s.is_missing, s.late_excused, s.late_days_override, s.review_json,
           s.confirmed_at, s.confirmed_by_email,
           g.score, g.max_score, g.feedback, g.graded_by_email, g.graded_at, g.draft_score, g.draft_feedback
    FROM submissions s LEFT JOIN grades g ON g.submission_id = s.id
    WHERE s.assignment_id = ? ORDER BY s.student_name, s.student_email`),
  resultRow: db.prepare(`
    SELECT s.id AS submission_id, s.assignment_id, s.student_email, s.student_name, s.org_defined_id, s.submitted_at, s.status,
           s.turned_in_at, s.folders_json, s.student_comment, s.is_missing, s.late_excused, s.late_days_override, s.review_json,
           s.confirmed_at, s.confirmed_by_email,
           g.score, g.max_score, g.feedback, g.graded_by_email, g.graded_at, g.draft_score, g.draft_feedback
    FROM submissions s LEFT JOIN grades g ON g.submission_id = s.id WHERE s.id = ?`),
  resultRows: db.prepare(`SELECT r.*, t.name AS test_name, t.weight, t.question_id FROM results r JOIN test_cases t ON t.id = r.test_case_id
    WHERE r.submission_id = ? ORDER BY t.ordinal, t.id`),
  submissionSource: db.prepare('SELECT source FROM submissions WHERE id = ?'),
  getSubmission: db.prepare('SELECT id, assignment_id FROM submissions WHERE id = ?'),
  getFile: db.prepare('SELECT * FROM submission_files WHERE id = ? AND submission_id = ?'),
  unmapQuestion: db.prepare('UPDATE submission_files SET question_id = NULL, mapped_by = ? WHERE submission_id = ? AND question_id = ? AND id != ?'),
  mapFile: db.prepare('UPDATE submission_files SET question_id = ?, mapped_by = ? WHERE id = ?'),
  firstMappedA: db.prepare(`SELECT f.content_text FROM submission_files f JOIN questions qq ON qq.id = f.question_id
    WHERE f.submission_id = ? AND f.ext = 'a' ORDER BY qq.ordinal, qq.number, f.id LIMIT 1`),
  setSource: db.prepare('UPDATE submissions SET source = ? WHERE id = ?'),
  manualGrade: db.prepare(`INSERT INTO grades (submission_id, score, max_score, feedback, graded_by_email)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(submission_id) DO UPDATE SET score=excluded.score, max_score=excluded.max_score,
      feedback=excluded.feedback, graded_by_email=excluded.graded_by_email, graded_at=datetime('now')`),
  currentMax: db.prepare('SELECT COALESCE(SUM(weight),0) AS m FROM test_cases WHERE assignment_id = (SELECT assignment_id FROM submissions WHERE id = ?)'),
  gradeOf: db.prepare('SELECT * FROM grades WHERE submission_id = ?'),
  unconfirm: db.prepare('UPDATE submissions SET confirmed_at = NULL, confirmed_by_email = NULL WHERE id = ?'),
  rosterAdd: db.prepare(`INSERT INTO roster (term, org_defined_id, name, added_by_email) VALUES (?, ?, ?, ?)
    ON CONFLICT(term, org_defined_id) DO UPDATE SET name = CASE WHEN excluded.name = '' THEN roster.name ELSE excluded.name END`),
};

/* ---------- validation ---------- */

/* `cur` is the row being edited: how an assignment is graded only changes when the body says so. */
function validateAssignment(b, cur = null) {
  const title = String(b.title || '').trim();
  if (!title) throw bad('title required');
  /* due_local is the deadline as typed, on the course's clock ("2026-09-30T23:59"), whatever zone the TA's browser is in. */
  let due_at = b.due_at ? new Date(b.due_at).toISOString() : null;
  if (typeof b.due_local === 'string') {
    const d = b.due_local.trim() ? criteria.fromLocalInput(b.due_local, config.courseTimeZone) : null;
    if (b.due_local.trim() && !d) throw bad('due_local must look like 2026-09-30T23:59');
    due_at = d ? d.toISOString() : null;
  }
  const num = (v, fallback, name, min) => {
    if (v == null || v === '') return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min) throw bad(`${name} must be a number of at least ${min}`);
    return n;
  };
  const mode = b.grading_mode == null ? (cur?.grading_mode ?? 'tests') : String(b.grading_mode);
  if (!['tests', 'completion'].includes(mode)) throw bad('grading_mode must be "tests" or "completion"');
  const term = b.term == null ? (cur?.term || '') : String(b.term).trim().slice(0, 40);
  return {
    title,
    chapter: b.chapter == null || b.chapter === '' ? null : Number(b.chapter),
    description: String(b.description || ''),
    due_at,
    is_open: b.is_open == null ? 1 : toBool(b.is_open),
    grading_mode: mode,
    points: num(b.points, cur?.points ?? 15, 'points', 1),
    question_penalty: num(b.question_penalty, cur?.question_penalty ?? 2, 'the deduction per question', 0),
    late_penalty: num(b.late_penalty, cur?.late_penalty ?? 2, 'the deduction per day late', 0),
    /* Which class list applies. Worked out from the due date unless the TA names it. */
    term: term || criteria.termOf(due_at, config.courseTimeZone),
  };
}
function validateTestCase(b, i = 0) {
  const name = String(b.name || `case ${i + 1}`).trim();
  if (b.expected_stdout == null) throw bad(`test case "${name}": expected_stdout required`);
  const weight = b.weight == null ? 1 : Number(b.weight);
  if (!(weight >= 0)) throw bad(`test case "${name}": weight must be >= 0`);
  return { id: b.id == null ? null : Number(b.id), name, stdin: String(b.stdin || ''), expected_stdout: String(b.expected_stdout), weight, ordinal: Number(b.ordinal ?? i) };
}
function validateQuestion(b, i = 0) {
  const number = b.number == null || b.number === '' ? i + 1 : Number(b.number);
  if (!Number.isInteger(number) || number < 0) throw bad(`question ${i + 1}: number must be a non-negative integer`);
  if (b.kind != null && !['program', 'written'].includes(b.kind)) throw bad(`question ${i + 1}: kind must be "program" or "written"`);
  if (b.key_text != null && Buffer.byteLength(String(b.key_text)) > config.maxCodeBytes) throw bad(`question ${i + 1}: answer key too large`, 413);
  return {
    id: b.id == null ? null : Number(b.id),
    number, title: String(b.title || `Q${number}`).trim() || `Q${number}`,
    description: String(b.description || ''), ordinal: Number(b.ordinal ?? i),
    /* undefined = not in the body: keep what the question has. */
    patterns: b.patterns == null ? undefined : String(b.patterns).trim().slice(0, 300),
    kind: b.kind == null ? undefined : b.kind,
    is_optional: b.is_optional == null ? undefined : toBool(b.is_optional),
    key_text: b.key_text == null ? undefined : String(b.key_text),
    testCases: (Array.isArray(b.testCases) ? b.testCases : []).map(validateTestCase),
  };
}
/* Body may carry questions[] (v2) or a flat testCases[] (legacy → question 1). Null = leave untouched. */
function questionsFromBody(b) {
  if (Array.isArray(b.questions)) {
    const qs = b.questions.map(validateQuestion);
    const nums = qs.map(x => x.number);
    if (new Set(nums).size !== nums.length) throw bad('question numbers must be unique');
    return qs;
  }
  if (Array.isArray(b.testCases)) return [validateQuestion({ number: 1, title: 'Q1', testCases: b.testCases }, 0)];
  return null;
}

/*
 * Replace an assignment's questions with `qs`. A question whose `id` (or
 * number) matches an existing one is updated in place so submission_files
 * mappings survive edits; the rest are inserted; leftovers are deleted.
 */
const replaceQuestions = db.transaction((assignmentId, qs) => {
  const existing = q.questions.all(assignmentId);
  const keep = new Set();
  qs.forEach((x, i) => {
    const match = existing.find(e => (x.id != null && e.id === x.id && !keep.has(e.id)))
      ?? existing.find(e => e.number === x.number && !keep.has(e.id));
    let id;
    if (match) {
      /* Deleting a clashing number first avoids UNIQUE(assignment_id, number) on swaps. */
      id = match.id;
      q.updateQuestion.run({ id, number: null, title: x.title, description: x.description, ordinal: x.ordinal ?? i });
    } else {
      id = q.insertQuestion.run({ assignment_id: assignmentId, number: null, title: x.title, description: x.description, ordinal: x.ordinal ?? i }).lastInsertRowid;
    }
    keep.add(id);
    x._id = id;
  });
  for (const e of existing) if (!keep.has(e.id)) q.deleteQuestion.run(e.id);
  for (const x of qs) {
    q.updateQuestion.run({ id: x._id, number: x.number, title: x.title, description: x.description, ordinal: x.ordinal });
    const was = existing.find(e => e.id === x._id);
    q.updateQuestionPolicy.run({
      id: x._id, patterns: x.patterns ?? was?.patterns ?? '', kind: x.kind ?? was?.kind ?? 'program',
      is_optional: x.is_optional ?? was?.is_optional ?? 0, key_text: x.key_text ?? was?.key_text ?? '',
    });
    replaceCases(assignmentId, x._id, x.testCases);
  }
});

/*
 * Replace a question's test cases without throwing away what was already
 * graded: a case that is still there (same id, or the same name, input and
 * expected output) keeps its row, and with it every student's stored result.
 * Results are dropped only for a case whose input or expected output changed.
 */
function replaceCases(assignmentId, questionId, cases) {
  const old = q.questionCases.all(questionId);
  const kept = new Set();
  const same = (o, tc) => o.name === tc.name && o.stdin === tc.stdin && o.expected_stdout === tc.expected_stdout;
  for (const tc of cases) {
    const match = old.find(o => tc.id != null && o.id === tc.id && !kept.has(o.id)) ?? old.find(o => !kept.has(o.id) && same(o, tc));
    if (!match) { q.insertTestCase.run({ ...tc, assignment_id: assignmentId, question_id: questionId }); continue; }
    kept.add(match.id);
    if (match.stdin !== tc.stdin || match.expected_stdout !== tc.expected_stdout) q.deleteCaseResults.run(match.id);
    q.updateTestCase.run({ ...tc, id: match.id });
  }
  for (const o of old) if (!kept.has(o.id)) q.deleteTestCase.run(o.id);
}

function assignmentView(id) {
  const a = q.getAssignment.get(id);
  if (!a) return null;
  const questions = q.questions.all(id).map(x => ({ ...x, testCases: q.questionCases.all(x.id) }));
  /* Flat testCases kept for older clients. time_zone is the zone Brightspace's times and the late days are in;
     due_local is the deadline on that zone's clock, for the form. */
  return { ...a, time_zone: config.courseTimeZone, due_local: criteria.toLocalInput(a.due_at, config.courseTimeZone), questions, testCases: q.testCases.all(id) };
}

/* ---------- assignments ---------- */

/* What a new assignment starts from: the policy's numbers, the course's labs with their questions, and whether the key is here. */
router.get('/settings', (req, res) => res.json({
  time_zone: config.courseTimeZone, points: 15, question_penalty: 2, late_penalty: 2,
  labs: answerKey.labs, labs_from: answerKey.source, next_lab: answerKey.nextLab(), answer_key: answerKey.status(),
}));

/* The answers for a lab's questions, in the same order; null where the key has none. */
router.post('/answer-key/find', async (req, res, next) => {
  try {
    const { title, chapter, questions } = req.body || {};
    if (!Array.isArray(questions) || questions.length > 100) throw bad('questions[] required');
    res.json({ answers: await answerKey.answersFor({ title, chapter }, questions) });
  } catch (e) { next(e); }
});

/* Put the answer key on the site, or add to it: a zip of the private ilcc-answers repository or of one lab's solutions. */
router.post('/answer-key', upload.single('zip'), (req, res, next) => {
  try {
    if (!req.file) throw bad('zip file required (field "zip")');
    const r = answerKey.load(req.file.buffer, req.user.email);
    logger.info({ by: req.user.email, added: r.added, files: r.files }, 'answer key uploaded');
    res.status(201).json(r);
  } catch (e) { next(e); }
});

router.get('/assignments', (req, res) => res.json(q.listAssignments.all()));

router.post('/assignments', (req, res, next) => {
  try {
    const a = validateAssignment(req.body || {});
    const qs = questionsFromBody(req.body || {}) || [];
    const id = db.transaction(() => {
      const r = q.insertAssignment.run({ ...a, created_by_email: req.user.email });
      replaceQuestions(r.lastInsertRowid, qs);
      return r.lastInsertRowid;
    })();
    res.status(201).json(assignmentView(id));
  } catch (e) { next(e); }
});

router.get('/assignments/:id', (req, res, next) => {
  const v = assignmentView(req.params.id);
  if (!v) return next(bad('not found', 404));
  res.json(v);
});

router.put('/assignments/:id', (req, res, next) => {
  try {
    const cur = q.getAssignment.get(req.params.id);
    if (!cur) throw bad('not found', 404);
    const a = validateAssignment(req.body || {}, cur);
    const qs = questionsFromBody(req.body || {});
    db.transaction(() => {
      q.updateAssignment.run({ ...a, id: cur.id });
      if (qs) replaceQuestions(cur.id, qs);
    })();
    res.json(assignmentView(cur.id));
  } catch (e) { next(e); }
});

router.delete('/assignments/:id', (req, res) => {
  q.deleteAssignment.run(req.params.id);
  res.status(204).end();
});

/* ---------- test cases (single-case edits; questionId optional → lowest question) ---------- */

router.post('/assignments/:id/test-cases', (req, res, next) => {
  try {
    const a = q.getAssignment.get(req.params.id);
    if (!a) throw bad('not found', 404);
    const body = req.body || {};
    let question = body.questionId != null ? q.getQuestion.get(body.questionId) : q.questions.all(a.id)[0];
    if (body.questionId != null && (!question || question.assignment_id !== a.id)) throw bad('question not found', 404);
    if (!question) {
      const r = q.insertQuestion.run({ assignment_id: a.id, number: 1, title: 'Q1', description: '', ordinal: 0 });
      question = q.getQuestion.get(r.lastInsertRowid);
    }
    const tc = validateTestCase(body, q.questionCases.all(question.id).length);
    const r = q.insertTestCase.run({ ...tc, assignment_id: a.id, question_id: question.id });
    res.status(201).json(q.getTestCase.get(r.lastInsertRowid));
  } catch (e) { next(e); }
});
router.put('/test-cases/:id', (req, res, next) => {
  try {
    const cur = q.getTestCase.get(req.params.id);
    if (!cur) throw bad('not found', 404);
    const tc = validateTestCase({ ...cur, ...req.body }, cur.ordinal);
    if (tc.stdin !== cur.stdin || tc.expected_stdout !== cur.expected_stdout) q.deleteCaseResults.run(cur.id);
    q.updateTestCase.run({ ...tc, id: cur.id });
    res.json(q.getTestCase.get(cur.id));
  } catch (e) { next(e); }
});
router.delete('/test-cases/:id', (req, res) => { q.deleteTestCase.run(req.params.id); res.status(204).end(); });

/* ---------- zip parse / import ---------- */

/* Strip contents: the client keeps the File and re-sends it on import. */
const publicFile = ({ content: _c, blob: _b, ...f }) => f;

/* The address a student imported from Brightspace is stored under. */
const importEmail = (s) => (s.orgDefinedId ? `${s.orgDefinedId}@import` : `${s.displayName.replace(/\W+/g, '.').toLowerCase()}@import`);

/*
 * Which question each file of one student answers — the preview and the
 * import both ask here, so the matrix shows exactly what gets stored.
 * What a TA decided earlier about the same file (in the matrix or on the
 * student panel) comes first; the names decide the rest.
 * → { byName: { [file]: { number|null, by: 'ta'|'name'|'number'|'order' } }, strays, extras }
 */
function proposeMapping(s, assignmentId, matching) {
  const kept = taDecisions(assignmentId, importEmail(s));
  const byName = {};
  const used = new Set();
  for (const f of s.files) {
    const k = kept.size ? fileKey({ name: f.name, isText: f.isText, content: f.content, blob: f.blob }) : null;
    if (k == null || !kept.has(k)) continue;
    const number = kept.get(k);
    if (number != null && (used.has(number) || !matching.some(x => x.number === number))) continue;
    if (number != null) used.add(number);
    byName[f.name] = { number, by: 'ta', also: [] };
  }
  const auto = criteria.assignFiles(s.files.filter(f => !byName[f.name]), matching.filter(x => !used.has(x.number)));
  return { byName: { ...auto.byName, ...byName }, strays: auto.strays, extras: auto.extras };
}

router.post('/parse-submissions', upload.single('zip'), (req, res, next) => {
  try {
    if (!req.file) throw bad('zip file required (field "zip")');
    const parsed = parseSubmissionsZip(req.file.buffer);
    const out = { students: parsed.students.map(s => ({ ...s, files: s.files.map(publicFile) })), index: parsed.index };
    const full = new Map(parsed.students.map(s => [s.orgDefinedId || s.displayName, s]));
    if (req.query.assignmentId) {
      const a = q.getAssignment.get(req.query.assignmentId);
      if (!a) throw bad('assignment not found', 404);
      out.questions = questionsForMatching(a.id);
      out.assignment = { id: a.id, due_at: a.due_at, grading_mode: a.grading_mode, time_zone: config.courseTimeZone };
      /* Which file the importer will use for which question, and how late each student is. */
      const matching = questionsForMatching(a.id);
      for (const st of out.students) {
        const { byName } = proposeMapping(full.get(st.orgDefinedId || st.displayName), a.id, matching);
        st.suggested = {};
        for (const f of st.files) {
          const hit = byName[f.name];
          if (!hit) continue;
          if (hit.by === 'ta') f.mappedBy = 'ta';
          if (hit.number == null) { f.questionNumber = null; f.questionGuessed = false; continue; }   // a TA said: answers no question
          st.suggested[hit.number] = f.name;
          f.questionNumber = hit.number;
          f.questionGuessed = hit.by === 'order';
        }
        st.daysLate = criteria.fullDaysLate(st.submittedAt, a.due_at, config.courseTimeZone);
      }
    }
    logger.info({ by: req.user.email, students: out.students.length }, 'parsed submissions zip');
    res.json(out);
  } catch (e) { next(e); }
});

/*
 * Import the zip for real. `mapping` overrides the parser's questionNumber
 * per student+file ({ orgId: { fileName: number|null } }); anything that
 * doesn't resolve to a question of this assignment becomes an attachment.
 */
router.post('/submissions/import', upload.single('zip'), (req, res, next) => {
  try {
    if (!req.file) throw bad('zip file required (field "zip")');
    const assignmentId = Number(req.body?.assignmentId);
    const a = q.getAssignment.get(assignmentId);
    if (!a) throw bad('assignment not found', 404);
    let mapping = {};
    if (req.body?.mapping) {
      try { mapping = JSON.parse(req.body.mapping); } catch { throw bad('mapping must be JSON'); }
      if (!mapping || typeof mapping !== 'object') throw bad('mapping must be an object');
    }
    const questions = questionsFor(assignmentId);
    const matching = questionsForMatching(assignmentId);
    const { students } = parseSubmissionsZip(req.file.buffer);
    const unmapped = [];
    let unchanged = 0;          // work that is exactly what was imported before: left alone, grade and all
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const ids = db.transaction(() => students.map(s => {
      const key = s.orgDefinedId || s.displayName;
      const override = mapping[key] || {};
      /* What the matrix showed for this student: a TA's earlier decision about a file first, then the file names
         (c0401.a → the question called c0401, lab4q5.a → question 5). */
      const shown = proposeMapping(s, assignmentId, matching);
      /* Where only some files are overridden, the names decide the others among the questions still free. */
      const chosenNumbers = new Set(Object.values(override).filter(n => n != null).map(Number));
      const rest = Object.keys(override).length
        ? proposeMapping({ ...s, files: s.files.filter(f => !has(override, f.name)) }, assignmentId, matching.filter(x => !chosenNumbers.has(x.number)))
        : shown;
      const why = new Map();      // a program no question was found for → the reason
      const files = s.files.map(f => {
        const chosen = has(override, f.name);
        const number = chosen ? override[f.name] : (rest.byName[f.name]?.number ?? null);
        const questionId = questionIdFor(questions, number);
        const before = shown.byName[f.name];
        /* A person decided it: they changed what was shown, or it was their decision already. */
        const byTa = chosen
          ? before?.by === 'ta' || (before?.number ?? null) !== (questionId == null ? null : Number(number))
          : rest.byName[f.name]?.by === 'ta';
        if (questionId == null && f.ext === 'a' && !byTa) {     // a TA's explicit 'attachment' isn't a problem
          const stray = shown.strays.find(x => x.name === f.name);
          const extra = shown.extras.find(x => x.name === f.name);
          const other = extra && matching.find(x => x.number === extra.number);
          if (stray) why.set(f.name, `looks like ${stray.id.replace(/^Q/, 'question ')}, but this assignment has no such question`);
          else if (other) why.set(f.name, `${criteria.labelOf(other)} already has another file`);
          else why.set(f.name, 'nothing in the file name says which question it answers');
        }
        return { name: f.name, ext: f.ext, mime: f.mime, size: f.size, isText: f.isText, content: f.content, blob: f.blob,
          submittedAt: f.submittedAt, questionId, mappedBy: byTa ? 'ta' : 'auto' };
      });
      const email = importEmail(s);
      /* Everyone who hands in any lab is on the class list for the term. */
      if (s.orgDefinedId) q.rosterAdd.run(a.term, s.orgDefinedId, s.displayName, req.user.email);
      const stored = storeSubmission({
        assignmentId, email, name: s.displayName, orgDefinedId: s.orgDefinedId,
        turnedInAt: s.submittedAt, folders: s.submissions, comment: s.comment,
      }, files);
      if (stored.unchanged) unchanged++;
      /* Not a problem any more where a TA already said what the file is. */
      for (const f of stored.files) if (why.has(f.name) && f.question_id == null && f.mapped_by !== 'ta') unmapped.push({ student: key, name: s.displayName, file: f.name, reason: why.get(f.name) });
      return stored.id;
    }))();
    const missing = syncMissing(assignmentId);
    logger.info({ by: req.user.email, assignmentId, count: ids.length, unchanged, unmapped: unmapped.length, missing: missing.added }, 'imported submissions');
    res.status(201).json({ count: ids.length, ids, unchanged, unmapped, missing: missing.added });
  } catch (e) { next(e); }
});

/* Legacy JSON bulk upsert: one source string per student → "submission.a" on the lowest question. */
router.post('/submissions/bulk', (req, res, next) => {
  try {
    const { assignmentId, students } = req.body || {};
    if (!q.getAssignment.get(assignmentId)) throw bad('assignment not found', 404);
    if (!Array.isArray(students) || !students.length) throw bad('students[] required');
    const lowest = questionsFor(assignmentId)[0]?.id ?? null;
    const ids = db.transaction(() => students.map(s => {
      const email = String(s.email || (s.orgDefinedId ? `${s.orgDefinedId}@import` : '')).toLowerCase();
      if (!email) throw bad('each student needs email or orgDefinedId');
      if (typeof s.source !== 'string') throw bad(`${email}: source required`);
      return storeSubmission(
        { assignmentId, email, name: String(s.name || s.displayName || ''), orgDefinedId: s.orgDefinedId || null },
        [{ name: 'submission.a', content: s.source, questionId: lowest, mappedBy: 'ta' }],
      ).id;
    }))();
    res.status(201).json({ ids, count: ids.length });
  } catch (e) { next(e); }
});

/* ---------- grading ---------- */

router.post('/submissions/:id/grade', async (req, res, next) => {
  try { res.json(await gradeSubmission(Number(req.params.id))); } catch (e) { next(e); }
});

router.post('/assignments/:id/grade-all', async (req, res, next) => {
  try {
    if (!q.getAssignment.get(req.params.id)) throw bad('not found', 404);
    /* ?only=new grades what came in since the last run and leaves the rest (and its confirmations) alone. */
    res.json(await gradeAssignment(Number(req.params.id), { onlyNew: req.query.only === 'new' }));
  } catch (e) { next(e); }
});

/* One results row: files[] + questions[] (per-question file + cases) + flat results[] for older clients. */
function resultView(r, questions) {
  const files = filesFor(r.submission_id);
  const rows = q.resultRows.all(r.submission_id).map(x => ({ ...x, diff: x.diff_json ? JSON.parse(x.diff_json) : [], diff_json: undefined }));
  const qs = questions.map(qq => {
    const cases = q.questionCases.all(qq.id);
    const results = cases.map(tc => {
      const x = rows.find(y => y.test_case_id === tc.id);
      return { test_case_id: tc.id, name: tc.name, weight: tc.weight, passed: x ? !!x.passed : null,
        runtime_ms: x?.runtime_ms ?? null, error: x?.error ?? null, diff: x?.diff ?? [] };
    });
    return {
      question_id: qq.id, number: qq.number, title: qq.title,
      file_id: files.find(f => f.question_id === qq.id)?.id ?? null,
      score: results.reduce((n, x) => n + (x.passed ? x.weight : 0), 0),
      max: cases.reduce((n, tc) => n + tc.weight, 0),
      results,
    };
  });
  /* decorate() turns the *_json columns into real fields for 'completion' assignments. */
  return policy.decorate({ ...r, folders_json: undefined, review_json: undefined, files, questions: qs, results: rows }, r, questions);
}

router.get('/assignments/:id/results', (req, res, next) => {
  if (!q.getAssignment.get(req.params.id)) return next(bad('not found', 404));
  const questions = q.questions.all(req.params.id);
  res.json(q.results.all(req.params.id).map(r => resultView(r, questions)));
});

router.get('/submissions/:id', (req, res, next) => {
  const r = q.resultRow.get(req.params.id);
  if (!r) return next(bad('not found', 404));
  res.json(resultView(r, q.questions.all(r.assignment_id)));
});

router.get('/submissions/:id/source', (req, res, next) => {
  const row = q.submissionSource.get(req.params.id);
  if (!row) return next(bad('not found', 404));
  res.type('text/plain').send(row.source);
});

/* ---------- files ---------- */

router.get('/submissions/:id/files/:fileId', (req, res, next) => {
  const f = q.getFile.get(req.params.fileId, req.params.id);
  if (!f) return next(bad('not found', 404));
  const safe = f.name.replace(/[^\w.-]+/g, '_');
  if (f.is_text) {
    res.setHeader('Content-Disposition', `inline; filename="${safe}"`);
    return res.type('text/plain').send(f.content_text ?? '');
  }
  const inline = f.mime === 'application/pdf';
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safe}"`);
  res.send(f.content_blob ?? Buffer.alloc(0));
});

/* Remap a file to a question (or null = attachment). One file per question: the previous holder is unmapped. */
router.put('/submissions/:id/files/:fileId', (req, res, next) => {
  try {
    const sub = q.getSubmission.get(req.params.id);
    const f = sub && q.getFile.get(req.params.fileId, sub.id);
    if (!f) throw bad('not found', 404);
    const { questionId = null } = req.body || {};
    if (questionId != null) {
      const qq = q.getQuestion.get(questionId);
      if (!qq || qq.assignment_id !== sub.assignment_id) throw bad('question not found', 404);
    }
    db.transaction(() => {
      if (questionId != null) q.unmapQuestion.run('ta', sub.id, questionId, f.id);
      q.mapFile.run(questionId, 'ta', f.id);
      q.setSource.run(q.firstMappedA.get(sub.id)?.content_text ?? '', sub.id);
    })();
    res.json(filesFor(sub.id));
  } catch (e) { next(e); }
});

/* ---------- manual grade + export ---------- */

router.put('/submissions/:id/grade', (req, res, next) => {
  try {
    const sub = q.getSubmission.get(req.params.id);
    if (!sub) throw bad('not found', 404);
    const a = q.getAssignment.get(sub.assignment_id);
    const prev = q.gradeOf.get(sub.id);
    /* { reset: true } throws the hand edit away and goes back to what the autograder drafted. */
    if (req.body?.reset) {
      if (prev?.draft_score == null) throw bad('nothing to go back to: this submission has not been graded by the autograder');
      q.manualGrade.run(sub.id, prev.draft_score, prev.max_score, prev.draft_feedback ?? '', 'autograder');
      q.unconfirm.run(sub.id);
      return res.json({ submissionId: sub.id, score: prev.draft_score, maxScore: prev.max_score, feedback: prev.draft_feedback ?? '', gradedBy: 'autograder' });
    }
    const { score, feedback = '' } = req.body || {};
    if (!(Number(score) >= 0)) throw bad('score must be >= 0');
    const max = a.grading_mode === 'completion' ? a.points : (q.currentMax.get(sub.id)?.m ?? 0);
    q.manualGrade.run(sub.id, Number(score), max, String(feedback), req.user.email);
    if (!prev || prev.score !== Number(score) || prev.feedback !== String(feedback)) q.unconfirm.run(sub.id);
    res.json({ submissionId: sub.id, score: Number(score), maxScore: max, feedback, gradedBy: req.user.email });
  } catch (e) { next(e); }
});

/*
 * Brightspace grade import format (scores only: its importer has no column for
 * feedback). ?confirmed=1 leaves out grades no TA has confirmed yet. Students
 * who handed in nothing are rows too, so their 0 goes into the gradebook.
 */
router.get('/assignments/:id/export.csv', (req, res, next) => {
  const a = q.getAssignment.get(req.params.id);
  if (!a) return next(bad('not found', 404));
  let rows = q.results.all(a.id);
  if (req.query.confirmed === '1') rows = rows.filter(r => r.confirmed_at);
  const col = `${a.title} Points Grade`;
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['OrgDefinedId', col, 'End-of-Line Indicator'].map(esc).join(',')];
  for (const r of rows) {
    const id = r.org_defined_id || r.student_email.split('@')[0];
    lines.push([esc(id), esc(r.score ?? ''), esc('#')].join(','));
  }
  res.setHeader('Content-Disposition', `attachment; filename="${a.title.replace(/[^\w.-]+/g, '_')}-grades.csv"`);
  res.type('text/csv').send(lines.join('\r\n') + '\r\n');
});

router.use(policy.router);

module.exports = router;
