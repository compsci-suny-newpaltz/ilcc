/*
 * Grading a lab by the course policy, end to end: Brightspace zip in → every
 * program run → score from attempts and lateness → drafted comment → TA calls
 * → confirm → export. All students here are made up.
 */
import { describe, it, expect } from 'vitest';
import AdmZip from 'adm-zip';
import request from 'supertest';
import { get, post, put, del, ADMIN, STUDENT, app } from './helpers.js';

/* A program that prints one line. */
const prints = (text) => `        lea r0, msg\n        sout r0\n        nl\n        halt\nmsg:    .string "${text}"\n`;
const KEY = { c0401: 'in g', c0402: 'hello', c0403: '1 2 3', c0405: '3 4' };
const all = (over = {}) => Object.fromEntries(Object.entries({ ...KEY, ...over }).map(([k, v]) => [`${k}.a`, prints(v)]));

/* A Brightspace "download all" zip: one dated folder per submission plus index.html. */
function brightspaceZip(students) {
  const zip = new AdmZip();
  let html = '<html>\n<body bgcolor=white>\n<table>\n';
  for (const s of students) {
    const [first, ...rest] = s.name.split(' ');
    html += `<tr bgcolor=#AAAAAA><td colspan=2><font color=white><b>${rest.join(' ')}, ${first}</b></td></tr>`;
    for (const sub of s.submissions) {
      const folder = `${s.id}-9000000 - ${s.name} - ${sub.when}`;
      for (const [name, content] of Object.entries(sub.files)) {
        zip.addFile(`${folder}/${name}`, Buffer.isBuffer(content) ? content : Buffer.from(content));
        html += `<tr bgcolor=white><td width=80% valign=top>${name.replace(/\.[^.]+$/, '')}<p style='margin-top:3px;'><b>Comments:</b><br>${sub.comment || ''}</td>`
          + `<td valign=top><b>Submitted:</b><br>${sub.when}</td></tr>`;
      }
    }
  }
  zip.addFile('index.html', Buffer.from(`${html}</table>\n</body>\n</html>\n`));
  return zip.toBuffer();
}
const upload = (url, buf, fields = {}) => {
  let r = request(app()).post(url).set(ADMIN);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('zip', buf, 'download.zip');
};

const ON_TIME = 'Sep 30, 2026 954 PM';
const LAB5 = [
  { id: '200001', name: 'Ada Alpha', submissions: [{ when: ON_TIME, files: all() }] },
  /* skipped c0402 — the old importer then graded c0403 as question 2 */
  { id: '200002', name: 'Ben Bravo', submissions: [{ when: ON_TIME, files: (({ 'c0402.a': _skip, ...rest }) => rest)(all()) }] },
  /* answered the neighbouring problem, and c0403 prints the wrong thing */
  { id: '200003', name: 'Cy Charlie', submissions: [{ when: ON_TIME, files: { 'c0401.a': prints('in g'), 'c0402.a': prints('hello'), 'c0403.a': prints('1 2'), 'c0404.a': prints('7') } }] },
  /* 2 days and 16 minutes late */
  { id: '200004', name: 'Di Delta', submissions: [{ when: 'Oct 3, 2026 1215 AM', files: all() }] },
  /* under a day late is not late; one program does not assemble; left a comment */
  { id: '200005', name: 'Ed Echo', submissions: [{ when: 'Oct 1, 2026 841 AM', comment: 'Sorry, c0402 would not assemble for me.',
    files: { ...all(), 'c0402.a': '        lea r0, msg\n        prnt r0\n        halt\nmsg:    .string "hello"\n' } }] },
  /* on time first, then again after the deadline */
  { id: '200006', name: 'Flo Foxtrot', submissions: [
    { when: 'Sep 30, 2026 800 PM', files: { 'c0401.a': prints('in g'), 'c0402.a': prints('hello') } },
    { when: 'Oct 2, 2026 100 PM', files: { 'c0403.a': prints('1 2 3'), 'c0405.a': prints('3 4') } },
  ] },
  /* an empty template, the same program twice, and a PDF the grader cannot read */
  { id: '200007', name: 'Gus Golf', submissions: [{ when: ON_TIME, files: {
    'c0401.a': '; c0401.a\n; name:\n\n', 'c0402.a': prints('hello'), 'c0403.a': `; my c0403\n${prints('hello')}`, 'c0405.pdf': Buffer.from('%PDF-1.4\n\u0000\u0001\u0002 not readable\n'),
  } }] },
];

