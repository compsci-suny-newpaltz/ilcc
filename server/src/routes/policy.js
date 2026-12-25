/*
 * policy.js — the TA's side of 'completion' grading (the lab policy).
 * Mounted inside routes/grader.js, so everything here is TA-only too.
 *
 *   PUT  /submissions/:id/marks/:questionId   { attempted: true|false|null }  the TA's call on one question
 *   PUT  /submissions/:id/late                { excused?, days? }             late exception / days-late override
 *   PUT  /submissions/:id/confirm             { confirmed }                   nothing is final until a TA confirms
 *   POST /assignments/:id/confirm-all                                         confirm every grade with no open review case
 *   GET  /assignments/:id/gradebook.csv                                       one row per student with the comment
 *   GET/POST/DELETE /roster                                                   the class list for a term
 *   POST /run-key                             { source, ext, stdin }          run an answer key to get its output
 *
 * A change to a call never re-runs programs: the stored per-question marks
 * are settled again into a score and a drafted comment.
 */
const express = require('express');
const db      = require('../db');
const config  = require('../config');
const criteria = require('../services/criteria');
const { runTestCase, settleSubmission, syncMissing } = require('../services/grader');

const router = express.Router();
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

const q = {
  assignment: db.prepare('SELECT * FROM assignments WHERE id = ?'),
  submission: db.prepare('SELECT * FROM submissions WHERE id = ?'),
  question: db.prepare('SELECT * FROM questions WHERE id = ?'),
  questions: db.prepare('SELECT * FROM questions WHERE assignment_id = ? ORDER BY ordinal, number, id'),
  marks: db.prepare('SELECT * FROM question_marks WHERE submission_id = ?'),
  setCall: db.prepare('UPDATE question_marks SET attempted_by_ta = ? WHERE submission_id = ? AND question_id = ?'),
  grade: db.prepare('SELECT * FROM grades WHERE submission_id = ?'),
  setLate: db.prepare('UPDATE submissions SET late_excused = ?, late_days_override = ? WHERE id = ?'),
  confirm: db.prepare("UPDATE submissions SET confirmed_at = datetime('now'), confirmed_by_email = ? WHERE id = ?"),
  unconfirm: db.prepare('UPDATE submissions SET confirmed_at = NULL, confirmed_by_email = NULL WHERE id = ?'),
  rows: db.prepare(`SELECT s.*, g.score, g.max_score, g.feedback, g.graded_by_email FROM submissions s
    LEFT JOIN grades g ON g.submission_id = s.id WHERE s.assignment_id = ?`),
  roster: db.prepare('SELECT id, term, org_defined_id, name, added_at FROM roster WHERE term = ? ORDER BY name, org_defined_id'),
  terms: db.prepare("SELECT term FROM roster UNION SELECT term FROM assignments WHERE term != '' ORDER BY term"),
  rosterAdd: db.prepare(`INSERT INTO roster (term, org_defined_id, name, added_by_email) VALUES (?, ?, ?, ?)
    ON CONFLICT(term, org_defined_id) DO UPDATE SET name = CASE WHEN excluded.name = '' THEN roster.name ELSE excluded.name END`),
  rosterGet: db.prepare('SELECT * FROM roster WHERE id = ?'),
  rosterDelete: db.prepare('DELETE FROM roster WHERE id = ?'),
};

const json = (text, fallback) => { try { return text ? JSON.parse(text) : fallback; } catch { return fallback; } };

/* ---------- what a results row looks like in 'completion' mode ---------- */

/* Was the question attempted, all things considered? Unknown counts as attempted until a TA decides. */
const finalAttempt = (m) => (m.attempted_by_ta != null ? !!m.attempted_by_ta : m.attempted == null ? true : !!m.attempted);

/*
 * Add the policy fields to a results row. `raw` is the SQL row (it still has
 * the *_json columns); `questions` are the assignment's question rows.
 */
function decorate(view, raw, questions) {
  const a = q.assignment.get(raw.assignment_id);
  const mode = a?.grading_mode || 'tests';
  if (mode !== 'completion') return { ...view, mode };
  const marks = new Map(q.marks.all(raw.submission_id).map(m => [m.question_id, m]));
  const auto = criteria.fullDaysLate(raw.turned_in_at, a.due_at, config.courseTimeZone);
  const days = raw.late_days_override != null ? raw.late_days_override : auto;
  const pending = !!raw.is_missing && !!raw.late_excused;
  return {
    ...view,
    mode,
    is_missing: !!raw.is_missing,
    pending,
    late: { days, auto, override: raw.late_days_override, excused: !!raw.late_excused, penalty: raw.late_excused ? 0 : days * a.late_penalty },
    folders: json(raw.folders_json, []),
    review: json(raw.review_json, []),
    /* The "-N:" amounts written in the comment have to add up to the points taken off. */
    adds_up: view.score == null ? null : criteria.deductionsAddUp(view.feedback, a.points, view.score),
    questions: view.questions.map((x) => {
      const meta = questions.find(y => y.id === x.question_id) || {};
      const m = marks.get(x.question_id);
      return {
        ...x,
        kind: meta.kind || 'program', is_optional: !!meta.is_optional,
        graded: !!m,
        attempted: m ? finalAttempt(m) : null,
        attempted_auto: m?.attempted == null ? null : !!m.attempted,
        attempted_by_ta: m?.attempted_by_ta == null ? null : !!m.attempted_by_ta,
        correct: m?.correct == null ? null : !!m.correct,
        reason: m?.reason || '', note: m?.note || '',
        flags: json(m?.flags_json, []),
        run: json(m?.run_json, null),
      };
    }),
  };
}

