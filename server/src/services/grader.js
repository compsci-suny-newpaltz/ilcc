/*
 * grader.js — run a program against test cases and score it.
 *
 * Wraps runner.js (the same assemble/execute path the editor uses) rather
 * than shelling out to lcc, so students are graded by exactly what they
 * tested against in the browser.
 *
 * NOTE on timeouts: the interpreter yields between steps (handleSteps is
 * async), so setTimeout can interrupt a runaway program and the session
 * is cleaned up. A fully synchronous busy loop inside one instruction is
 * not possible in this ISA, so this is sufficient without worker threads.
 */
const AdmZip = require('adm-zip');
const db     = require('../db');
const config = require('../config');
const logger = require('../logger');
const { createRunSession } = require('./runner');
const criteria = require('./criteria');
const { questionNumber } = require('./submissions-zip');

/* Trailing-whitespace-per-line and CRLF tolerant compare. */
function normalize(s) {
  return String(s ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(l => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

/* Line-level diff: [{ line, expected, actual }] for mismatched lines only. */
function computeDiff(expected, actual) {
  const e = normalize(expected).split('\n');
  const a = normalize(actual).split('\n');
  const n = Math.max(e.length, a.length);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (e[i] !== a[i]) out.push({ line: i + 1, expected: e[i] ?? null, actual: a[i] ?? null });
  }
  return out;
}

/**
 * runTestCase(source, stdinText, { ext }) → { stdout, error, runtimeMs, timedOut, phase, line }
 * stdin lines are fed one per input request; when exhausted, an empty line
 * is supplied once and then the run is aborted with error 'input_exhausted'.
 * ext is 'a' (default), 'bin' or 'hex'. phase says where an error happened:
 * 'assemble' (the program never ran) or 'run'.
 */
function runTestCase(source, stdinText = '', { timeoutMs = config.graderTimeoutMs, ext = 'a' } = {}) {
  return new Promise((resolve) => {
    const lines = String(stdinText ?? '').replace(/\r\n?/g, '\n').split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    let stdout = '';
    let done = false;
    let exhausted = false;
    const t0 = Date.now();
    let session = null;

    const finish = (extra) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { session?.cleanup(); } catch { /* ignore */ }
      resolve({ stdout, runtimeMs: Date.now() - t0, timedOut: false, error: null, inputExhausted: false, phase: null, line: null, ...extra });
    };

    const timer = setTimeout(() => finish({ timedOut: true, phase: 'run', error: `timed out after ${timeoutMs} ms` }), timeoutMs);

    session = createRunSession(source, {
      onOutput: (t) => { stdout += t; },
      onInputRequest: () => {
        if (lines.length) {
          session.provideInput(lines.shift());
        } else if (!exhausted) {
          exhausted = true;
          session.provideInput('');
        } else {
          /* Program wants more input than the test case provides. That's the
             program's behaviour, not a grading failure: stop here and compare
             whatever it printed so far. inputExhausted is surfaced for the
             TA's diff view. */
          finish({ inputExhausted: true });
        }
      },
      onDone:  () => finish({}),
      onError: (m, detail = {}) => finish({ error: m, phase: detail.phase || 'run', line: detail.line ?? null }),
    }, { echoInput: false, ext });

    if (!session) return; // assembly error already routed through onError → finish
    session.start();
  });
}

const q = {
  submission: db.prepare('SELECT * FROM submissions WHERE id = ?'),
  assignment: db.prepare('SELECT * FROM assignments WHERE id = ?'),
  questions:  db.prepare('SELECT * FROM questions WHERE assignment_id = ? ORDER BY ordinal, number, id'),
  testCases:  db.prepare('SELECT * FROM test_cases WHERE question_id = ? ORDER BY ordinal, id'),
  /* Test cases with no question (pre-002 rows that somehow escaped the backfill). */
  orphanCases: db.prepare('SELECT * FROM test_cases WHERE assignment_id = ? AND question_id IS NULL ORDER BY ordinal, id'),
  mappedFile: db.prepare('SELECT id, ext, is_text, content_text FROM submission_files WHERE submission_id = ? AND question_id = ? ORDER BY id LIMIT 1'),
  files: db.prepare('SELECT id, question_id, name, ext, is_text, size, content_text, content_blob, mapped_by FROM submission_files WHERE submission_id = ? ORDER BY id'),
  fileNames: db.prepare('SELECT id, question_id, name, ext, mapped_by FROM submission_files WHERE submission_id = ? ORDER BY name'),
  upsertResult: db.prepare(`INSERT INTO results (submission_id, test_case_id, file_id, actual_stdout, passed, diff_json, runtime_ms, error)
    VALUES (@submission_id, @test_case_id, @file_id, @actual_stdout, @passed, @diff_json, @runtime_ms, @error)
    ON CONFLICT(submission_id, test_case_id) DO UPDATE SET
      file_id = excluded.file_id, actual_stdout = excluded.actual_stdout, passed = excluded.passed, diff_json = excluded.diff_json,
      runtime_ms = excluded.runtime_ms, error = excluded.error`),
  grade: db.prepare('SELECT * FROM grades WHERE submission_id = ?'),
  upsertGrade: db.prepare(`INSERT INTO grades (submission_id, score, max_score, feedback, graded_by_email)
    VALUES (?, ?, ?, '', 'autograder')
    ON CONFLICT(submission_id) DO UPDATE SET score = excluded.score, max_score = excluded.max_score,
      graded_by_email = 'autograder', graded_at = datetime('now')`),
  putGrade: db.prepare(`INSERT INTO grades (submission_id, score, max_score, feedback, graded_by_email, draft_score, draft_feedback)
    VALUES (@submission_id, @score, @max_score, @feedback, @graded_by_email, @draft_score, @draft_feedback)
    ON CONFLICT(submission_id) DO UPDATE SET score = excluded.score, max_score = excluded.max_score, feedback = excluded.feedback,
      graded_by_email = excluded.graded_by_email, draft_score = excluded.draft_score, draft_feedback = excluded.draft_feedback,
      graded_at = datetime('now')`),
  deleteGrade: db.prepare('DELETE FROM grades WHERE submission_id = ?'),
  setStatus: db.prepare('UPDATE submissions SET status = ? WHERE id = ?'),
  setReview: db.prepare('UPDATE submissions SET review_json = ? WHERE id = ?'),
  unconfirm: db.prepare('UPDATE submissions SET confirmed_at = NULL, confirmed_by_email = NULL WHERE id = ?'),
  marks: db.prepare('SELECT * FROM question_marks WHERE submission_id = ?'),
  /* The TA's own call (attempted_by_ta) is never touched by a re-grade. */
  upsertMark: db.prepare(`INSERT INTO question_marks (submission_id, question_id, attempted, correct, reason, note, flags_json, run_json)
    VALUES (@submission_id, @question_id, @attempted, @correct, @reason, @note, @flags_json, @run_json)
    ON CONFLICT(submission_id, question_id) DO UPDATE SET attempted = excluded.attempted, correct = excluded.correct,
      reason = excluded.reason, note = excluded.note, flags_json = excluded.flags_json, run_json = excluded.run_json`),
  roster: db.prepare('SELECT org_defined_id, name FROM roster WHERE term = ? ORDER BY name, org_defined_id'),
  subsOf: db.prepare('SELECT id, org_defined_id, is_missing FROM submissions WHERE assignment_id = ?'),
  insertMissing: db.prepare(`INSERT OR IGNORE INTO submissions (assignment_id, student_email, student_name, org_defined_id, source, is_missing)
    VALUES (?, ?, ?, ?, '', 1)`),
  deleteSubmission: db.prepare('DELETE FROM submissions WHERE id = ?'),
};

const NO_FILE = 'no file mapped to this question';
const canRun = (f) => !!f.is_text && criteria.RUNNABLE.has(f.ext || 'a');
const notRunnable = (f) => (canRun(f) ? null : `mapped file is .${f.ext || '?'} — only .a, .bin and .hex files can be run (grade this question manually)`);
const NOT_RUN = { stdout: '', runtimeMs: 0, timedOut: false, inputExhausted: false, phase: null, line: null };

/* Run one test case against a mapped file, store the row, and report it. */
async function runCase(sub, question, file, tc, skip) {
  const r = skip ? { ...NOT_RUN, error: skip } : await runTestCase(file.content_text ?? '', tc.stdin, { ext: file.ext || 'a' });
  const passed = !skip && !r.error && !r.timedOut && normalize(r.stdout) === normalize(tc.expected_stdout);
  const diff = passed ? [] : computeDiff(tc.expected_stdout, r.stdout);
  const error = r.error ?? (r.inputExhausted ? 'program requested more input than the test provides' : null);
  q.upsertResult.run({
    submission_id: sub.id, test_case_id: tc.id, file_id: file?.id ?? null, actual_stdout: r.stdout, passed: passed ? 1 : 0,
    diff_json: JSON.stringify(diff), runtime_ms: r.runtimeMs, error,
  });
  return {
    run: r, passed, diff,
    result: { testCaseId: tc.id, questionId: question?.id ?? null, questionNumber: question?.number ?? null, fileId: file?.id ?? null,
      name: tc.name, passed, weight: tc.weight, runtimeMs: r.runtimeMs, error, diff },
  };
}

/* ---------- 'tests' mode: score = weights of the passed test cases ---------- */

/*
 * Each question is graded with the submission_file mapped to it; a question
 * with no mapped file fails all of its cases with a clear error rather than
 * being skipped, so max_score is the same for every student regardless of
 * what they uploaded.
 */
async function gradeByTests(sub) {
  /* [{ question, file, cases }] — orphan cases (no question) fall back to submissions.source. */
  const units = q.questions.all(sub.assignment_id).map(question => ({
    question, file: q.mappedFile.get(sub.id, question.id) ?? null, cases: q.testCases.all(question.id),
  }));
  const orphans = q.orphanCases.all(sub.assignment_id);
  if (orphans.length) units.push({ question: null, file: { id: null, ext: 'a', is_text: 1, content_text: sub.source }, cases: orphans });

  let score = 0, max = 0, anyError = false, nCases = 0;
  const results = [];
  for (const { question, file, cases } of units) {
    for (const tc of cases) {
      nCases++;
      max += tc.weight;
      const c = await runCase(sub, question, file, tc, file ? notRunnable(file) : NO_FILE);
      /* A program that does not assemble never ran: say so instead of showing it as graded. */
      if (c.run.phase === 'assemble') anyError = true;
      if (c.passed) score += tc.weight;
      results.push(c.result);
    }
  }

  /* Don't clobber a manual grade. */
  const existing = q.grade.get(sub.id);
  if (!existing || existing.graded_by_email === 'autograder') q.upsertGrade.run(sub.id, score, max);
  q.setStatus.run(anyError ? 'error' : 'graded', sub.id);

  logger.info({ submissionId: sub.id, score, max, cases: nCases }, 'graded');
  return { submissionId: sub.id, score, maxScore: max, results };
}

/* ---------- 'completion' mode: the lab policy (see criteria.js) ---------- */

const DOCUMENTS = new Set(['pdf', 'docx', 'doc', 'rtf', 'odt', 'pages', 'png', 'jpg', 'jpeg', 'gif', 'heic', 'webp']);

/* Plain text of a .docx (it is a zip with word/document.xml inside). */
function docxText(blob) {
  try {
    const xml = new AdmZip(blob).readAsText('word/document.xml');
    if (!xml) return null;
    return xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  } catch { return null; }
}

/*
 * What the grader can read of each file: { id, name, ext, readable, text, setAside } — or null for files that
 * are not documents. setAside: a TA said this file answers no question, so its name proves nothing.
 */
function asDocument(f) {
  const setAside = f.mapped_by === 'ta' && f.question_id == null;
  if (f.is_text) return { id: f.id, name: f.name, ext: f.ext, readable: true, text: f.content_text ?? '', setAside };
  if (f.ext === 'docx') {
    const text = f.content_blob ? docxText(f.content_blob) : null;
    return { id: f.id, name: f.name, ext: f.ext, readable: text != null, text: text ?? '', setAside };
  }
  return DOCUMENTS.has(f.ext) ? { id: f.id, name: f.name, ext: f.ext, readable: false, text: '', setAside } : null;
}

const clipText = (t, n = 4000) => (String(t ?? '').length > n ? `${String(t).slice(0, n)}\n…` : String(t ?? ''));

async function gradeByPolicy(sub, a) {
  if (sub.is_missing) { const r = settleSubmission(sub.id); return { submissionId: sub.id, score: r?.score ?? null, maxScore: a.points, results: [] }; }

  const questions = q.questions.all(a.id);
  const files = q.files.all(sub.id);
  const docs = files.map(asDocument).filter(Boolean);
  /* Files nobody claimed that name a problem this lab does not have ("c0404.a"). */
  const { strays } = criteria.assignFiles(
    files.filter(f => f.question_id == null).map(f => ({ name: f.name, ext: f.ext, questionNumber: questionNumber(f.name) })), questions);
  const usedStrays = new Set();
  const seen = [];        // programs already counted, to spot the same file handed in for two questions
  const results = [];

  for (const question of questions) {
    const label = criteria.labelOf(question);
    const rank = (f) => { const i = ['a', 'bin', 'hex'].indexOf(f.ext); return i < 0 ? 9 : i; };
    const file = files.filter(f => f.question_id === question.id).sort((x, y) => rank(x) - rank(y) || x.id - y.id)[0] ?? null;
    const ev = criteria.evidence(question, file, docs.filter(d => d.id !== file?.id));
    const cases = q.testCases.all(question.id);
    const runnable = !!file && question.kind !== 'written' && canRun(file) && ev.attempted !== false;
    /* Optional work never costs points, so there is nothing for a TA to decide about it. */
    if (question.is_optional && ev.attempted == null) ev.attempted = false;
    const flags = ev.flags.filter(f => !(question.is_optional && f.decide));

    /* The same program handed in for two questions is a missing question. */
    if (runnable) {
      const twin = seen.find(x => criteria.sameProgram(x.text, file.content_text));
      if (twin) {
        ev.attempted = false; ev.note = '';
        ev.reason = `${file.name} is the same program as ${twin.label}`;
        flags.push({ code: 'duplicate', text: `${label}: ${file.name} is the same program as the one handed in for ${twin.label}` });
      } else seen.push({ label, text: file.content_text });
    }
    const run = runnable && ev.attempted !== false;

    const runs = [];
    let runJson = null;
    for (const tc of cases) {
      const c = await runCase(sub, question, file, tc, run ? null : (file ? (notRunnable(file) ?? 'not run: this file does not count as an attempt') : NO_FILE));
      if (run) runs.push({ name: tc.name, passed: c.passed, error: c.run.error, phase: c.run.phase, line: c.run.line, timedOut: c.run.timedOut, inputExhausted: c.run.inputExhausted, diff: c.diff });
      results.push(c.result);
    }
    if (run && !cases.length) {
      /* No expected output to compare with: still run it, so the TA sees what it does. */
      const r = await runTestCase(file.content_text ?? '', '', { ext: file.ext || 'a' });
      runJson = { stdout: clipText(r.stdout), error: r.error, phase: r.phase, line: r.line, inputExhausted: r.inputExhausted, runtimeMs: r.runtimeMs };
      runs.push({ name: '', passed: !r.error && !r.timedOut, error: r.error, phase: r.phase, line: r.line, timedOut: r.timedOut, inputExhausted: r.inputExhausted, diff: [] });
    }
    const wrong = runs.length ? criteria.runNote(label, runs, cases.length > 0) : '';
    const note = [ev.note, wrong].filter(Boolean).join('; ');
    const correct = !runs.length ? null : cases.length ? (runs.every(r => r.passed) ? 1 : 0) : (runs[0].passed ? null : 0);

    if (run && question.key_text) {
      const m = criteria.keyMatch(file.content_text, question.key_text);
      if (m) flags.push({ code: 'key_match', text: `${label}: ${file.name} matches the answer key (${m.same} of its ${m.total} lines are identical)` });
    }
    if (ev.attempted === false && !file) {
      const s = criteria.strayFor(question, strays, usedStrays);
      if (s) {
        usedStrays.add(s.name);
        ev.reason = `${s.name} was submitted instead`;
        flags.push({ code: 'wrong_problem', file: s.name, text: `${label} is missing, and ${s.name} was submitted, which is not part of this lab` });
      }
    }

    q.upsertMark.run({
      submission_id: sub.id, question_id: question.id,
      attempted: ev.attempted == null ? null : (ev.attempted ? 1 : 0), correct,
      reason: ev.reason, note, flags_json: JSON.stringify(flags), run_json: runJson ? JSON.stringify(runJson) : null,
    });
  }

  const r = settleSubmission(sub.id);
  logger.info({ submissionId: sub.id, score: r.score, max: r.max, review: r.review.length }, 'graded by policy');
  return { submissionId: sub.id, score: r.score, maxScore: r.max, pending: r.pending, review: r.review, results };
}

/*
 * Turn the stored per-question marks into the score, the drafted comment and
 * the list of review cases. No program is run, so this is also what happens
 * after a TA changes a call (attempted or not, late days, excused).
 *
 * The autograder's own result is always stored as the draft. The grade the
 * student gets follows it, except where a TA typed something else: an edited
 * score or an edited comment stays as the TA wrote it.
 */
function settleSubmission(submissionId) {
  const sub = q.submission.get(submissionId);
  if (!sub) throw Object.assign(new Error('submission not found'), { status: 404 });
  const a = q.assignment.get(sub.assignment_id);
  const marks = new Map(q.marks.all(sub.id).map(m => [m.question_id, { ...m, flags: JSON.parse(m.flags_json || '[]') }]));
  if (!sub.is_missing && !marks.size) return null;            // not graded yet: nothing to settle

  const files = q.fileNames.all(sub.id);
  const questions = q.questions.all(a.id);
  const extra = [];
  const names = (list) => `${list.slice(0, 6).join(', ')}${list.length > 6 ? ' …' : ''}`;
  if (!sub.is_missing && files.length && !files.some(f => f.question_id != null)) {
    /* Only where it cost a question: not when the answers were found inside the documents anyway, the TA has
       already decided, or the question has its own case that names the files ("may be in lab13.pdf"). */
    const settled = (x) => { const m = marks.get(x.id); return !!m && (m.attempted_by_ta != null || m.attempted === 1 || m.flags.some(f => f.decide)); };
    if (questions.some(x => !x.is_optional && !settled(x))) {
      extra.push({ code: 'nothing_matched', text: `None of the ${files.length} file${files.length === 1 ? '' : 's'} could be matched to a question: ${names(files.map(f => f.name))}` });
    }
  } else if (!sub.is_missing) {
    const told = new Set([...marks.values()].flatMap(m => m.flags.map(f => f.file).filter(Boolean)));
    const loose = files.filter(f => f.question_id == null && f.mapped_by !== 'ta' && criteria.RUNNABLE.has(f.ext) && !told.has(f.name));
    const open = questions.filter(x => x.kind !== 'written' && !x.is_optional && !files.some(f => f.question_id === x.id));
    /* Numbered like a question this lab does not have: "function3.a" where the lab has Q1 and Q2. */
    const offLab = loose.filter(f => { const n = questionNumber(f.name); return n != null && !criteria.bookIds(criteria.stem(f.name)).length && !criteria.numbered({ ...f, questionNumber: n }, questions).length; });
    /* Files that got their question from a bare number in the name, which is only as good as the student's numbering. */
    const byNumber = files.filter(f => f.question_id != null && f.mapped_by === 'auto' && !criteria.namedFor(f.name, questions.find(x => x.id === f.question_id) || {}));
    if (loose.length && open.length) {
      /* A program nobody could place, while a question has no program: probably that question under another name. */
      extra.push({ code: 'unmatched_file', text: `${names(loose.map(f => f.name))} ${loose.length === 1 ? 'is' : 'are'} not matched to a question, and ${names(open.map(criteria.labelOf))} ${open.length === 1 ? 'has' : 'have'} no file. Use "Map to" if ${loose.length === 1 ? 'it answers' : 'they answer'} one of them` });
    } else if (offLab.length && byNumber.length) {
      /* Then the numbers in this student's file names may not be the lab's question numbers at all. */
      extra.push({ code: 'other_numbering', text: `${names(offLab.map(f => f.name))} ${offLab.length === 1 ? 'has' : 'have'} a number this lab does not use, so the numbers in this student's file names may not be question numbers. Check that ${names(byNumber.map(f => f.name))} ${byNumber.length === 1 ? 'answers the question it was' : 'answer the questions they were'} matched to` });
    }
  }
  const r = criteria.settle({
    assignment: a,
    submission: { ...sub, folders: JSON.parse(sub.folders_json || '[]') },
    questions: questions.map(x => ({ ...x, mark: marks.get(x.id) })),
    extra, timeZone: config.courseTimeZone,
  });

  const prev = q.grade.get(sub.id);
  db.transaction(() => {
    q.setReview.run(JSON.stringify(r.review), sub.id);
    if (r.pending) {
      /* Excused, nothing handed in yet: no grade at all rather than a 0. */
      q.deleteGrade.run(sub.id);
      q.setStatus.run('pending', sub.id);
      if (prev) q.unconfirm.run(sub.id);
      return;
    }
    let score = r.score; let feedback = r.comment; let by = 'autograder';
    if (prev && prev.graded_by_email !== 'autograder') {
      const keepScore = prev.draft_score == null || prev.score !== prev.draft_score;
      const keepText = prev.draft_feedback == null || prev.feedback !== prev.draft_feedback;
      if (keepScore) score = prev.score;
      if (keepText) feedback = prev.feedback;
      if (keepScore || keepText) by = prev.graded_by_email;
    }
    q.putGrade.run({ submission_id: sub.id, score, max_score: r.max, feedback, graded_by_email: by, draft_score: r.score, draft_feedback: r.comment });
    q.setStatus.run('graded', sub.id);
    /* A grade that changed after it was confirmed has to be confirmed again. */
    if (!prev || prev.score !== score || prev.feedback !== feedback) q.unconfirm.run(sub.id);
  })();
  return r;
}

/*
 * Give every student on the class list a row: someone who handed in nothing
 * gets a submission marked is_missing (score 0 with the standard comment).
 * Only once a Brightspace zip has been imported — before that, "missing"
 * would mean everybody.
 */
function syncMissing(assignmentId) {
  const a = q.assignment.get(assignmentId);
  if (!a || a.grading_mode !== 'completion') return { added: 0, removed: 0 };
  const subs = q.subsOf.all(a.id);
  if (!subs.some(s => s.org_defined_id && !s.is_missing)) return { added: 0, removed: 0 };
  const roster = q.roster.all(a.term);
  const have = new Set(subs.map(s => s.org_defined_id).filter(Boolean));
  const listed = new Set(roster.map(r => r.org_defined_id));
  let added = 0; let removed = 0;
  db.transaction(() => {
    for (const r of roster) {
      if (have.has(r.org_defined_id)) continue;
      added += q.insertMissing.run(a.id, `${r.org_defined_id}@import`, r.name, r.org_defined_id).changes;
    }
    for (const s of subs) if (s.is_missing && !listed.has(s.org_defined_id)) { q.deleteSubmission.run(s.id); removed++; }
  })();
  for (const s of q.subsOf.all(a.id)) if (s.is_missing) settleSubmission(s.id);
  return { added, removed };
}

async function gradeSubmission(submissionId) {
  const sub = q.submission.get(submissionId);
  if (!sub) throw Object.assign(new Error('submission not found'), { status: 404 });
  const a = q.assignment.get(sub.assignment_id);
  return a.grading_mode === 'completion' ? gradeByPolicy(sub, a) : gradeByTests(sub);
}

/* onlyNew: leave alone what is already graded and grade the work that came in (or changed) since. */
async function gradeAssignment(assignmentId, { concurrency = 2, onlyNew = false } = {}) {
  syncMissing(assignmentId);
  const ids = db.prepare(`SELECT id FROM submissions WHERE assignment_id = ?${onlyNew ? " AND status IN ('pending', 'error')" : ''}`).all(assignmentId).map(r => r.id);
  let graded = 0, errors = 0, i = 0;
  const worker = async () => {
    while (i < ids.length) {
      const id = ids[i++];
      try { await gradeSubmission(id); graded++; }
      catch (e) { errors++; logger.warn({ err: e, id }, 'grade failed'); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
  return { graded, errors, total: ids.length };
}

module.exports = { normalize, computeDiff, runTestCase, gradeSubmission, gradeAssignment, settleSubmission, syncMissing };
