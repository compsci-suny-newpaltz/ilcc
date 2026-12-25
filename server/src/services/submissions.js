/*
 * submissions.js — store a submission and its files (shared by the TA import
 * routes and the student self-submit route).
 *
 * Invariants kept here so every writer agrees:
 *   • at most ONE file per (submission, question) — extras become attachments
 *   • submissions.source mirrors the first mapped .a (legacy readers + /source)
 *   • replacing files drops stale results; the row goes back to 'pending'
 *     and has to be confirmed again
 *   • the same work handed over again (the same zip uploaded twice) changes
 *     nothing: results, grade and confirmation stay
 *   • a TA's own calls (late excused, attempted or not, which question a
 *     file answers) survive a re-import
 */
const crypto = require('crypto');
const db = require('../db');

const q = {
  questions: db.prepare('SELECT id, number, title FROM questions WHERE assignment_id = ? ORDER BY ordinal, number, id'),
  upsert: db.prepare(`INSERT INTO submissions (assignment_id, student_email, student_name, org_defined_id, source)
    VALUES (@assignment_id, @student_email, @student_name, @org_defined_id, @source)
    ON CONFLICT(assignment_id, student_email) DO UPDATE SET
      student_name = CASE WHEN excluded.student_name = '' THEN submissions.student_name ELSE excluded.student_name END,
      org_defined_id = COALESCE(excluded.org_defined_id, submissions.org_defined_id),
      source = excluded.source, submitted_at = datetime('now'), status = 'pending'`),
  byKey: db.prepare('SELECT id, turned_in_at, folders_json, student_comment, is_missing FROM submissions WHERE assignment_id = ? AND student_email = ?'),
  stored: db.prepare(`SELECT f.name, f.question_id, f.is_text, f.content_text, f.content_blob, f.mapped_by, qq.number AS question_number
    FROM submission_files f LEFT JOIN questions qq ON qq.id = f.question_id WHERE f.submission_id = ?`),
  /* What Brightspace said about it. The row is real work again (not a class-list placeholder). */
  setMeta: db.prepare(`UPDATE submissions SET turned_in_at = @turned_in_at, folders_json = @folders_json, student_comment = @student_comment,
    is_missing = 0, review_json = '[]', confirmed_at = NULL, confirmed_by_email = NULL WHERE id = @id`),
  questionMeta: db.prepare('SELECT id, number, title, kind, patterns FROM questions WHERE assignment_id = ? ORDER BY ordinal, number, id'),
  deleteFiles: db.prepare('DELETE FROM submission_files WHERE submission_id = ?'),
  deleteResults: db.prepare('DELETE FROM results WHERE submission_id = ?'),
  insertFile: db.prepare(`INSERT INTO submission_files
    (submission_id, question_id, name, ext, mime, size, is_text, content_text, content_blob, submitted_at, mapped_by)
    VALUES (@submission_id, @question_id, @name, @ext, @mime, @size, @is_text, @content_text, @content_blob, @submitted_at, @mapped_by)`),
  files: db.prepare(`SELECT f.id, f.name, f.ext, f.mime, f.size, f.is_text, f.question_id, qq.number AS question_number, f.submitted_at, f.mapped_by
    FROM submission_files f LEFT JOIN questions qq ON qq.id = f.question_id
    WHERE f.submission_id = ? ORDER BY f.question_id IS NULL, qq.number, f.name`),
};

const extOf = (name) => (String(name).match(/\.([A-Za-z0-9]+)$/)?.[1] || '').toLowerCase();

/* questionId for a number, or null when the assignment has no such question. */
function questionIdFor(questions, number) {
  if (number == null) return null;
  return questions.find(x => x.number === Number(number))?.id ?? null;
}

/*
 * Normalise a caller-supplied file into a submission_files row (minus submission_id).
 * Accepts { name, questionId?, content? (string) | blob? (Buffer), ext?, mime?, isText?, submittedAt?, mappedBy? }.
 */
function toFileRow(f) {
  const ext = f.ext ?? extOf(f.name);
  const isText = f.isText ?? (typeof f.content === 'string');
  const content = isText ? String(f.content ?? '') : null;
  const blob = isText ? null : (Buffer.isBuffer(f.blob) ? f.blob : Buffer.alloc(0));
  return {
    question_id: f.questionId ?? null,
    name: String(f.name || 'file'), ext,
    mime: f.mime || (isText ? 'text/plain' : 'application/octet-stream'),
    size: f.size ?? (isText ? Buffer.byteLength(content) : blob.length),
    is_text: isText ? 1 : 0, content_text: content, content_blob: blob,
    submitted_at: f.submittedAt ?? null,
    mapped_by: f.mappedBy || 'auto',
  };
}