/* ---------- the TA's calls ---------- */

function gradedSubmission(id) {
  const sub = q.submission.get(id);
  if (!sub) throw bad('not found', 404);
  const a = q.assignment.get(sub.assignment_id);
  if (a.grading_mode !== 'completion') throw bad('this assignment is graded by test cases, not by the lab policy');
  return { sub, a };
}

router.put('/submissions/:id/marks/:questionId', (req, res, next) => {
  try {
    const { sub } = gradedSubmission(req.params.id);
    const question = q.question.get(req.params.questionId);
    if (!question || question.assignment_id !== sub.assignment_id) throw bad('question not found', 404);
    const v = req.body?.attempted;
    if (![true, false, null].includes(v)) throw bad('attempted must be true, false or null');
    const done = q.setCall.run(v == null ? null : (v ? 1 : 0), sub.id, question.id);
    if (!done.changes) throw bad('grade this submission first', 409);
    const r = settleSubmission(sub.id);
    res.json({ submissionId: sub.id, score: r.score, review: r.review });
  } catch (e) { next(e); }
});

router.put('/submissions/:id/late', (req, res, next) => {
  try {
    const { sub } = gradedSubmission(req.params.id);
    const b = req.body || {};
    const excused = b.excused == null ? sub.late_excused : (b.excused ? 1 : 0);
    let days = sub.late_days_override;
    if ('days' in b) {
      if (b.days == null || b.days === '') days = null;
      else if (Number.isInteger(Number(b.days)) && Number(b.days) >= 0) days = Number(b.days);
      else throw bad('days must be a whole number of days, or null to use the computed value');
    }
    q.setLate.run(excused, days, sub.id);
    const r = settleSubmission(sub.id);
    if (!r) throw bad('grade this submission first', 409);
    res.json({ submissionId: sub.id, score: r.score, pending: r.pending, late: r.late });
  } catch (e) { next(e); }
});

router.put('/submissions/:id/confirm', (req, res, next) => {
  try {
    const { sub } = gradedSubmission(req.params.id);
    if (req.body?.confirmed === false) { q.unconfirm.run(sub.id); return res.json({ submissionId: sub.id, confirmed: false }); }
    if (!q.grade.get(sub.id)) throw bad(sub.is_missing ? 'this student is excused and has nothing to confirm yet' : 'grade this submission first', 409);
    q.confirm.run(req.user.email, sub.id);
    res.json({ submissionId: sub.id, confirmed: true, by: req.user.email });
  } catch (e) { next(e); }
});

/* Confirm everything that needs no decision; the rest stays for a TA to open. */
router.post('/assignments/:id/confirm-all', (req, res, next) => {
  try {
    const a = q.assignment.get(req.params.id);
    if (!a) throw bad('not found', 404);
    if (a.grading_mode !== 'completion') throw bad('this assignment is graded by test cases, not by the lab policy');
    let confirmed = 0; let needReview = 0; let notGraded = 0;
    db.transaction(() => {
      for (const r of q.rows.all(a.id)) {
        if (r.confirmed_at) continue;
        if (r.score == null) { if (!(r.is_missing && r.late_excused)) notGraded++; continue; }
        if (json(r.review_json, []).length) { needReview++; continue; }
        q.confirm.run(req.user.email, r.id);
        confirmed++;
      }
    })();
    res.json({ confirmed, needReview, notGraded });
  } catch (e) { next(e); }
});

/* ---------- gradebook: what the hand-made spreadsheet had ---------- */

const lastName = (name) => String(name || '').trim().split(/\s+/).slice(-1)[0].toLowerCase();

/*
 * Student, when it came in, one column per question (0 or −2), the late
 * columns, the total and the comment. Students with work come first by last
 * name, then the ones who handed in nothing, then anyone held as pending.
 * Nothing handed in is 0 by its own rule, not a sum of −2s, so those rows
 * leave the question columns empty.
 */
