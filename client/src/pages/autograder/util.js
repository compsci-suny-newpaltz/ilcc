import { API } from '../../hooks/useMe';

/* The database writes UTC times without saying so ("2026-10-08 03:59:00"); read them as UTC, not as local time. */
export const asDate = (s) => new Date(typeof s === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(s) ? `${s.replace(' ', 'T')}Z` : s);
export const fmtDate = (s) => (s ? asDate(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const fmtScore = (score, max) => (score == null ? '—' : `${Number(score) % 1 ? Number(score).toFixed(1) : score}/${max ?? '?'}`);
export const exportUrl = (id) => `${API}/grader/assignments/${id}/export.csv`;
/* ISO/SQL timestamp → value for <input type="datetime-local"> (local time). */
export const toLocalInput = (s) => {
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
/* Full URL (incl. /ilcc base) for a submission file — used by <iframe>/<a href>. */
export const fileUrl = (submissionId, fileId) => `${API}/grader/submissions/${submissionId}/files/${fileId}`;
/* A submission's files for the drawer: mapped files first (by question number), then other .a files, then attachments by name. */
export const sortFiles = (files) => [...(files || [])].sort((x, y) => {
  const qx = x.question_number ?? 1e9; const qy = y.question_number ?? 1e9;
  if (qx !== qy) return qx - qy;
  const ax = x.ext === 'a' ? 0 : 1; const ay = y.ext === 'a' ? 0 : 1;
  return ax - ay || (x.name || '').localeCompare(y.name || '');
});
/* Extension of a file name, lowercase, no dot. */
export const extOf = (name) => { const m = /\.([^.]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; };

/* ---- lab policy ('completion' mode) ---- */

export const gradebookUrl = (id) => `${API}/grader/assignments/${id}/gradebook.csv`;
export const confirmedExportUrl = (id) => `${API}/grader/assignments/${id}/export.csv?confirmed=1`;

/* A time in the course's zone, the way the comments write it: "Oct 3, 12:15 AM" (zone: true adds "EDT"). */
export const fmtIn = (iso, timeZone, { zone = false } = {}) => {
  if (!iso) return '—';
  const d = asDate(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return d.toLocaleString('en-US', { timeZone: timeZone || undefined, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(zone ? { timeZoneName: 'short' } : {}) });
  } catch { return fmtDate(iso); }
};

/* "America/New_York" → "Eastern Time". */
export const zoneName = (timeZone) => {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName');
    return part?.value || timeZone;
  } catch { return timeZone; }
};

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* Short name of a question for chips and columns: its title when that is short ("c0401"), else "Q5". */
export const qLabel = (q) => { const t = (q.title || '').trim(); return t && t.length <= 9 ? t : `Q${q.number}`; };

/*
 * One question of one student under the lab policy:
 *   'missing'  no row was graded yet
 *   'right'    attempted and the output matched
 *   'wrong'    attempted, but the program is wrong or does not run   (full credit, goes into the comment)
 *   'done'     attempted, nothing to compare with
 *   'ask'      the autograder cannot tell — a TA decides
 *   'skipped'  not attempted (−2), or 'optional' when it costs nothing
 */
export const markState = (q) => {
  if (!q.graded) return 'missing';
  if (q.attempted_by_ta == null && q.attempted_auto == null && !q.is_optional) return 'ask';
  if (!q.attempted) return q.is_optional ? 'optional' : 'skipped';
  if (q.correct === true) return 'right';
  if (q.correct === false) return 'wrong';
  return 'done';
};
export const MARK_TEXT = {
  missing: 'not graded yet', right: 'attempted, output is right', wrong: 'attempted, see the note', done: 'attempted',
  ask: 'needs your call', skipped: 'not attempted', optional: 'optional, not done',
};

/* Where a student's row stands. */
export const rowState = (r) => {
  if (r.pending) return 'held';
  if (r.confirmed_at) return 'confirmed';
  if (r.score == null) return 'ungraded';
  return (r.review || []).length ? 'review' : 'draft';
};

/* The rows a TA has not settled yet and that carry an open case. */
export const needsCall = (r) => !r.confirmed_at && (r.review || []).length > 0;

/* What the header says about the rules of a lab. */
export const policyLine = (a) => {
  const due = a.due_at ? `due ${fmtIn(a.due_at, a.time_zone, { zone: true })}` : 'no due date, so nothing is late';
  return `${due} · ${a.points} points · −${a.question_penalty} per question not attempted · −${a.late_penalty} per full day late`;
};

/* Green / yellow / red the way the gradebook spreadsheet colours totals (11+ and 8-10 on a 15 scale). */
export const scoreTone = (score, max) => {
  if (score == null || !max) return '';
  const f = score / max;
  return f >= 11 / 15 ? 'good' : f >= 8 / 15 ? 'mid' : 'low';
};
