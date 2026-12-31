/*
 * A new lab comes filled in: the lab list is in the repository, the answers
 * come from a zip staff upload. The answers here are made up.
 */
import { describe, it, expect } from 'vitest';
import AdmZip from 'adm-zip';
import request from 'supertest';
import { get, post, del, ADMIN, FACULTY, STUDENT, app } from './helpers.js';

/* A program that prints one line; `reads` numbers are asked for first. */
const prints = (text, reads = 0) => `${'        din r1\n'.repeat(reads)}        lea r0, msg\n        sout r0\n        nl\n        halt\nmsg:    .string "${text}"\n`;
const zipOf = (files) => { const z = new AdmZip(); for (const [name, text] of Object.entries(files)) z.addFile(name, Buffer.from(text)); return z.toBuffer(); };
const send = (url, zip, headers, fields = {}) => {
  let r = request(app()).post(url).set(headers);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('zip', zip, 'download.zip');
};
const upload = (files, headers = ADMIN) => send('/api/grader/answer-key', zipOf(files), headers);
const settings = async () => (await get('/api/grader/settings', ADMIN)).body;
const find = async (lab, questions = lab.questions) => (await post('/api/grader/answer-key/find', { title: lab.title, chapter: lab.chapter, questions }, ADMIN)).body.answers;

/* Laid out like the private repository's zip. */
const REPO = {
  'ilcc-answers-main/README.md': '# keys',
  'ilcc-answers-main/textbook/ch04/c0401.a': prints('SECRET one'),
  'ilcc-answers-main/textbook/ch04/c0401.c': 'int main() { return 0; }',
  'ilcc-answers-main/textbook/ch04/c0402.a': '; c0402.a\n; name:\n\n',                       // a template nobody filled in
  'ilcc-answers-main/textbook/ch06/c0601.a': prints('SECRET read', 1),
  'ilcc-answers-main/textbook/ch03/q12.a': prints('SECRET twelve'),
  'ilcc-answers-main/textbook/ch03/q22.txt': 'SECRET written answer',
  'ilcc-answers-main/textbook/ch12/q1.txt': 'SECRET chapter 12 problem 1',
  'ilcc-answers-main/c-practice/q1.c': '/* SECRET */ int main() { return 0; }',
  'ilcc-answers-main/labs/lab12/p1.a': prints('a module, not an answer'),
  'ilcc-answers-main/labs/lab12/q2.txt': 'SECRET lab 12 question 2',
};

describe('the labs of the course', () => {
  it('every lab can be saved as it comes, before there is a key', async () => {
    const s = await settings();
    expect(s.labs.map((l) => l.title)).toEqual(Array.from({ length: 13 }, (_, i) => `Lab ${i + 1}`));
    expect(s).toMatchObject({ next_lab: 'Lab 1', answer_key: { files: 0 } });
    for (const lab of s.labs) {
      expect(await find(lab)).toEqual(lab.questions.map(() => null));
      const r = await post('/api/grader/assignments', { title: lab.title, chapter: lab.chapter, grading_mode: 'completion', due_at: '2020-01-01T05:00:00Z', questions: lab.questions }, ADMIN);
      expect(r.status).toBe(201);
      expect(r.body.questions.map((q) => q.title)).toEqual(lab.questions.map((q) => q.title));
      await del(`/api/grader/assignments/${r.body.id}`, ADMIN);
    }
  });

  it('a new assignment opens on the lab after the last one made this term', async () => {
    const make = async (title, due_at) => (await post('/api/grader/assignments', { title, due_at, questions: [] }, ADMIN)).body.id;
    const ids = [await make('Lab 9', '2020-01-01T05:00:00Z')];                                    // an earlier term
    expect((await settings()).next_lab).toBe('Lab 1');
    ids.push(await make('Lab 3 (stack)', new Date(Date.now() + 86400000).toISOString()));
    expect((await settings()).next_lab).toBe('Lab 4');
    ids.push(await make('Lab 13', new Date(Date.now() + 86400000).toISOString()));
    expect((await settings()).next_lab).toBe('Lab 1');                                            // the last lab is made: back to one that was skipped
    for (const id of ids) await del(`/api/grader/assignments/${id}`, ADMIN);
  });
});

