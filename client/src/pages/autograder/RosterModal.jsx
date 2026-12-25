/*
 * The class list of a term. Everyone who hands in any lab is added to it by
 * the zip upload; a TA adds the students who never handed anything in and
 * removes the ones who dropped. A student on the list with nothing in a lab's
 * download gets 0 for that lab.
 */
import { useCallback, useEffect, useState } from 'react';
import { X, Trash2, UserPlus } from 'lucide-react';
import ps from '../../components/Page.module.css';
import s from './autograder.module.css';
import { api } from '../../lib/api';
import { plural } from './util';

export default function RosterModal({ assignmentId, term, onClose, onChanged }) {
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(() => api(`/grader/roster?term=${encodeURIComponent(term)}`).then((r) => setList(r.students || [])), [term]);
  useEffect(() => { load().catch((e) => setErr(e.message)); }, [load]);

  const run = async (label, fn) => {
    setBusy(label); setErr('');
    try { const r = await fn(); setList(r.students || []); await onChanged(); } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  const add = (e) => {
    e.preventDefault();
    return run('add', async () => {
      const r = await api('/grader/roster', { method: 'POST', body: { term, text, assignmentId: Number(assignmentId) } });
      setText('');
      return r;
    });
  };
  const remove = (st) => run(`rm-${st.id}`, () => api(`/grader/roster/${st.id}?assignmentId=${assignmentId}`, { method: 'DELETE' }));

  return (
    <div className={s.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={s.modal} role="dialog" aria-modal="true" aria-label="Class list">
        <div className={s.modalHead}>
          <h3>Class list, {term}</h3>
          <button className={s.iconBtn} onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <p className={`${ps.p} ${ps.small} ${ps.muted}`}>
          Everyone who hands in any lab this term is added here by the zip upload. A student on this list with nothing in a lab's download gets 0 for that lab,
          so add anyone who has never handed anything in and remove anyone who dropped.
        </p>
        {err && <div className={s.error}>{err}</div>}
        {!list ? <div className={ps.empty}><span className={ps.spinner} /></div> : list.length === 0 ? (
          <div className={`${ps.card} ${ps.empty}`}>Nobody yet. The list fills in with the first zip you upload.</div>
        ) : (
          <div className={s.rosterWrap}>
            <table className={ps.table}>
              <thead><tr><th>Student</th><th>OrgDefinedId</th><th /></tr></thead>
              <tbody>
                {list.map((st) => (
                  <tr key={st.id}>
                    <td>{st.name || <span className={ps.muted}>(no name)</span>}</td>
                    <td className={`${ps.small} ${ps.muted}`}>{st.org_defined_id}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className={s.iconBtn} onClick={() => remove(st)} disabled={!!busy} title={`Remove ${st.name || st.org_defined_id} from the class list`} aria-label={`Remove ${st.name || st.org_defined_id}`}>
                        {busy === `rm-${st.id}` ? <span className={ps.spinner} /> : <Trash2 size={14} />}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list && <p className={`${ps.small} ${ps.muted}`} style={{ margin: '6px 0 0' }}>{plural(list.length, 'student')}</p>}

        <form onSubmit={add}>
          <label className={ps.label} htmlFor="roster-add">Add students <span className={ps.muted}>(one per line: OrgDefinedId, name)</span></label>
          <textarea id="roster-add" className={ps.textarea} rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={'100234, Ada Lovelace\n100235, Alan Turing'} spellCheck={false} />
          <div className={s.modalFoot}>
            <button type="button" className={ps.btn} onClick={onClose}>Done</button>
            <button type="submit" className={ps.btnPrimary} disabled={!text.trim() || !!busy}>
              {busy === 'add' ? <span className={ps.spinner} /> : <UserPlus size={14} />} Add
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
