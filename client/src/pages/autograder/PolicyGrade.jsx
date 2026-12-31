/*
 * The grade page of a lab graded by the lab policy (attempt is credit):
 * the class summary with the cases that need a TA, the results table, and the
 * student drawer where a TA overrules the autograder, handles late work,
 * edits the drafted comment and confirms the grade.
 *
 * Nothing here decides a grade: the server applies the policy and sends the
 * score, the comment and the open cases; this file shows them and sends the
 * TA's calls back.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Check, CheckCheck, ChevronLeft, ChevronRight, Clipboard, Clock, MessageSquare,
  RefreshCw, RotateCcw, Save, Undo2, X,
} from 'lucide-react';
import ps from '../../components/Page.module.css';
import s from './autograder.module.css';
import { api } from '../../lib/api';
import { fmtDate, fmtIn, fmtScore, markState, MARK_TEXT, needsCall, plural, qLabel, rowState, scoreTone, sortFiles } from './util';
import { Case, FilesPane } from './parts';

const nameOf = (r) => r.student_name || r.student_email || `#${r.submission_id}`;
const CHIP = { right: s.chipPass, done: s.chipDone, wrong: s.chipWarn, ask: s.chipAsk, skipped: s.chipFail, optional: s.chipOpt, missing: s.chipNone };
const TONE = { good: s.toneGood, mid: s.toneMid, low: s.toneLow };
const toneOf = (r) => TONE[scoreTone(r.score, r.max_score)] || '';

function RowStatus({ r }) {
  if (r.status === 'error') return <span className={`${ps.badge} ${ps.badgeErr}`}>error</span>;
  const [text, cls] = {
    held: ['held, excused', ps.badgeWarn],
    confirmed: ['confirmed', ps.badgeOk],
    ungraded: ['not graded', ''],
    review: ['needs your call', s.badgeAsk],
    draft: ['draft', ''],
  }[rowState(r)];
  return <span className={`${ps.badge} ${cls}`}>{text}</span>;
}

function LateCell({ r }) {
  if (r.is_missing) return <span className={ps.muted}>—</span>;
  const { days = 0, excused, penalty, override } = r.late || {};
  if (!days) {
    if (excused) return <span className={`${ps.badge} ${ps.badgeOk}`}>excused</span>;
    return r.turned_in_at ? <span className={ps.muted}>on time</span> : <span className={ps.muted} title="No submission time is known, so lateness was not checked">unknown</span>;
  }
  const title = override != null ? 'Days late were set by a TA' : 'Whole 24-hour periods after the deadline';
  return excused
    ? <span className={`${ps.badge} ${ps.badgeOk}`} title={title}>{plural(days, 'day')}, excused</span>
    : <span className={`${ps.badge} ${ps.badgeWarn}`} title={title}>{plural(days, 'day')} · −{penalty}</span>;
}

/* ---------- class summary ---------- */