describe('a lab graded by the policy', () => {
  let aid; let qs; let rows;
  const row = (id) => rows.find((r) => r.org_defined_id === id);
  const refresh = async () => { rows = (await get(`/api/grader/assignments/${aid}/results`, ADMIN)).body; };
  const mark = (r, title) => r.questions.find((x) => x.title === title);

  it('an earlier lab in the same term puts its students on the class list', async () => {
    const a = await post('/api/grader/assignments', {
      title: 'Lab 4', grading_mode: 'completion', due_at: '2026-09-24T03:59:00.000Z',
      questions: [{ number: 5, title: 'Q5', testCases: [{ name: 'prints', stdin: '', expected_stdout: 'in g' }] }],
    }, ADMIN);
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ grading_mode: 'completion', points: 15, question_penalty: 2, late_penalty: 2, term: 'Fall 2026' });
    const earlier = [...LAB5.map((s) => ({ ...s, submissions: [{ when: 'Sep 22, 2026 500 PM', files: { 'lab4q5.a': prints('in g') } }] })),
      { id: '200008', name: 'Hal Hotel', submissions: [{ when: 'Sep 22, 2026 500 PM', files: { 'lab4q5.a': prints('in g') } }] },
      { id: '200009', name: 'Ivy India', submissions: [{ when: 'Sep 22, 2026 500 PM', files: { 'lab4q5.a': prints('in g') } }] }];
    const r = await upload('/api/grader/submissions/import', brightspaceZip(earlier), { assignmentId: String(a.body.id) });
    expect(r.body).toMatchObject({ count: 9, missing: 0 });
    const roster = (await get('/api/grader/roster?term=Fall%202026', ADMIN)).body;
    expect(roster.students.map((s) => s.org_defined_id)).toEqual(['200001', '200002', '200003', '200004', '200005', '200006', '200007', '200008', '200009']);
  });

  it('creates the lab: completion mode, 15 points, questions found by file name', async () => {
    const r = await post('/api/grader/assignments', {
      title: 'Lab 5', chapter: 4, grading_mode: 'completion', due_at: '2026-10-01T03:59:00.000Z',     // Sep 30, 11:59 PM Eastern
      questions: Object.entries(KEY).map(([name, out], i) => ({
        number: i + 1, title: name, kind: 'program', key_text: name === 'c0401' ? prints(out) : '',
        testCases: [{ name: 'output', stdin: '', expected_stdout: out }],
      })),
    }, ADMIN);
    expect(r.status).toBe(201);
    aid = r.body.id; qs = r.body.questions;
    expect(qs.map((x) => [x.number, x.title, x.kind, x.is_optional])).toEqual([[1, 'c0401', 'program', 0], [2, 'c0402', 'program', 0], [3, 'c0403', 'program', 0], [4, 'c0405', 'program', 0]]);
    expect((await post('/api/grader/assignments', { title: 'x', grading_mode: 'nope' }, ADMIN)).status).toBe(400);
    expect((await post('/api/grader/assignments', { title: 'x', points: 0 }, ADMIN)).status).toBe(400);
  });

  it('the preview shows which file answers which question, and who is late', async () => {
    const r = await upload(`/api/grader/parse-submissions?assignmentId=${aid}`, brightspaceZip(LAB5));
    expect(r.status).toBe(200);
    const by = Object.fromEntries(r.body.students.map((s) => [s.orgDefinedId, s]));
    expect(by['200002'].suggested).toEqual({ 1: 'c0401.a', 3: 'c0403.a', 4: 'c0405.a' });
    expect(by['200003'].suggested).toEqual({ 1: 'c0401.a', 2: 'c0402.a', 3: 'c0403.a' });
    expect(r.body.students.map((s) => s.daysLate)).toEqual([0, 0, 0, 2, 0, 1, 0]);
    /* Brightspace times are Eastern wall-clock times, whatever zone the server runs in */
    expect(by['200001'].submittedAt).toBe('2026-10-01T01:54:00.000Z');
    expect(by['200006'].submissions.map((x) => [x.when, x.files])).toEqual([['2026-10-01T00:00:00.000Z', 2], ['2026-10-02T17:00:00.000Z', 2]]);
    expect(by['200005'].comment).toBe('Sorry, c0402 would not assemble for me.');
  });

  it('import + grade all: every student on the class list gets a row', async () => {
    const r = await upload('/api/grader/submissions/import', brightspaceZip(LAB5), { assignmentId: String(aid) });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ count: 7, missing: 2 });
    expect(r.body.unmapped).toEqual([{ student: '200003', file: 'c0404.a', reason: 'looks like c0404, but this assignment has no such question' }]);
    const g = await post(`/api/grader/assignments/${aid}/grade-all`, {}, ADMIN);
    expect(g.body).toMatchObject({ graded: 9, errors: 0, total: 9 });
    await refresh();
    expect(rows).toHaveLength(9);
    expect(rows.every((x) => x.mode === 'completion')).toBe(true);
  });

  it('all attempted and on time: 15, "Great work!"', () => {
    const r = row('200001');
    expect(r).toMatchObject({ score: 15, max_score: 15, feedback: 'Great work!', status: 'graded', graded_by_email: 'autograder', adds_up: true, review: [] });
    expect(r.questions.map((x) => [x.attempted, x.correct])).toEqual([[true, true], [true, true], [true, true], [true, true]]);
    expect(r.late).toMatchObject({ days: 0, auto: 0, excused: false, penalty: 0 });
    expect(r.turned_in_at).toBe('2026-10-01T01:54:00.000Z');
  });

  it('a skipped question costs 2 and the others are graded as themselves', () => {
    const r = row('200002');
    expect(r).toMatchObject({ score: 13, feedback: 'Good work! -2: c0402 not submitted.', adds_up: true });
    expect(mark(r, 'c0402')).toMatchObject({ attempted: false, file_id: null });
    expect(mark(r, 'c0403')).toMatchObject({ attempted: true, correct: true });
    expect(mark(r, 'c0405')).toMatchObject({ attempted: true, correct: true });
  });

  it('the neighbouring problem is a missing question; a wrong answer is only a note', () => {
    const r = row('200003');
    expect(r.score).toBe(13);
    expect(r.feedback).toBe('Good work! -2: c0405 not submitted (c0404.a was submitted instead). Notes: c0403: it prints "1 2" where "1 2 3" is expected.');
    expect(mark(r, 'c0403')).toMatchObject({ attempted: true, correct: false });
    expect(r.review).toEqual([expect.objectContaining({ code: 'wrong_problem', questionId: qs[3].id })]);
  });

  it('-2 per full day late; under a day is not late', () => {
    const late = row('200004');
    expect(late.score).toBe(11);
    expect(late.feedback).toBe('Good work! -4: submitted 2 days after the Sep 30 deadline (Oct 3, 12:15 AM).');
    expect(late.late).toMatchObject({ days: 2, auto: 2, penalty: 4 });
    const morning = row('200005');
    expect(morning.score).toBe(15);
    expect(morning.late.days).toBe(0);
  });

  it('a program that does not assemble is still an attempt, with the line in the comment', () => {
    const r = row('200005');
    expect(r.feedback).toBe('Great work! One note: c0402 does not assemble (line 2: Invalid operation).');
    expect(mark(r, 'c0402')).toMatchObject({ attempted: true, correct: false });
    expect(mark(r, 'c0402').results[0].error).toBe('Invalid operation');
    expect(r.review).toEqual([expect.objectContaining({ code: 'student_comment', text: 'Left a comment in Brightspace: "Sorry, c0402 would not assemble for me."' })]);
  });

  it('a resubmission after the deadline is counted from the last one and raised for a TA', () => {
    const r = row('200006');
    expect(r.score).toBe(13);
    expect(r.late).toMatchObject({ days: 1, auto: 1 });
    expect(r.folders).toHaveLength(2);
    expect(r.questions.every((x) => x.attempted && x.correct)).toBe(true);
    expect(r.review.map((x) => x.code)).toEqual(['resubmitted_late']);
  });

  it('an empty template and the same program twice are missing questions; an unreadable PDF waits for a TA', () => {
    const r = row('200007');
    expect(mark(r, 'c0401')).toMatchObject({ attempted: false, reason: 'c0401.a has no code in it' });
    expect(mark(r, 'c0402')).toMatchObject({ attempted: true, correct: true });
    expect(mark(r, 'c0403')).toMatchObject({ attempted: false, reason: 'c0403.a is the same program as c0402' });
    expect(mark(r, 'c0405')).toMatchObject({ attempted: true, attempted_auto: null, attempted_by_ta: null });
    expect(r.score).toBe(11);
    expect(r.feedback).toBe('Good work! -2: c0401 not submitted (c0401.a has no code in it). -2: c0403 not submitted (c0403.a is the same program as c0402).');
    expect(r.review.map((x) => [x.code, !!x.decide])).toEqual([['duplicate', false], ['check', true]]);
  });

  it('nothing handed in: 0 with the standard comment', () => {
    const r = row('200008');
    expect(r).toMatchObject({ is_missing: true, score: 0, max_score: 15, student_name: 'Hal Hotel', pending: false, adds_up: true });
    expect(r.feedback).toBe('No submission was received for Lab 5, so the score is 0/15. If this is a mistake or you have an extension, let me know.');
  });

  it('a copy of the answer key is raised, not decided', async () => {
    const key = prints('in g');
    expect(key.split('\n').filter(Boolean).length).toBeLessThan(8);          // too short to prove anything
    expect(row('200001').review).toEqual([]);
    const long = `${Array.from({ length: 10 }, (_, i) => `        add r1, r1, ${i} ; step ${i}`).join('\n')}\n${key}`;
    await put(`/api/grader/assignments/${aid}`, { title: 'Lab 5', due_at: '2026-10-01T03:59:00.000Z', questions: qs.map((x) => ({ id: x.id, number: x.number, title: x.title, key_text: x.title === 'c0405' ? long : undefined, testCases: x.testCases })) }, ADMIN);
    const copy = [{ id: '200001', name: 'Ada Alpha', submissions: [{ when: ON_TIME, files: { ...all(), 'c0405.a': long } }] }];
    await upload('/api/grader/submissions/import', brightspaceZip(copy), { assignmentId: String(aid) });
    const sid = row('200001').submission_id;
    await post(`/api/grader/submissions/${sid}/grade`, {}, ADMIN);
    const r = (await get(`/api/grader/submissions/${sid}`, ADMIN)).body;
    expect(r.score).toBe(15);
    expect(r.review).toEqual([expect.objectContaining({ code: 'key_match', text: expect.stringContaining('matches the answer key') })]);
    /* the key itself is never part of what students can fetch */
    expect(JSON.stringify((await get('/api/assignments/open', STUDENT)).body)).not.toContain('step 3');
  });

  it("the TA's call on a question changes the score and the comment without re-running anything", async () => {
    const gus = row('200007');
    const c0405 = mark(gus, 'c0405'); const c0401 = mark(gus, 'c0401');
    let r = await put(`/api/grader/submissions/${gus.submission_id}/marks/${c0405.question_id}`, { attempted: false }, ADMIN);
    expect(r.body.score).toBe(9);
    expect(r.body.review.map((x) => x.code)).toEqual(['duplicate']);         // the PDF question is decided
    r = await put(`/api/grader/submissions/${gus.submission_id}/marks/${c0401.question_id}`, { attempted: true }, ADMIN);
    expect(r.body.score).toBe(11);
    let now = (await get(`/api/grader/submissions/${gus.submission_id}`, ADMIN)).body;
    expect(now.feedback).toBe('Good work! -2: c0403 not submitted (c0403.a is the same program as c0402). -2: c0405 not attempted.');
    expect(mark(now, 'c0405')).toMatchObject({ attempted: false, attempted_by_ta: false, attempted_auto: null });
    /* a re-grade keeps the TA's calls */
    await post(`/api/grader/submissions/${gus.submission_id}/grade`, {}, ADMIN);
    now = (await get(`/api/grader/submissions/${gus.submission_id}`, ADMIN)).body;
    expect(now.score).toBe(11);
    /* null hands the question back to the autograder */
    r = await put(`/api/grader/submissions/${gus.submission_id}/marks/${c0401.question_id}`, { attempted: null }, ADMIN);
    expect(r.body.score).toBe(9);
    expect((await put(`/api/grader/submissions/${gus.submission_id}/marks/${c0401.question_id}`, { attempted: 'yes' }, ADMIN)).status).toBe(400);
    expect((await put(`/api/grader/submissions/${gus.submission_id}/marks/999999`, { attempted: true }, ADMIN)).status).toBe(404);
  });

  it('late exceptions and a days-late override', async () => {
    const di = row('200004');
    let r = await put(`/api/grader/submissions/${di.submission_id}/late`, { excused: true }, ADMIN);
    expect(r.body).toMatchObject({ score: 15, late: { days: 2, excused: true, penalty: 0 } });
    expect((await get(`/api/grader/submissions/${di.submission_id}`, ADMIN)).body.feedback).toBe('Great work! Late submission excused per our emails.');
    r = await put(`/api/grader/submissions/${di.submission_id}/late`, { excused: false, days: 1 }, ADMIN);
    expect(r.body).toMatchObject({ score: 13, late: { days: 1, auto: 2, penalty: 2 } });
    r = await put(`/api/grader/submissions/${di.submission_id}/late`, { days: null }, ADMIN);
    expect(r.body.score).toBe(11);
    expect((await put(`/api/grader/submissions/${di.submission_id}/late`, { days: -1 }, ADMIN)).status).toBe(400);

    /* an excused student with nothing handed in is held, not given a 0 */
    const ivy = row('200009');
    r = await put(`/api/grader/submissions/${ivy.submission_id}/late`, { excused: true }, ADMIN);
    expect(r.body).toMatchObject({ score: null, pending: true });
    const held = (await get(`/api/grader/submissions/${ivy.submission_id}`, ADMIN)).body;
    expect(held).toMatchObject({ pending: true, score: null, status: 'pending' });
  });

  it('a hand-edited comment survives later changes; the score keeps following the rules', async () => {
    const ed = row('200005');
    const mine = 'Great work! One note: c0402 uses prnt, which is not an LCC instruction; sout r0 prints a string.';
    let r = await put(`/api/grader/submissions/${ed.submission_id}/grade`, { score: 15, feedback: mine }, ADMIN);
    expect(r.body).toMatchObject({ score: 15, maxScore: 15, gradedBy: 'gopeen1@newpaltz.edu' });
    await put(`/api/grader/submissions/${ed.submission_id}/late`, { days: 1 }, ADMIN);
    let now = (await get(`/api/grader/submissions/${ed.submission_id}`, ADMIN)).body;
    expect(now).toMatchObject({ score: 13, feedback: mine, draft_score: 13, graded_by_email: 'gopeen1@newpaltz.edu' });
    expect(now.draft_feedback).toContain('-2: submitted 1 day after the Sep 30 deadline');
    expect(now.adds_up).toBe(false);                                         // the edited comment no longer explains the 13
    /* going back to the draft */
    r = await put(`/api/grader/submissions/${ed.submission_id}/grade`, { reset: true }, ADMIN);
    expect(r.body).toMatchObject({ score: 13, gradedBy: 'autograder' });
    await put(`/api/grader/submissions/${ed.submission_id}/late`, { days: null }, ADMIN);
    now = (await get(`/api/grader/submissions/${ed.submission_id}`, ADMIN)).body;
    expect(now).toMatchObject({ score: 15, adds_up: true, graded_by_email: 'autograder' });
  });

  it('editing the lab keeps what was already graded', async () => {
    await refresh();
    const before = row('200002');
    const r = await put(`/api/grader/assignments/${aid}`, {
      title: 'Lab 5 (translations)', due_at: '2026-10-01T03:59:00.000Z',
      questions: qs.map((x, i) => ({ id: x.id, number: x.number, title: x.title, testCases: x.testCases.map((t) => ({ ...t, name: `output ${i}` })) })),
    }, ADMIN);
    expect(r.body).toMatchObject({ title: 'Lab 5 (translations)', grading_mode: 'completion', points: 15, term: 'Fall 2026' });
    expect(r.body.questions.map((x) => x.testCases[0].id)).toEqual(qs.map((x) => x.testCases[0].id));
    await refresh();
    const after = row('200002');
    expect(after.score).toBe(13);
    expect(mark(after, 'c0403').results[0]).toMatchObject({ passed: true, name: 'output 2' });
    expect(after.questions.map((x) => x.attempted)).toEqual(before.questions.map((x) => x.attempted));
    /* a changed expected output drops only that case's stored results */
    const edited = qs.map((x) => ({ id: x.id, number: x.number, title: x.title, testCases: x.testCases.map((t) => ({ ...t, expected_stdout: x.title === 'c0403' ? '1 2 3 4' : t.expected_stdout })) }));
    await put(`/api/grader/assignments/${aid}`, { title: 'Lab 5', due_at: '2026-10-01T03:59:00.000Z', questions: edited }, ADMIN);
    await refresh();
    expect(mark(row('200002'), 'c0403').results[0].passed).toBeNull();
    expect(mark(row('200002'), 'c0405').results[0].passed).toBe(true);
    await put(`/api/grader/assignments/${aid}`, { title: 'Lab 5', due_at: '2026-10-01T03:59:00.000Z', questions: qs.map((x) => ({ id: x.id, number: x.number, title: x.title, testCases: x.testCases })) }, ADMIN);
    await post(`/api/grader/assignments/${aid}/grade-all`, {}, ADMIN);
    await refresh();
    expect(mark(row('200002'), 'c0403').results[0].passed).toBe(true);
  });

  it('nothing is final until a TA confirms', async () => {
    const ada = row('200001'); const cy = row('200003');
    expect(rows.every((x) => !x.confirmed_at)).toBe(true);
    const all1 = await post(`/api/grader/assignments/${aid}/confirm-all`, {}, ADMIN);
    /* Ben, Di and Hal need no decision. The five rows with an open review case are left for a TA
       to open (key match, wrong problem, student comment, late resubmission, duplicate), and the
       held student has nothing to confirm. */
    expect(all1.body).toEqual({ confirmed: 3, needReview: 5, notGraded: 0 });
    await refresh();
    expect(row('200002').confirmed_at).toBeTruthy();
    expect(row('200002').confirmed_by_email).toBe('gopeen1@newpaltz.edu');
    expect(row('200003').confirmed_at).toBeNull();
    const one = await put(`/api/grader/submissions/${cy.submission_id}/confirm`, { confirmed: true }, ADMIN);
    expect(one.body).toMatchObject({ confirmed: true });
    /* a change after confirming has to be confirmed again */
    await put(`/api/grader/submissions/${cy.submission_id}/late`, { days: 1 }, ADMIN);
    expect((await get(`/api/grader/submissions/${cy.submission_id}`, ADMIN)).body.confirmed_at).toBeNull();
    await put(`/api/grader/submissions/${cy.submission_id}/late`, { days: null }, ADMIN);
    await put(`/api/grader/submissions/${cy.submission_id}/confirm`, { confirmed: true }, ADMIN);
    expect((await put(`/api/grader/submissions/${ada.submission_id}/confirm`, { confirmed: false }, ADMIN)).body.confirmed).toBe(false);
    expect((await put(`/api/grader/submissions/${row('200009').submission_id}/confirm`, { confirmed: true }, ADMIN)).status).toBe(409);
  });

  it('exports: Brightspace scores, and a gradebook with the comments', async () => {
    const csv = (await get(`/api/grader/assignments/${aid}/export.csv`, ADMIN)).text.split('\r\n').filter(Boolean);
    expect(csv[0]).toBe('"OrgDefinedId","Lab 5 Points Grade","End-of-Line Indicator"');
    expect(csv).toContain('"200002","13","#"');
    expect(csv).toContain('"200008","0","#"');                                // nothing handed in
    expect(csv).toContain('"200009","","#"');                                 // held: no grade yet
    const confirmed = (await get(`/api/grader/assignments/${aid}/export.csv?confirmed=1`, ADMIN)).text.split('\r\n').filter(Boolean);
    expect(confirmed.map((l) => l.slice(1, 7))).toEqual(['OrgDef', '200002', '200003', '200004', '200008']);

    const book = await get(`/api/grader/assignments/${aid}/gradebook.csv`, ADMIN);
    expect(book.headers['content-type']).toMatch(/text\/csv/);
    const lines = book.text.split('\r\n').filter(Boolean);
    expect(lines[0]).toBe('"Student","OrgDefinedId","Submitted","c0401","c0402","c0403","c0405","Missing","Days Late","Late Excused","Late Penalty","Total","Out Of","Comment","Confirmed","Needs Review"');
    /* students with work by last name, then nothing handed in, then held */
    expect(lines.slice(1).map((l) => l.split('","')[1])).toEqual(['200001', '200002', '200003', '200004', '200005', '200006', '200007', '200008', '200009']);
    expect(lines[2]).toBe('"Ben Bravo","200002","Sep 30, 9:54 PM","0","-2","0","0","-2","0","No","0","13","15","Good work! -2: c0402 not submitted.","Yes",""');
    expect(lines[4]).toContain('"Oct 3, 12:15 AM","0","0","0","0","0","2","No","-4","11","15"');
    expect(lines[8]).toContain('"no submission","-2","-2","-2","-2","-8","","No","0","0","15","No submission was received for Lab 5');
    expect(lines[9]).toContain('"Ivy India","200009","no submission","","","","","","","Yes","0","pending","15","","No",""');
  });

  it('the class list can be edited, and the rows follow', async () => {
    let r = await post('/api/grader/roster', { term: 'Fall 2026', text: '200010, Jo Juliett\n200011\tKit Kilo\n', assignmentId: aid }, ADMIN);
    expect(r.status).toBe(201);
    expect(r.body.students).toHaveLength(11);
    await refresh();
    expect(row('200010')).toMatchObject({ is_missing: true, score: 0, student_name: 'Jo Juliett' });
    const kit = r.body.students.find((s) => s.org_defined_id === '200011');
    r = await del(`/api/grader/roster/${kit.id}?assignmentId=${aid}`, ADMIN);
    expect(r.body.students).toHaveLength(10);
    await refresh();
    expect(row('200011')).toBeUndefined();
    expect((await post('/api/grader/roster', { term: 'Fall 2026', text: 'not a student line' }, ADMIN)).status).toBe(400);
    expect((await post('/api/grader/roster', { text: '200012, X' }, ADMIN)).status).toBe(400);
    expect((await del('/api/grader/roster/999999', ADMIN)).status).toBe(404);
    /* a student who turns up in a later download stops being "missing" */
    await upload('/api/grader/submissions/import', brightspaceZip([{ id: '200010', name: 'Jo Juliett', submissions: [{ when: ON_TIME, files: all() }] }]), { assignmentId: String(aid) });
    await post(`/api/grader/assignments/${aid}/grade-all`, {}, ADMIN);
    await refresh();
    expect(row('200010')).toMatchObject({ is_missing: false, score: 15, feedback: 'Great work!' });
  });

  it('students see a policy grade only after it is confirmed', async () => {
    const r = await post('/api/submissions', { assignmentId: aid, files: [{ questionNumber: 1, name: 'c0401.a', content: prints('in g') }] }, STUDENT);
    expect(r.status).toBe(403);                                               // past the due date: closed
    const open = await post('/api/grader/assignments', {
      title: 'Lab 6', grading_mode: 'completion', questions: [{ number: 1, title: 'c0410', testCases: [{ name: 'o', stdin: '', expected_stdout: 'in g' }] }, { number: 2, title: 'c0411' }],
    }, ADMIN);
    const s = await post('/api/submissions', { assignmentId: open.body.id, files: [{ questionNumber: 1, name: 'c0410.a', content: prints('in g') }] }, STUDENT);
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ score: null, provisional: true, results: [{ name: 'o', passed: true }] });
    let mine = (await get('/api/submissions/mine', STUDENT)).body.find((x) => x.id === s.body.id);
    expect(mine).toMatchObject({ score: null, feedback: '' });
    const ta = (await get(`/api/grader/submissions/${s.body.id}`, ADMIN)).body;
    expect(ta).toMatchObject({ score: 13, feedback: 'Good work! -2: c0411 not submitted.' });
    await put(`/api/grader/submissions/${s.body.id}/confirm`, { confirmed: true }, ADMIN);
    mine = (await get('/api/submissions/mine', STUDENT)).body.find((x) => x.id === s.body.id);
    expect(mine).toMatchObject({ score: 13, feedback: 'Good work! -2: c0411 not submitted.' });
  });

  it('the policy routes are for TAs, and only for policy labs', async () => {
    const tests = await post('/api/grader/assignments', { title: 'by tests', testCases: [{ expected_stdout: '1' }] }, ADMIN);
    expect(tests.body.grading_mode).toBe('tests');
    expect((await post(`/api/grader/assignments/${tests.body.id}/confirm-all`, {}, ADMIN)).status).toBe(400);
    expect((await get(`/api/grader/assignments/${tests.body.id}/gradebook.csv`, ADMIN)).status).toBe(400);
    expect((await get(`/api/grader/assignments/${aid}/gradebook.csv`, STUDENT)).status).toBe(403);
    expect((await get('/api/grader/roster?term=Fall%202026', STUDENT)).status).toBe(403);
    expect((await post('/api/grader/run-key', { source: 'halt' }, STUDENT)).status).toBe(403);
  });
});

