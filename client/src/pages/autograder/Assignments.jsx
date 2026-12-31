/* /autograder — list of assignments. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Pencil, ClipboardCheck, Trash2, GraduationCap, KeyRound } from 'lucide-react';
import Page from '../../components/Page';
import ps from '../../components/Page.module.css';
import s from './autograder.module.css';
import { api } from '../../lib/api';
import { fmtDate } from './util';
import HowItWorks from './HowItWorks';
import { ANSWERS_URL } from '../../lib/repo';

export default function Assignments() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');

  const load = () => api('/grader/assignments').then(setRows).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const del = async (a) => {
    if (!window.confirm(`Delete "${a.title}" and all ${a.submission_count} submissions? This cannot be undone.`)) return;
    try { await api(`/grader/assignments/${a.id}`, { method: 'DELETE' }); load(); } catch (e) { setErr(e.message); }
  };

  const newBtn = <Link to="/autograder/new" className={ps.btnPrimary}><Plus size={14} /> New assignment</Link>;

  const answersBtn = (
    <a className={ps.btn} href={ANSWERS_URL} target="_blank" rel="noreferrer" title="Private GitHub repository. Ask an admin for access.">
      <KeyRound size={14} /> Answer key
    </a>
  );

  return (
    <Page title="Autograder" subtitle="Upload a lab's Brightspace zip: every program is run, a score and comment are drafted by the lab policy, and you confirm and export." wide actions={<>{answersBtn}{newBtn}</>}>
      <HowItWorks />
      {err && <div className={s.error}>{err}</div>}
      {rows === null && !err && <div className={ps.empty}><span className={ps.spinner} /></div>}
      {rows && rows.length === 0 && (
        <div className={ps.card}>
          <div className={ps.empty}>
            <GraduationCap size={32} style={{ opacity: 0.5 }} />
            <p className={ps.p}><strong>No assignments yet.</strong></p>
            <p className={`${ps.p} ${ps.muted}`}>
              The flow: <b>1.</b> create the lab once: it comes with its questions and answers, you set the due date &nbsp;→&nbsp;
              <b>2.</b> upload the Brightspace submissions zip (students can also submit from the editor) &nbsp;→&nbsp;
              <b>3.</b> every program is run and a score and comment are drafted &nbsp;→&nbsp;
              <b>4.</b> make the calls the autograder leaves to you, confirm, and export.
            </p>
            {newBtn}
          </div>
        </div>
      )}
      {rows && rows.length > 0 && (
        <div className={s.tableWrap}>
          <table className={ps.table}>
            <thead>
              <tr><th>Title</th><th>Ch.</th><th>Due</th><th>Status</th><th>Graded by</th><th>Questions</th><th>Cases</th><th>Submissions</th><th>Confirmed</th><th>Created by</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td><Link to={`/autograder/${a.id}`}><strong>{a.title}</strong></Link></td>
                  <td>{a.chapter ?? '—'}</td>
                  <td className={ps.small}>{fmtDate(a.due_at)}</td>
                  <td><span className={`${ps.badge} ${a.is_open ? ps.badgeOk : ''}`}>{a.is_open ? 'open' : 'closed'}</span></td>
                  <td className={ps.small}>{a.grading_mode === 'completion' ? `lab policy, ${a.points} pts` : 'test cases'}</td>
                  <td>{a.question_count ?? '—'}</td>
                  <td>{a.test_case_count}</td>
                  <td>{a.handed_in_count ?? a.submission_count}</td>
                  <td>
                    {a.grading_mode === 'completion' ? (
                      <>
                        {a.confirmed_count ?? 0}/{a.submission_count}
                        {a.review_count > 0 && <> <span className={`${ps.badge} ${ps.badgeWarn}`} title="Students whose grade needs your call">{a.review_count} to check</span></>}
                      </>
                    ) : <span className={ps.muted}>—</span>}
                  </td>
                  <td className={`${ps.small} ${ps.muted}`}>{a.created_by_email}</td>
                  <td>
                    <div className={s.rowActions}>
                      <Link to={`/autograder/${a.id}/edit`} className={ps.btn} title="Edit"><Pencil size={13} /> Edit</Link>
                      <Link to={`/autograder/${a.id}`} className={ps.btn} title="Grade"><ClipboardCheck size={13} /> Grade</Link>
                      <button className={`${ps.btn} ${ps.btnDanger}`} onClick={() => del(a)} title="Delete"><Trash2 size={13} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