/*
 * storeSubmission({ assignmentId, email, name, orgDefinedId, turnedInAt, folders, comment }, files) → { id, files, unchanged? }
 * files: see toFileRow. Replaces any previous files for that student+assignment,
 * unless they are exactly what is already stored (then unchanged: true).
 * turnedInAt is when the student handed the work in (null when unknown),
 * folders the Brightspace folders it came from, comment what they typed there.
 */
/* The same file: its name and what is in it. */
const sameFile = (r) => {
  const body = r.is_text ? String(r.content_text ?? '') : (r.content_blob ?? Buffer.alloc(0));
  return `${r.name}|${r.is_text ? 1 : 0}|${crypto.createHash('sha1').update(body).digest('hex')}`;
};
/* One line per file: the file, and which question it answers. */
const fingerprint = (rows) => rows.map((r) => `${sameFile(r)}|${r.question_id ?? ''}`).sort().join('\n');

const storeSubmission = db.transaction(({ assignmentId, email, name = '', orgDefinedId = null, turnedInAt = null, folders = null, comment = '' }, files) => {
  const had = q.byKey.get(assignmentId, email);
  const old = had ? q.stored.all(had.id) : [];
  /* Where a TA said which question a file answers (or that it answers none), that still holds for the same file. */
  const byTa = new Map(old.filter(o => o.mapped_by === 'ta').map(o => [sameFile(o), o.question_id]));
  const incoming = files.map(toFileRow).map(r => (
    r.mapped_by !== 'ta' && byTa.has(sameFile(r)) ? { ...r, question_id: byTa.get(sameFile(r)), mapped_by: 'ta' } : r));
  /* One file per question: a TA's choice first, then the rest in order; a second claim becomes an attachment. */
  const seen = new Set();
  const claim = (r) => {
    if (r.question_id == null) return r;
    if (seen.has(r.question_id)) return { ...r, question_id: null };
    seen.add(r.question_id);
    return r;
  };
  const settled = new Map(incoming.filter(r => r.mapped_by === 'ta').map(r => [r, claim(r)]));
  const rows = incoming.map(r => settled.get(r) ?? claim(r));
  const first = rows.find(r => r.question_id != null && r.ext === 'a') || rows.find(r => r.question_id != null && r.is_text);
  const foldersJson = folders ? JSON.stringify(folders) : null;
  if (had && !had.is_missing && had.turned_in_at === turnedInAt && had.folders_json === foldersJson
      && had.student_comment === String(comment || '') && fingerprint(old) === fingerprint(rows)) {
    return { id: had.id, files: q.files.all(had.id), unchanged: true };
  }
  q.upsert.run({ assignment_id: assignmentId, student_email: email, student_name: name, org_defined_id: orgDefinedId, source: first?.content_text ?? '' });
  const { id } = q.byKey.get(assignmentId, email);
  q.setMeta.run({ id, turned_in_at: turnedInAt, folders_json: foldersJson, student_comment: String(comment || '') });
  q.deleteResults.run(id);
  q.deleteFiles.run(id);
  for (const r of rows) q.insertFile.run({ ...r, submission_id: id });
  return { id, files: q.files.all(id) };
});

/*
 * What a TA already decided about a student's files in this assignment:
 * Map(file key → question number, or null for "answers no question").
 * fileKey(f) gives the key of a file about to be stored (see toFileRow).
 */
function taDecisions(assignmentId, email) {
  const had = q.byKey.get(assignmentId, email);
  if (!had) return new Map();
  return new Map(q.stored.all(had.id).filter(o => o.mapped_by === 'ta').map(o => [sameFile(o), o.question_number ?? null]));
}
const fileKey = (f) => sameFile(toFileRow(f));

module.exports = {
  storeSubmission, questionIdFor, extOf, taDecisions, fileKey,
  questionsFor: (assignmentId) => q.questions.all(assignmentId),
  /* With what is needed to match file names to questions. */
  questionsForMatching: (assignmentId) => q.questionMeta.all(assignmentId),
  filesFor: (id) => q.files.all(id),
};