router.get('/assignments/:id/gradebook.csv', (req, res, next) => {
  try {
    const a = q.assignment.get(req.params.id);
    if (!a) throw bad('not found', 404);
    if (a.grading_mode !== 'completion') throw bad('this assignment is graded by test cases; use Export CSV');
    const questions = q.questions.all(a.id);
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Student', 'OrgDefinedId', 'Submitted', ...questions.map(criteria.labelOf),
      'Missing', 'Days Late', 'Late Excused', 'Late Penalty', 'Total', 'Out Of', 'Comment', 'Confirmed', 'Needs Review'];
    const group = (r) => (r.is_missing ? (r.late_excused ? 2 : 1) : 0);
    const rows = q.rows.all(a.id).sort((x, y) => group(x) - group(y) || lastName(x.student_name).localeCompare(lastName(y.student_name)) || String(x.student_name).localeCompare(String(y.student_name)));
    const lines = [header.map(esc).join(',')];
    for (const r of rows) {
      const marks = new Map(q.marks.all(r.id).map(m => [m.question_id, m]));
      const pending = r.is_missing && r.late_excused;
      const cells = questions.map((x) => {
        if (r.is_missing || !marks.size) return '';
        if (x.is_optional) return 0;
        const m = marks.get(x.id);
        return !m || finalAttempt(m) ? 0 : -a.question_penalty;
      });
      const off = cells.reduce((n, c) => n + (Number(c) || 0), 0);
      const auto = criteria.fullDaysLate(r.turned_in_at, a.due_at, config.courseTimeZone);
      const days = r.late_days_override != null ? r.late_days_override : auto;
      const when = r.turned_in_at ? criteria.fmtMoment(r.turned_in_at, config.courseTimeZone) : (r.is_missing ? 'no submission' : '');
      lines.push([
        r.student_name, r.org_defined_id || '', when, ...cells,
        r.is_missing || !marks.size ? '' : off, r.is_missing ? '' : days, r.late_excused ? 'Yes' : 'No', r.is_missing || r.late_excused ? 0 : -(days * a.late_penalty),
        pending ? 'pending' : (r.score ?? ''), a.points, r.feedback ?? '', r.confirmed_at ? 'Yes' : 'No', r.confirmed_at ? '' : (json(r.review_json, []).length || ''),
      ].map(esc).join(','));
    }
    res.setHeader('Content-Disposition', `attachment; filename="${a.title.replace(/[^\w.-]+/g, '_')}-gradebook.csv"`);
    res.type('text/csv').send(lines.join('\r\n') + '\r\n');
  } catch (e) { next(e); }
});

/* ---------- class list ---------- */

const rosterView = (term) => ({ term, students: q.roster.all(term), terms: q.terms.all().map(r => r.term) });

router.get('/roster', (req, res) => res.json(rosterView(String(req.query.term || ''))));

/* Body: { term, students: [{ orgDefinedId, name }] } or { term, text } with one "id, name" per line. */
router.post('/roster', (req, res, next) => {
  try {
    const b = req.body || {};
    const term = String(b.term || '').trim();
    if (!term) throw bad('term required');
    const students = Array.isArray(b.students) ? b.students : String(b.text || '').split(/\r?\n/).map((line) => {
      const m = line.match(/^\s*#?\s*(\d{3,})\s*[,;\t ]\s*(.*)$/);
      return m ? { orgDefinedId: m[1], name: m[2].trim() } : (line.trim() ? { bad: line.trim() } : null);
    }).filter(Boolean);
    const wrong = students.find(x => x.bad || !/^\d{3,}$/.test(String(x.orgDefinedId || '')));
    if (wrong) throw bad(`each student needs a Brightspace id and a name, like "100234, Ada Lovelace" (got "${wrong.bad ?? wrong.orgDefinedId ?? ''}")`);
    if (!students.length) throw bad('no students given');
    db.transaction(() => { for (const x of students) q.rosterAdd.run(term, String(x.orgDefinedId), String(x.name || '').trim(), req.user.email); })();
    if (b.assignmentId) syncMissing(Number(b.assignmentId));
    res.status(201).json(rosterView(term));
  } catch (e) { next(e); }
});

router.delete('/roster/:id', (req, res, next) => {
  try {
    const row = q.rosterGet.get(req.params.id);
    if (!row) throw bad('not found', 404);
    q.rosterDelete.run(row.id);
    if (req.query.assignmentId) syncMissing(Number(req.query.assignmentId));
    res.json(rosterView(row.term));
  } catch (e) { next(e); }
});

/* ---------- answer keys ---------- */

/* Run a key program so its output can be pasted in as the expected output. */
router.post('/run-key', async (req, res, next) => {
  try {
    const { source, ext = 'a', stdin = '' } = req.body || {};
    if (typeof source !== 'string' || !source.trim()) throw bad('source required');
    if (Buffer.byteLength(source) > config.maxCodeBytes) throw bad('source too large', 413);
    if (!criteria.RUNNABLE.has(ext)) throw bad('ext must be a, bin or hex');
    const r = await runTestCase(source, String(stdin), { ext });
    res.json({ stdout: r.stdout, error: r.error, phase: r.phase, line: r.line, timedOut: r.timedOut, inputExhausted: r.inputExhausted });
  } catch (e) { next(e); }
});

module.exports = { router, decorate };