export function PolicySummary({ rows, onConfirmAll, busy, onOpen }) {
  const handedIn = rows.filter((r) => !r.is_missing);
  const absent = rows.filter((r) => r.is_missing && !r.pending);
  const held = rows.filter((r) => r.pending);
  const ungraded = handedIn.filter((r) => r.score == null);
  const review = rows.filter(needsCall);
  const confirmed = rows.filter((r) => r.confirmed_at);
  const ready = rows.filter((r) => !r.confirmed_at && r.score != null && !(r.review || []).length);
  const gradable = rows.length - held.length;

  if (!rows.length) return null;
  return (
    <div className={`${ps.card} ${s.summary}`}>
      <div className={s.stats}>
        <div className={s.stat}><b>{handedIn.length}</b><span>handed in</span></div>
        <div className={s.stat}><b>{absent.length}</b><span>nothing handed in</span></div>
        {held.length > 0 && <div className={s.stat}><b>{held.length}</b><span>held, excused</span></div>}
        {ungraded.length > 0 && <div className={s.stat}><b>{ungraded.length}</b><span>not graded yet</span></div>}
        <div className={`${s.stat} ${review.length ? s.statAsk : ''}`}><b>{review.length}</b><span>need your call</span></div>
        <div className={`${s.stat} ${confirmed.length === gradable && gradable ? s.statOk : ''}`}><b>{confirmed.length}/{gradable}</b><span>confirmed</span></div>
        <div className={s.statAct}>
          <button className={ps.btnPrimary} onClick={onConfirmAll} disabled={!!busy || ready.length === 0}
            title="Confirms every draft that has no open case. The others stay for you to open.">
            {busy === 'confirmAll' ? <span className={ps.spinner} /> : <CheckCheck size={14} />}{' '}
            {ready.length ? `Confirm the ${ready.length} that need${ready.length === 1 ? 's' : ''} no decision`
              : review.length ? 'The rest need your call' : ungraded.length ? 'Nothing graded yet' : 'All confirmed'}
          </button>
          <span className={`${ps.small} ${ps.muted}`}>Nothing here is sent to students: they get their grade when you enter it in Brightspace.</span>
        </div>
      </div>

      {review.length > 0 && (
        <details className={s.reviewBox} open>
          <summary>Needs your call <span className={ps.muted}>({plural(review.length, 'student')})</span></summary>
          <ul className={s.reviewList}>
            {review.map((r) => (
              <li key={r.submission_id}>
                <button type="button" className={s.linkBtn} onClick={() => onOpen(r.submission_id)}>{nameOf(r)}</button>
                <span className={`${s.score} ${toneOf(r)}`}>{fmtScore(r.score, r.max_score)}</span>
                <ul>{r.review.map((c, i) => <li key={i} className={c.decide ? s.decide : ''}>{c.text}</li>)}</ul>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/* ---------- results table ---------- */

export function PolicyTable({ a, rows, sel, onSelect }) {
  return (
    <div className={s.tableWrap}>
      <table className={`${ps.table} ${s.results}`}>
        <thead>
          <tr><th>Student</th><th>Handed in</th><th>Late</th><th>Questions</th><th>Score</th><th>Status</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.submission_id} className={`${r.submission_id === sel ? s.rowActive : ''} ${r.is_missing ? s.rowMissing : ''}`}
              onClick={() => onSelect(r.submission_id === sel ? null : r.submission_id)}>
              <td>
                <strong>{nameOf(r)}</strong>
                <div className={`${ps.small} ${ps.muted}`}>{r.org_defined_id || r.student_email || ''}</div>
              </td>
              <td className={`${ps.small} ${ps.muted} ${s.num}`}>
                {r.is_missing ? 'nothing handed in' : r.turned_in_at ? fmtIn(r.turned_in_at, a.time_zone) : 'time unknown'}
                {(r.folders || []).length > 1 && <> <span className={ps.badge} title={`Handed in ${r.folders.length} times; a newer file replaces an older one with the same name`}>×{r.folders.length}</span></>}
                {r.student_comment && <> <MessageSquare size={12} aria-label="left a comment" style={{ verticalAlign: '-2px' }} /></>}
              </td>
              <td><LateCell r={r} /></td>
              <td>
                {/* nothing handed in is 0 by its own rule, not five skipped questions */}
                {r.is_missing ? <span className={ps.muted}>—</span> : (
                  <span className={s.chips}>
                    {(r.questions || []).map((q) => {
                      const st = markState(q);
                      const why = q.reason || (st === 'wrong' ? q.note : '');
                      return (
                        <span key={q.question_id ?? q.number} className={`${s.chip} ${CHIP[st]}`}
                          title={`${q.title || `Question ${q.number}`}: ${MARK_TEXT[st]}${why ? ` (${why})` : ''}`}>
                          {qLabel(q)}{st === 'ask' ? ' ?' : ''}
                        </span>
                      );
                    })}
                  </span>
                )}
              </td>
              <td className={`${s.score} ${s.num} ${toneOf(r)}`}>{r.pending ? '—' : fmtScore(r.score, r.max_score)}</td>
              <td><RowStatus r={r} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={s.legend}>
        <span><span className={`${s.chip} ${s.chipPass}`}>Q</span> attempted, output right</span>
        <span><span className={`${s.chip} ${s.chipDone}`}>Q</span> attempted</span>
        <span><span className={`${s.chip} ${s.chipWarn}`}>Q</span> attempted, wrong or does not run (comment only)</span>
        <span><span className={`${s.chip} ${s.chipAsk}`}>Q ?</span> your call</span>
        <span><span className={`${s.chip} ${s.chipFail}`}>Q</span> not attempted (−{a.question_penalty})</span>
      </div>
    </div>
  );
}

/* ---------- student drawer ---------- */

export function PolicyStudent({ a, row, questions, pos, onPrev, onNext, onClose, onRegrade, busy, refresh }) {
  const files = useMemo(() => sortFiles(row.files), [row.files]);
  const [fid, setFid] = useState(files[0]?.id ?? null);
  const late = row.late || {};
  /* A file moved to another question changes what was attempted: run this student again straight away. */
  const remapped = async () => {
    await api(`/grader/submissions/${row.submission_id}/grade`, { method: 'POST' });
    await refresh();
  };

  return (
    <>
      <div className={s.drawerHead}>
        <h3>{nameOf(row)}</h3>
        <span className={`${ps.small} ${ps.muted}`}>{row.org_defined_id || row.student_email || ''}</span>
        <span className={`${ps.small} ${ps.muted}`}>
          {row.is_missing ? 'nothing handed in' : row.turned_in_at ? `handed in ${fmtIn(row.turned_in_at, a.time_zone)}` : 'hand-in time unknown'}
        </span>
        {!row.is_missing && late.days > 0 && <LateCell r={row} />}
        <span className={`${s.score} ${toneOf(row)}`}>{row.pending ? 'held' : fmtScore(row.score, row.max_score)}</span>
        <RowStatus r={row} />
        <div className={s.drawerNav}>
          {!row.is_missing && (
            <button className={ps.btn} onClick={onRegrade} disabled={busy} title="Runs this student's programs again. Your calls on attempts and lateness are kept.">
              {busy ? <span className={ps.spinner} /> : <RefreshCw size={13} />} Re-grade this student
            </button>
          )}
          <button className={ps.btn} onClick={onPrev} disabled={pos.i <= 0} title="Previous student (←)"><ChevronLeft size={14} /> Prev</button>
          <span className={`${ps.small} ${ps.muted} ${s.num}`}>{pos.i + 1} / {pos.n}</span>
          <button className={ps.btn} onClick={onNext} disabled={pos.i < 0 || pos.i >= pos.n - 1} title="Next student (→)">Next <ChevronRight size={14} /></button>
          <button className={s.iconBtn} onClick={onClose} aria-label="Close" title="Close (Esc)"><X size={14} /></button>
        </div>
      </div>

      <div className={s.drawerBody}>
        <div style={{ minWidth: 0 }}>
          {row.is_missing ? (
            <div className={`${ps.card} ${ps.empty}`}>
              Nothing from this student was in the Brightspace download for {a.title}.
              {row.pending ? ' They are excused, so no grade is entered until they hand something in.' : ` That is 0/${a.points} unless they are excused.`}
            </div>
          ) : (
            <>
              <FilesPane row={row} files={files} questions={questions} fid={fid} setFid={setFid} refresh={remapped} timeZone={a.time_zone} />
              <h3 className={ps.h3}>Questions</h3>
              {(row.questions || []).length === 0 ? <div className={`${ps.card} ${ps.empty}`}>This lab has no questions yet. Add them with Edit.</div>
                : (row.questions || []).map((q) => (
                  <PolicyQuestion key={q.question_id ?? q.number} a={a} row={row} q={q} files={files} onPick={setFid} refresh={refresh} />
                ))}
            </>
          )}
        </div>
        <PolicyPanel a={a} row={row} refresh={refresh} />
      </div>
    </>
  );
}

function PolicyQuestion({ a, row, q, files, onPick, refresh }) {
  const st = markState(q);
  const file = q.file_id != null ? files.find((f) => f.id === q.file_id) : null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const call = async (attempted) => {
    setBusy(true); setErr('');
    try {
      await api(`/grader/submissions/${row.submission_id}/marks/${q.question_id}`, { method: 'PUT', body: { attempted } });
      await refresh();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  /* Only what was really run: a question with no program, or with an empty template, has nothing to show. */
  const cases = file && q.attempted_auto !== false ? (q.results || []).filter((t) => t.passed != null) : [];
  const auto = q.attempted_auto == null ? 'cannot tell' : q.attempted_auto ? 'attempted' : 'not attempted';
  const cost = q.is_optional ? '' : ` (−${a.question_penalty})`;
  const seg = (on) => `${s.seg} ${on ? s.segOn : ''}`;
  const key = (a.questions || []).find((x) => x.id === q.question_id)?.key_text;

  return (
    <div className={s.qResult}>
      <div className={s.qResultHead}>
        <span className={`${s.chip} ${CHIP[st]}`}>{qLabel(q)}{st === 'ask' ? ' ?' : ''}</span>
        <strong>{q.title || `Question ${q.number}`}</strong>
        {q.kind === 'written' && <span className={ps.badge}>written</span>}
        {q.is_optional && <span className={ps.badge}>optional</span>}
        {file ? (
          <button type="button" className={`${ps.code} ${s.fileLink}`} onClick={() => onPick(file.id)} title="Show this file" style={{ cursor: 'pointer' }}>{file.name}</button>
        ) : <span className={`${ps.small} ${ps.muted}`}>no file</span>}
        <span className={`${ps.small} ${ps.muted}`} style={{ marginLeft: 'auto' }}>
          {MARK_TEXT[st]}{q.attempted_by_ta != null ? ' (your call)' : ''}
        </span>
      </div>

      {q.reason && <div className={ps.small}>{q.attempted_auto === false ? 'Not attempted: ' : 'Attempted: '}{q.reason}.</div>}
      {q.note && <div className={`${ps.small} ${ps.muted}`}>Goes into the comment: {q.note}.</div>}
      {(q.flags || []).map((f, i) => (
        <div key={i} className={s.flag}><AlertTriangle size={13} /> <span>{f.text}</span></div>
      ))}

      {cases.length > 0 && <div className={s.cases}>{cases.map((t) => <Case key={t.test_case_id ?? t.name} t={t} plain />)}</div>}
      {q.run && (
        <div className={s.runOut}>
          <div className={ps.label} style={{ marginTop: 0 }}>What it prints when run{q.run.inputExhausted ? ' (it asked for input, and got none)' : ''}</div>
          {q.run.error && <pre className={s.errBox}>{q.run.line ? `line ${q.run.line}: ` : ''}{q.run.error}</pre>}
          {(q.run.stdout || !q.run.error) && <pre className={ps.pre} style={{ margin: '4px 0 0' }}>{q.run.stdout || '(nothing)'}</pre>}
        </div>
      )}
      {key && (
        <details className={s.key}>
          <summary>Answer key</summary>
          <pre className={ps.pre} style={{ margin: 0 }}>{key}</pre>
        </details>
      )}

      {q.graded && (
        <div className={s.callRow}>
          <span className={`${ps.small} ${ps.muted}`}>Count it as</span>
          <button type="button" className={seg(q.attempted_by_ta === true)} disabled={busy} onClick={() => call(true)}>attempted</button>
          <button type="button" className={seg(q.attempted_by_ta === false)} disabled={busy} onClick={() => call(false)}>not attempted{cost}</button>
          <button type="button" className={seg(q.attempted_by_ta == null)} disabled={busy} onClick={() => call(null)} title="Leave it to the autograder">
            autograder: {auto}
          </button>
          {busy && <span className={ps.spinner} />}
          {err && <span className={`${ps.small} ${s.fail}`}>{err}</span>}
        </div>
      )}
    </div>
  );
}

/* Right-hand side of the drawer: open cases, lateness, the score and comment, confirm. */
function PolicyPanel({ a, row, refresh }) {
  const [score, setScore] = useState(row.score ?? '');
  const [feedback, setFeedback] = useState(row.feedback || '');
  const [days, setDays] = useState(row.late?.override ?? '');
  const [excused, setExcused] = useState(!!row.late?.excused);     // shown at once; the row follows when the server answers
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [flash, setFlash] = useState('');
  const timer = useRef();
  const dirty = useRef(false);

  // A re-grade or a call on a question changes the draft: show it unless the TA is in the middle of an edit.
  useEffect(() => { if (!dirty.current) { setScore(row.score ?? ''); setFeedback(row.feedback || ''); } }, [row.score, row.feedback]);
  useEffect(() => { setDays(row.late?.override ?? ''); }, [row.late?.override]);
  useEffect(() => { setExcused(!!row.late?.excused); }, [row.late?.excused]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const say = (text) => { setFlash(text); clearTimeout(timer.current); timer.current = setTimeout(() => setFlash(''), 2500); };
  const act = async (label, fn, done) => {
    setBusy(label); setErr('');
    try { await fn(); await refresh(); if (done) say(done); return true; } catch (e) { setErr(e.message); return false; } finally { setBusy(''); }
  };
  const url = `/grader/submissions/${row.submission_id}`;
  const putGrade = () => api(`${url}/grade`, { method: 'PUT', body: { score: score === '' ? null : Number(score), feedback } });

  const save = (e) => { e?.preventDefault(); return act('save', async () => { await putGrade(); dirty.current = false; }, 'Saved'); };
  const reset = () => act('reset', async () => { await api(`${url}/grade`, { method: 'PUT', body: { reset: true } }); dirty.current = false; }, 'Back to the draft');
  const confirm = (yes) => act('confirm', async () => {
    if (yes && dirty.current) { await putGrade(); dirty.current = false; }
    await api(`${url}/confirm`, { method: 'PUT', body: { confirmed: yes } });
  }, yes ? 'Confirmed' : 'Not confirmed any more');
  const setLate = (body, done) => act('late', () => api(`${url}/late`, { method: 'PUT', body }), done);
  const excuse = async (yes) => {
    setExcused(yes);
    if (!(await setLate({ excused: yes }))) setExcused(!yes);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(feedback); say('Comment copied'); } catch { setErr('Could not copy. Select the comment and copy it by hand.'); }
  };

  const late = row.late || {};
  const review = row.review || [];
  const edited = row.draft_score != null && (row.score !== row.draft_score || (row.feedback || '') !== (row.draft_feedback || ''));
  const graded = row.score != null;
  const byHand = row.graded_by_email && row.graded_by_email !== 'autograder';

  return (
    <div className={`${ps.card} ${s.panel}`}>
      {review.length > 0 && (
        <div className={s.panelBlock}>
          <h3 className={ps.h3} style={{ marginTop: 0 }}>{row.confirmed_at ? 'Noted for this student' : 'Needs your call'}</h3>
          <ul className={s.caseList}>{review.map((c, i) => <li key={i} className={c.decide ? s.decide : ''}>{c.text}</li>)}</ul>
        </div>
      )}

      {row.student_comment && (
        <div className={s.panelBlock}>
          <h3 className={ps.h3} style={{ marginTop: 0 }}><MessageSquare size={13} /> Their Brightspace comment</h3>
          <p className={`${ps.small} ${s.quote}`}>{row.student_comment}</p>
        </div>
      )}

      <div className={s.panelBlock}>
        <h3 className={ps.h3} style={{ marginTop: 0 }}><Clock size={13} /> Lateness</h3>
        {row.is_missing ? (
          <label className={s.check} style={{ marginTop: 0 }}>
            <input type="checkbox" checked={excused} disabled={busy === 'late'} onChange={(e) => excuse(e.target.checked)} />
            Excused: hold as pending instead of 0
          </label>
        ) : (
          <>
            {(row.folders || []).length > 1 && (
              <p className={`${ps.small} ${ps.muted}`} style={{ margin: '0 0 4px' }}>
                Handed in {row.folders.length} times: {row.folders.map((f) => `${fmtIn(f.when, a.time_zone)} (${plural(f.files, 'file')})`).join(', ')}.
              </p>
            )}
            <p className={ps.small} style={{ margin: 0 }}>
              {late.auto > 0 ? `${plural(late.auto, 'full day')} after the deadline.` : row.turned_in_at ? (a.due_at ? 'On time, or less than a day late.' : 'This lab has no due date.') : 'No hand-in time is known.'}
              {late.days > 0 && !late.excused && <> <b>−{late.penalty}</b></>}
            </p>
            <label className={s.check}>
              <input type="checkbox" checked={excused} disabled={busy === 'late'} onChange={(e) => excuse(e.target.checked)} />
              Late submission excused (no penalty)
            </label>
            <div className={s.panelRow} style={{ marginTop: 8 }}>
              <label className={ps.small} htmlFor={`days-${row.submission_id}`}>Count as</label>
              <input id={`days-${row.submission_id}`} className={ps.input} type="number" min="0" step="1" style={{ width: 70 }} value={days}
                placeholder={String(late.auto ?? 0)} onChange={(e) => setDays(e.target.value)} />
              <span className={ps.small}>days late</span>
              <button type="button" className={ps.btn} disabled={busy === 'late' || String(days) === String(late.override ?? '')}
                onClick={() => setLate({ days: days === '' ? null : Number(days) })}>Set</button>
            </div>
            <p className={`${ps.small} ${ps.muted}`} style={{ margin: '4px 0 0' }}>Leave it empty to use the computed days.</p>
          </>
        )}
      </div>

      {row.pending ? (
        <p className={`${ps.small} ${ps.muted}`} style={{ margin: 0 }}>No grade is entered for this student until they hand the lab in.</p>
      ) : !graded ? (
        <p className={`${ps.small} ${ps.muted}`} style={{ margin: 0 }}>Not graded yet. Use Grade all, or Re-grade this student.</p>
      ) : (
        <form onSubmit={save}>
          <h3 className={ps.h3} style={{ marginTop: 0 }}>Score and comment</h3>
          <label className={ps.label} style={{ marginTop: 0 }} htmlFor={`score-${row.submission_id}`}>Score <span className={ps.muted}>/ {row.max_score ?? a.points}</span></label>
          <input id={`score-${row.submission_id}`} className={ps.input} type="number" step="1" min="0" max={row.max_score ?? undefined} value={score}
            onChange={(e) => { dirty.current = true; setScore(e.target.value); }} />
          <label className={ps.label} htmlFor={`fb-${row.submission_id}`}>Comment for the student</label>
          <textarea id={`fb-${row.submission_id}`} className={ps.textarea} rows={9} style={{ fontFamily: 'inherit', fontSize: 13.5 }} value={feedback}
            onChange={(e) => { dirty.current = true; setFeedback(e.target.value); }} />
          {row.adds_up === false && (
            <div className={s.flag}><AlertTriangle size={13} /> <span>The −N amounts in this comment do not add up to the {(row.max_score ?? a.points) - row.score} points taken off.</span></div>
          )}
          {edited && <p className={`${ps.small} ${ps.muted}`} style={{ margin: '6px 0 0' }}>Edited by hand. The autograder drafted {fmtScore(row.draft_score, row.max_score)}.</p>}
          <div className={s.panelRow} style={{ marginTop: 10, flexWrap: 'wrap' }}>
            <button type="submit" className={ps.btn} disabled={!!busy}>{busy === 'save' ? <span className={ps.spinner} /> : <Save size={14} />} Save</button>
            <button type="button" className={ps.btn} onClick={copy} title="Copy the comment"><Clipboard size={14} /> Copy</button>
            {edited && <button type="button" className={ps.btn} onClick={reset} disabled={!!busy} title="Throw the hand edit away"><RotateCcw size={14} /> Back to the draft</button>}
          </div>
          <div className={s.confirmRow}>
            {row.confirmed_at ? (
              <>
                <span className={`${ps.badge} ${ps.badgeOk}`}><Check size={12} /> confirmed</span>
                <span className={`${ps.small} ${ps.muted}`}>{row.confirmed_by_email ? `by ${row.confirmed_by_email}, ` : ''}{fmtDate(row.confirmed_at)}</span>
                <button type="button" className={ps.btn} onClick={() => confirm(false)} disabled={!!busy}><Undo2 size={14} /> Undo</button>
              </>
            ) : (
              <button type="button" className={ps.btnPrimary} onClick={() => confirm(true)} disabled={!!busy || score === ''}>
                {busy === 'confirm' ? <span className={ps.spinner} /> : <Check size={14} />} Confirm {score === '' ? '' : `${score}/${row.max_score ?? a.points}`}
              </button>
            )}
          </div>
          <p className={`${ps.small} ${ps.muted}`} style={{ margin: '8px 0 0' }}>
            {byHand ? `Last edited by ${row.graded_by_email}` : 'Drafted by the autograder'}{row.graded_at ? `, ${fmtDate(row.graded_at)}` : ''}
          </p>
        </form>
      )}

      {err && <div className={s.error}>{err}</div>}
      {flash && <span className={`${ps.small} ${s.pass}`} role="status">{flash}</span>}
    </div>
  );
}