describe('machine code, written answers and answer keys', () => {
  const BIN = '1101000000000101 ; mov r0, 5\n1111000000000010 ; dout\n1111000000000001 ; nl\n1111000000000000 ; halt\n';
  const HEX = 'd005\nf002\nf001\nf000\n';

  it('runs a key so its output can be used as the expected output', async () => {
    const a = await post('/api/grader/run-key', { source: prints('in g') }, ADMIN);
    expect(a.body).toMatchObject({ stdout: 'in g\n', error: null });
    expect((await post('/api/grader/run-key', { source: BIN, ext: 'bin' }, ADMIN)).body.stdout).toBe('5\n');
    expect((await post('/api/grader/run-key', { source: HEX, ext: 'hex' }, ADMIN)).body.stdout).toBe('5\n');
    expect((await post('/api/grader/run-key', { source: '  bogus r0\n' }, ADMIN)).body).toMatchObject({ error: 'Invalid operation', phase: 'assemble', line: 1 });
    expect((await post('/api/grader/run-key', { source: 'x', ext: 'exe' }, ADMIN)).status).toBe(400);
    expect((await post('/api/grader/run-key', {}, ADMIN)).status).toBe(400);
  });

  it('a .bin or .hex answer is run, either file counts, and written answers are found in a shared document', async () => {
    const a = await post('/api/grader/assignments', {
      title: 'Lab 3', grading_mode: 'completion', due_at: '2026-09-17T03:59:00.000Z',
      questions: [
        { number: 1, title: 'Ch2 Q1', patterns: 'ch2q1, c2q1', testCases: [{ name: 'prints 5', stdin: '', expected_stdout: '5' }] },
        { number: 4, title: 'Ch2 Q4', patterns: 'ch2q4', testCases: [{ name: 'prints 5', stdin: '', expected_stdout: '5' }] },
        { number: 22, title: 'Q22', kind: 'written' },
        { number: 24, title: 'Q24', kind: 'written' },
        { number: 30, title: 'Bonus', kind: 'written', is_optional: true },
      ],
    }, ADMIN);
    const zip = brightspaceZip([
      { id: '300001', name: 'Lee Lima', submissions: [{ when: 'Sep 16, 2026 700 PM', files: {
        'ch2q1.bin': BIN, 'ch2q4.hex': HEX, 'written.txt': 'Q22: nothing prints, f000 runs first.\n\n24) 3000 f000\n' } }] },
      { id: '300002', name: 'Mo Mike', submissions: [{ when: 'Sep 16, 2026 700 PM', files: {
        'ch2q1.a': '        mov r0, 5\n        dout r0\n        nl\n        halt\n', 'ch2q1.bin': '0000000000000000\n', 'ch2q4.bin': '1101000000000110\n1111000000000010\n1111000000000000\n',
        'answers.docx': docx('Question 22: nothing prints.') } }] },
    ]);
    await upload('/api/grader/submissions/import', zip, { assignmentId: String(a.body.id) });
    await post(`/api/grader/assignments/${a.body.id}/grade-all`, {}, ADMIN);
    const rows = (await get(`/api/grader/assignments/${a.body.id}/results`, ADMIN)).body;
    const lee = rows.find((r) => r.org_defined_id === '300001');
    expect(lee).toMatchObject({ score: 15, feedback: 'Great work!', review: [] });
    expect(lee.questions.map((x) => [x.title, x.attempted, x.correct])).toEqual([['Ch2 Q1', true, true], ['Ch2 Q4', true, true], ['Q22', true, null], ['Q24', true, null], ['Bonus', false, null]]);
    expect(lee.files.find((f) => f.name === 'ch2q1.bin')).toMatchObject({ question_number: 1, is_text: 1 });

    const mo = rows.find((r) => r.org_defined_id === '300002');
    /* the .a is the one that is run when both are there; Q24 is not in the document */
    expect(mo.files.find((f) => f.name === 'ch2q1.a').question_number).toBe(1);
    expect(mo.files.find((f) => f.name === 'ch2q1.bin').question_number).toBeNull();
    expect(mo.questions.map((x) => [x.title, x.attempted, x.correct])).toEqual([['Ch2 Q1', true, true], ['Ch2 Q4', true, false], ['Q22', true, null], ['Q24', true, null], ['Bonus', false, null]]);
    expect(mo.score).toBe(15);
    expect(mo.feedback).toBe('Great work! One note: Ch2 Q4: it prints "6" where "5" is expected.');
    expect(mo.review).toEqual([expect.objectContaining({ code: 'check', decide: true, text: 'Q24: no answer labelled Q24 was found in answers.docx' })]);
  });

  it('an assembled .e keeps its bytes', async () => {
    const a = await post('/api/grader/assignments', { title: 'Lab 8', grading_mode: 'completion', questions: [{ number: 1, title: 'c0701' }] }, ADMIN);
    const bytes = Buffer.from([0x6f, 0x43, 0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a, 0x1a, 0x00, 0xf0]);
    await upload('/api/grader/submissions/import', brightspaceZip([{ id: '300003', name: 'Ned Nov', submissions: [{ when: 'Sep 16, 2026 700 PM', files: { 'c0701.e': bytes } }] }]), { assignmentId: String(a.body.id) });
    await post(`/api/grader/assignments/${a.body.id}/grade-all`, {}, ADMIN);
    const row = (await get(`/api/grader/assignments/${a.body.id}/results`, ADMIN)).body.find((r) => r.org_defined_id === '300003');
    const file = row.files[0];
    expect(file).toMatchObject({ name: 'c0701.e', is_text: 0, size: bytes.length });
    const got = await request(app()).get(`/api/grader/submissions/${row.submission_id}/files/${file.id}`).set(ADMIN).buffer(true).parse((res, cb) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(Buffer.compare(got.body, bytes)).toBe(0);
    expect(row).toMatchObject({ score: 15, feedback: 'Great work! One note: c0701 was uploaded as the assembled .e file, so the source could not be checked.' });
  });
});

/* The smallest thing Word would call a document. */
function docx(text) {
  const zip = new AdmZip();
  zip.addFile('word/document.xml', Buffer.from(`<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`));
  return zip.toBuffer();
}