describe('the answer key', () => {
  it('is uploaded as the zip of the private repository', async () => {
    const r = await upload(REPO);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ added: 8, files: 8 });
    expect((await settings()).answer_key).toEqual({ files: 8, updated_at: r.body.updated_at });
    expect((await upload({ 'notes/readme.md': 'nothing here' })).status).toBe(400);
    expect((await send('/api/grader/answer-key', Buffer.from('not a zip'), ADMIN)).status).toBe(400);
  });

  it('gives each question its answer, and a book program its expected output', async () => {
    const { labs } = await settings();
    const lab = (n) => labs[n - 1];
    const byTitle = async (l) => { const a = await find(l); return Object.fromEntries(l.questions.map((q, i) => [q.title, a[i]])); };
    const five = await byTitle(lab(5));
    expect(five.c0401).toEqual({ key_text: prints('SECRET one'), testCases: [{ name: 'output', stdin: '', expected_stdout: 'SECRET one\n' }] });
    expect(five.c0402).toBeNull();
    expect((await byTitle(lab(7))).c0601.testCases).toEqual([{ name: 'output', stdin: '50', expected_stdout: 'SECRET read\n' }]);
    const four = await byTitle(lab(4));
    expect(four['Ch3 Q12']).toEqual({ key_text: prints('SECRET twelve'), testCases: [] });         // students word their own output
    expect(four['Ch3 Q22']).toEqual({ key_text: 'SECRET written answer', testCases: [] });
    expect((await byTitle(lab(1)))['C practice 1'].key_text).toContain('int main');
    /* Lab 12's question 1 is not chapter 12's problem 1. */
    expect((await find(lab(12))).map((a) => a?.key_text)).toEqual([undefined, 'SECRET lab 12 question 2']);
    expect((await byTitle(lab(13)))['Ch12 Q1'].key_text).toContain('chapter 12');
    /* Questions added by hand: a bare number is a problem of the lab's chapter, and a key that asks for input nobody gave has no output to expect. */
    expect(await find({ title: 'Homework', chapter: 3 }, [{ title: '', number: 12, kind: 'program' }, { title: 'c0601', number: 1 }, { title: 'c0999', number: 2 }]))
      .toEqual([{ key_text: prints('SECRET twelve'), testCases: [] }, { key_text: prints('SECRET read', 1), testCases: [] }, null]);
  });

  it("one lab's solutions can be added on their own", async () => {
    const r = await upload({ 'Lab4/Solutions/q14.a': prints('fourteen'), 'Lab4/Solutions/q12.a': prints('twelve again'), '__MACOSX/Lab4/Solutions/q17.a': prints('junk') });
    expect(r.body).toMatchObject({ added: 2, files: 10 });
    const lab = (await settings()).labs[3];
    expect((await find(lab)).map((a) => a?.key_text)).toEqual([prints('twelve again'), prints('fourteen'), undefined, 'SECRET written answer', undefined, undefined]);
  });

  it('is for staff only: students never get it, not even from a lab that is filled in with it', async () => {
    const lab = (await settings()).labs[4];
    const answers = await find(lab);
    const made = await post('/api/grader/assignments', { title: lab.title, grading_mode: 'completion', due_at: new Date(Date.now() + 86400000).toISOString(),
      questions: lab.questions.map((q, i) => ({ ...q, ...answers[i] })) }, ADMIN);
    expect(made.body.questions[0]).toMatchObject({ title: 'c0401', key_text: prints('SECRET one'), testCases: [{ expected_stdout: 'SECRET one\n' }] });

    expect((await get('/api/grader/settings', FACULTY)).status).toBe(200);
    for (const [who, status] of [[STUDENT, 403], [{}, 401]]) {
      expect((await get('/api/grader/settings', who)).status).toBe(status);
      expect((await post('/api/grader/answer-key/find', { questions: lab.questions }, who)).status).toBe(status);
      expect((await upload({ 'c0401.a': prints('mine') }, who)).status).toBe(status);
      expect((await get(`/api/grader/assignments/${made.body.id}`, who)).status).toBe(status);
    }
    /* What a student gets back when handing the lab in, and can open after that. */
    const mine = await post('/api/submissions', { assignmentId: made.body.id, source: prints('my work') }, STUDENT);
    expect(mine.status).toBe(201);
    expect(mine.text).not.toContain('SECRET');
    for (const url of ['/api/assignments/open', '/api/submissions/mine', '/api/grader/labs']) {
      const r = await get(url, STUDENT);
      expect(r.status).toBe(200);
      expect(r.text).not.toContain('SECRET');
    }
    expect((await get('/api/assignments/open', STUDENT)).text).toContain('Lab 5');
  });
});
