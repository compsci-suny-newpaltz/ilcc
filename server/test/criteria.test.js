/* The lab grading policy as pure functions: lateness, attempts, file names, score and comment. */
import { describe, it, expect } from 'vitest';

const c = require('../src/services/criteria');

const TZ = 'America/New_York';
const at = (m, d, hh, mm, y = 2026) => c.zonedTime({ y, m, d, hh, mm }, TZ).toISOString();

describe('time in the course zone', () => {
  it('reads a wall-clock time in the course zone, summer and winter', () => {
    expect(at(10, 7, 23, 59)).toBe('2026-10-08T03:59:00.000Z');   // EDT, UTC-4
    expect(at(12, 2, 23, 59)).toBe('2026-12-03T04:59:00.000Z');   // EST, UTC-5
  });

  it('counts full days only: less than a day late is not late', () => {
    const due = at(10, 7, 23, 59);
    expect(c.fullDaysLate(at(10, 7, 21, 0), due, TZ)).toBe(0);     // early
    expect(c.fullDaysLate(at(10, 7, 23, 59), due, TZ)).toBe(0);    // on the minute
    expect(c.fullDaysLate(at(10, 8, 0, 20), due, TZ)).toBe(0);     // 21 minutes late
    expect(c.fullDaysLate(at(10, 8, 23, 58), due, TZ)).toBe(0);    // one minute short of a day
    expect(c.fullDaysLate(at(10, 9, 0, 15), due, TZ)).toBe(1);     // 1 day 16 minutes
    expect(c.fullDaysLate(at(10, 21, 12, 0), due, TZ)).toBe(13);
    expect(c.fullDaysLate(null, due, TZ)).toBe(0);
    expect(c.fullDaysLate(at(10, 9, 0, 15), null, TZ)).toBe(0);
  });

  it('a day is a calendar day across the clock change', () => {
    const due = at(10, 31, 23, 59);                                // clocks go back on Nov 1, 2026
    expect(c.fullDaysLate(at(11, 1, 23, 30), due, TZ)).toBe(0);    // 24.5 hours later, still the same "day"
    expect(c.fullDaysLate(at(11, 2, 0, 5), due, TZ)).toBe(1);
  });

  it('formats dates the way the comments write them, and names the term', () => {
    expect(c.fmtDay(at(10, 7, 23, 59), TZ)).toBe('Oct 7');
    expect(c.fmtMoment(at(10, 9, 0, 15), TZ)).toBe('Oct 9, 12:15 AM');
    expect(c.termOf(at(10, 7, 23, 59), TZ)).toBe('Fall 2026');
    expect(c.termOf(at(2, 9, 23, 59), TZ)).toBe('Spring 2026');
    expect(c.termOf(at(7, 1, 12, 0), TZ)).toBe('Summer 2026');
  });
});

describe('file names → questions', () => {
  const lab5 = ['c0401', 'c0402', 'c0403', 'c0405'].map((t, i) => ({ number: i + 1, title: t, kind: 'program', patterns: '' }));
  const f = (name, questionNumber = null, extra = {}) => ({ name, ext: name.split('.').pop().toLowerCase(), questionNumber, ...extra });

  it('a skipped program no longer shifts the ones after it', () => {
    /* The old importer numbered these 1, 2, 3 in alphabetical order, so c0403 was graded as c0402. */
    const { byName, strays } = c.assignFiles([f('c0401.a'), f('c0403.a'), f('c0405.a')], lab5);
    expect(byName['c0401.a'].number).toBe(1);
    expect(byName['c0403.a'].number).toBe(3);
    expect(byName['c0405.a'].number).toBe(4);
    expect(strays).toEqual([]);
  });

  it('finds the program id anywhere in the name, but not inside a longer number', () => {
    const { byName } = c.assignFiles([f('Lab5_C0401 (1).a'), f('lab5-c0402-final.a'), f('c04031.a')], lab5);
    expect(byName['Lab5_C0401 (1).a'].number).toBe(1);
    expect(byName['lab5-c0402-final.a'].number).toBe(2);
    expect(byName['c04031.a']).toBeUndefined();
  });

  it('prefers the .a over a listing or a C file with the same name', () => {
    const { byName } = c.assignFiles([f('c0401.c'), f('c0401.lst'), f('c0401.a')], lab5);
    expect(byName['c0401.a'].number).toBe(1);
    expect(byName['c0401.c']).toBeUndefined();
    expect(byName['c0401.lst']).toBeUndefined();
  });

  it('a neighbouring problem is a stray, and is matched to the question it replaced', () => {
    const { byName, strays } = c.assignFiles([f('c0401.a'), f('c0402.a'), f('c0403.a'), f('c0404.a')], lab5);
    expect(byName['c0404.a']).toBeUndefined();
    expect(strays).toEqual([{ name: 'c0404.a', id: 'c0404' }]);
    expect(c.strayFor(lab5[3], strays)).toMatchObject({ name: 'c0404.a' });
    expect(c.strayFor(lab5[0], [{ name: 'c0412.a', id: 'c0412' }])).toBeNull();   // not a neighbour
  });

  it('numbered questions still go by the number in the name', () => {
    const lab4 = [5, 12, 17].map((n) => ({ number: n, title: `Q${n}`, kind: 'program', patterns: '' }));
    const { byName, strays } = c.assignFiles([f('ch3p5.a', 5), f('lab4Q12.a', 12), f('lab4q16.a', 16)], lab4);
    expect(byName['ch3p5.a']).toMatchObject({ number: 5, by: 'number' });
    expect(byName['lab4Q12.a'].number).toBe(12);
    expect(strays).toEqual([{ name: 'lab4q16.a', id: 'Q16' }]);
    expect(c.strayFor(lab4[2], strays)).toMatchObject({ name: 'lab4q16.a' });
  });

  it('guesses by alphabetical order only when every program is there', () => {
    const lab4 = [5, 12, 17].map((n) => ({ number: n, title: `Q${n}`, kind: 'program', patterns: '' }));
    const guessed = (name, n) => f(name, n, { questionGuessed: true });
    const all = c.assignFiles([guessed('first.a', 1), guessed('second.a', 2), guessed('third.a', 3)], lab4);
    expect(Object.values(all.byName).map((x) => [x.number, x.by])).toEqual([[5, 'order'], [12, 'order'], [17, 'order']]);
    const two = c.assignFiles([guessed('first.a', 1), guessed('second.a', 2)], lab4);
    expect(two.byName).toEqual({});
  });

  it('a lab with problems of two chapters: 204 is problem 4 of chapter 2', () => {
    const lab3 = [201, 204, 206, 301, 303, 304].map((n) => ({ number: n, title: `Ch${Math.floor(n / 100)} Q${n % 100}`, kind: 'program', patterns: `ch${Math.floor(n / 100)}q${n % 100}` }));
    const numbers = (files) => Object.fromEntries(Object.entries(c.assignFiles(files, lab3).byName).map(([name, x]) => [name, x.number]));
    /* the name says the chapter */
    expect(numbers([f('ch2_q4.bin', 4), f('ch3_q4.a', 4), f('chpt3_problem1.a', 1), f('labIII2_1.a', 1)]))
      .toEqual({ 'ch2_q4.bin': 204, 'ch3_q4.a': 304, 'chpt3_problem1.a': 301, 'labIII2_1.a': 201 });
    /* it does not: machine code is chapter 2, a program chapter 3, and what is left over takes the other */
    expect(numbers([f('q1.a', 1), f('q1.bin', 1), f('q3.a', 3), f('q6.bin', 6)])).toEqual({ 'q1.a': 301, 'q1.bin': 201, 'q3.a': 303, 'q6.bin': 206 });
    expect(numbers([f('q5.a', 5)])).toEqual({});
    /* the assembled copy of a program is a second file for the question, not a wrong problem */
    expect(c.assignFiles([f('q6.a', 6), f('q6.bin', 6)], lab3)).toMatchObject({ byName: { 'q6.a': { number: 206 } }, extras: [{ name: 'q6.bin', number: 206 }], strays: [] });
  });

  it('a pattern can be a whole file name', () => {
    const lab1 = [{ number: 101, title: 'C practice 1', kind: 'written', patterns: 'q1.c, practice1' }, { number: 1, title: 'Ch1 Q1', kind: 'written', patterns: '' }];
    const { byName } = c.assignFiles([f('q1.c', 1), f('q1.txt', 1)], lab1);
    expect(byName['q1.c'].number).toBe(101);
    expect(byName['q1.txt'].number).toBe(1);
    expect(c.nameCovers('lab1_q1.c', lab1[0])).toBe(true);
    expect(c.nameCovers('q1.pdf', lab1[0])).toBe(false);
    expect(c.mentions('q1 c is a language', lab1[0])).toBe(false);
    expect(c.mentions('C Practice 1:\nint main()', lab1[0])).toBe(true);
  });

  it('reads the questions a file name claims', () => {
    expect(c.numbersIn('ch3q24-25.txt')).toEqual([24, 25]);
    expect(c.numbersIn('lab4 q5, q12.a')).toEqual([5, 12]);
    expect(c.numbersIn('Lab4Questions.txt')).toEqual([]);
    expect(c.nameCovers('ch3q24-25.txt', { number: 25, title: 'Q25' })).toBe(true);
    expect(c.nameCovers('ch3q24-25.txt', { number: 22, title: 'Q22' })).toBe(false);
  });
});

describe('was the question attempted?', () => {
  const prog = { number: 1, title: 'c0401', kind: 'program' };
  const text = (name, content) => ({ name, ext: name.split('.').pop(), is_text: 1, content_text: content, size: content.length });
  const blob = (name, size = 2048) => ({ name, ext: name.split('.').pop(), is_text: 0, content_text: null, size });

  it('no file, an empty file or a comment-only template is not an attempt', () => {
    expect(c.evidence(prog, null).attempted).toBe(false);
    expect(c.evidence(prog, text('c0401.a', ''))).toMatchObject({ attempted: false, reason: 'c0401.a has no code in it' });
    expect(c.evidence(prog, text('c0401.a', '; c0401.a\n; your name here\n\n')).attempted).toBe(false);
  });

  it('real code counts even when it is wrong or will not assemble', () => {
    expect(c.evidence(prog, text('c0401.a', 'main: push lr\n  printf("hi")\n  ret\n')).attempted).toBe(true);
    const tiny = c.evidence(prog, text('c0401.a', '  halt ; done\n'));
    expect(tiny.attempted).toBe(true);
    expect(tiny.flags[0]).toMatchObject({ code: 'tiny' });
  });

  it('hand-written machine code counts; a semicolon inside a string is not a comment', () => {
    expect(c.evidence(prog, text('q1.bin', '0010 0000 0000 0010 ; ld\n1111000000000000\n')).attempted).toBe(true);
    expect(c.evidence(prog, text('q1.hex', '2002\nf000\n')).attempted).toBe(true);
    expect(c.codeLines('msg: .string "a;b" ; note\n; only a comment\n')).toEqual(['msg: .string "a;b"']);
  });

  it('formatting problems are a note, never a deduction', () => {
    const asTxt = c.evidence(prog, text('c0401.txt', 'main: lea r0, m\n  sout r0\n  halt\nm: .string "in g"\n'));
    expect(asTxt).toMatchObject({ attempted: true, note: 'c0401 was submitted as a .txt file instead of a .a file' });
    expect(c.evidence(prog, blob('c0401.e'))).toMatchObject({ attempted: true });
  });

  it('only the C file is not a translation; what cannot be read goes to a TA', () => {
    const onlyC = c.evidence(prog, text('c0401.c', '#include <stdio.h>\nint main() { return 0; }\n'));
    expect(onlyC.attempted).toBe(false);
    expect(onlyC.flags[0]).toMatchObject({ code: 'c_only' });
    const pdf = c.evidence(prog, blob('c0401.pdf'));
    expect(pdf.attempted).toBeNull();
    expect(pdf.flags[0]).toMatchObject({ code: 'check', decide: true });
  });

  it('written answers: found by label in a shared document, or handed to a TA', () => {
    const q22 = { number: 22, title: 'Q22', kind: 'written' };
    const doc = (name, t, readable = true) => ({ name, ext: name.split('.').pop(), readable, text: t });
    expect(c.evidence(q22, null, [doc('answers.txt', '17) ...\n22) my answer to this one\n')]).attempted).toBe(true);
    expect(c.evidence(q22, null, [doc('answers.txt', 'Question 22: my answer')]).attempted).toBe(true);
    expect(c.evidence(q22, null, [doc('ch3q22-25.txt', 'no labels in here')]).attempted).toBe(true);        // the name says so
    expect(c.evidence(q22, null, [doc('answers.txt', '24. my table')]).attempted).toBeNull();              // maybe unlabelled
    expect(c.evidence(q22, null, [doc('Lab4A.pdf', '', false)]).attempted).toBeNull();                      // unreadable
    expect(c.evidence(q22, null, [doc('ch3p5.a', '; Q22 is mentioned in a program')]).attempted).toBe(false);
    expect(c.evidence(q22, null, []).attempted).toBe(false);
    expect(c.evidence(q22, text('q22.txt', 'my answer')).attempted).toBe(true);
  });

  it('spots the same program twice and a copy of the key', () => {
    /* comments, blank lines, spacing and case do not make a program different */
    expect(c.sameProgram('  mov r0, 1 ; one\n\n  halt\n', 'MOV r0,  1\n  HALT ; stop\n')).toBe(true);
    expect(c.sameProgram('  mov r0, 1\n  halt\n', '  mov r0, 2\n  halt\n')).toBe(false);
    expect(c.sameProgram('; nothing\n', '; nothing\n')).toBe(false);                            // two empty files are not "the same program"
    const key = Array.from({ length: 12 }, (_, i) => `  add r${i % 8}, r0, 1 ; step ${i}`).join('\n');
    expect(c.keyMatch(key, key)).toEqual({ same: 12, total: 12 });
    expect(c.keyMatch(key.replace(/; step/g, '; my step'), key)).toBeNull();
    expect(c.keyMatch(key.replace(/ {2}add /g, '\tadd\t'), key)).toBeNull();                    // the same right answer, typed by someone else
    expect(c.keyMatch('  halt\n', '  halt\n')).toBeNull();                                    // trivial files prove nothing
  });
});

describe('what went wrong, in one line', () => {
  const run = (o) => ({ name: 't', passed: false, error: null, phase: null, line: null, timedOut: false, inputExhausted: false, diff: [], ...o });
  it('covers the usual failures', () => {
    expect(c.runNote('c0403', [run({ passed: true })], true)).toBe('');
    expect(c.runNote('c0403', [run({ phase: 'assemble', error: 'Invalid operation', line: 7 })], true)).toBe('c0403 does not assemble (line 7: Invalid operation)');
    expect(c.runNote('c0403', [run({ phase: 'run', error: 'Runtime error: Possible infinite loop' })], true)).toBe('c0403 never halts');
    expect(c.runNote('c0403', [run({ diff: [{ line: 1, expected: '1 2 3', actual: '1 2' }] })], true)).toBe('c0403: it prints "1 2" where "1 2 3" is expected');
    expect(c.runNote('c0403', [run({ diff: [{ line: 2, expected: 'goodbye', actual: null }] })], true)).toBe('c0403 stops before printing "goodbye"');
    /* with no expected output there is nothing to compare, only crashes are reported */
    expect(c.runNote('c0403', [run({ passed: true })], false)).toBe('');
  });
});

describe('score and comment', () => {
  const assignment = { title: 'Lab 5', points: 15, question_penalty: 2, late_penalty: 2, due_at: at(9, 30, 23, 59) };
  const q = (id, title, mark, extra = {}) => ({ id, number: id, title, kind: 'program', is_optional: 0, mark: { attempted: 1, flags: [], reason: '', note: '', ...mark }, ...extra });
  const onTime = { is_missing: 0, turned_in_at: at(9, 30, 21, 0), late_excused: 0, late_days_override: null, student_comment: '', folders: [] };
  const settle = (questions, submission = onTime) => c.settle({ assignment, submission, questions, timeZone: TZ });

  it('everything attempted is full marks, right or wrong', () => {
    const r = settle([q(1, 'c0401', {}), q(2, 'c0402', { correct: 0, note: 'c0402: it prints "up" where "hello" is expected' })]);
    expect(r.score).toBe(15);
    expect(r.comment).toBe('Great work! One note: c0402: it prints "up" where "hello" is expected.');
    expect(settle([q(1, 'c0401', {})]).comment).toBe('Great work!');
    expect(settle([q(1, 'c0401', { note: 'a' }), q(2, 'c0402', { note: 'b' })]).comment).toBe('Great work! A few notes: a; b.');
  });

  it('-2 per question not attempted, each one spelled out', () => {
    const r = settle([q(1, 'c0401', {}), q(2, 'c0402', { attempted: 0 }), q(3, 'c0403', { note: 'c0403 never halts' }),
      q(4, 'c0405', { attempted: 0, reason: 'c0404.a was submitted instead' })]);
    expect(r.score).toBe(11);
    expect(r.comment).toBe('Good work! -2: c0402 not submitted. -2: c0405 not submitted (c0404.a was submitted instead). Notes: c0403 never halts.');
    expect(c.deductionsAddUp(r.comment, 15, r.score)).toBe(true);
    expect(r.missing).toEqual([2, 4]);
  });

  it('-2 per full day late, with the dates; an exception removes it', () => {
    const late = { ...onTime, turned_in_at: at(10, 2, 0, 15) };              // 1 day 16 minutes after Sep 30, 11:59 PM
    const r = settle([q(1, 'c0401', {})], late);
    expect(r.score).toBe(13);
    expect(r.comment).toBe('Good work! -2: submitted 1 day after the Sep 30 deadline (Oct 2, 12:15 AM).');
    expect(r.late).toMatchObject({ days: 1, auto: 1, excused: false, penalty: 2 });

    const excused = settle([q(1, 'c0401', {})], { ...late, late_excused: 1 });
    expect(excused.score).toBe(15);
    expect(excused.comment).toBe('Great work! Late submission excused per our emails.');

    const underADay = settle([q(1, 'c0401', {})], { ...onTime, turned_in_at: at(10, 1, 8, 41) });
    expect(underADay.score).toBe(15);
    expect(underADay.comment).toBe('Great work!');

    const override = settle([q(1, 'c0401', {})], { ...late, late_days_override: 0 });
    expect(override).toMatchObject({ score: 15, late: { days: 0, auto: 1 } });
  });

  it('never below 0, and the written amounts still cover the whole 15', () => {
    const veryLate = { ...onTime, turned_in_at: at(10, 15, 12, 0) };          // 14 full days
    const r = settle([q(1, 'c0401', {}), q(2, 'c0402', { attempted: 0 })], veryLate);
    expect(r.score).toBe(0);
    expect(r.comment).toContain('-28: submitted 14 days after the Sep 30 deadline (Oct 15, 12:00 PM).');
    expect(c.deductionsAddUp(r.comment, 15, 0)).toBe(true);
  });

  it('no submission is 0 with the standard comment; an excused student stays pending', () => {
    const none = settle([q(1, 'c0401', {})], { ...onTime, is_missing: 1, turned_in_at: null });
    expect(none.score).toBe(0);
    expect(none.comment).toBe('No submission was received for Lab 5, so the score is 0/15. If this is a mistake or you have an extension, let me know.');
    expect(c.deductionsAddUp(none.comment, 15, 0)).toBe(true);
    const held = settle([q(1, 'c0401', {})], { ...onTime, is_missing: 1, turned_in_at: null, late_excused: 1 });
    expect(held).toMatchObject({ score: null, pending: true, comment: '' });
  });

  it('optional questions never cost points', () => {
    const r = settle([q(1, 'c0902', {}), q(2, 'c0906', { attempted: 0 }, { is_optional: 1 })]);
    expect(r).toMatchObject({ score: 15, comment: 'Great work!' });
  });

  it('what the autograder cannot tell counts as attempted, and is listed for a TA', () => {
    const unsure = q(1, 'Q22', { attempted: null, flags: [{ code: 'check', text: 'Q22: look in Lab4A.pdf', decide: true }] }, { kind: 'written' });
    const r = settle([unsure]);
    expect(r.score).toBe(15);
    expect(r.review).toEqual([{ code: 'check', text: 'Q22: look in Lab4A.pdf', questionId: 1, decide: true }]);

    const no = settle([{ ...unsure, mark: { ...unsure.mark, attempted_by_ta: 0 } }]);
    expect(no.score).toBe(13);
    expect(no.comment).toBe('Good work! -2: Q22 not attempted.');
    expect(no.review.filter((x) => x.code === 'check')).toEqual([]);          // decided: no longer open

    const yes = settle([{ ...q(2, 'c0402', { attempted: 0 }), mark: { attempted: 0, attempted_by_ta: 1, flags: [], reason: '', note: '' } }]);
    expect(yes.score).toBe(15);
  });

  it('raises the cases only a person can weigh', () => {
    const twice = { ...onTime, turned_in_at: at(10, 3, 13, 10), folders: [{ when: at(9, 30, 21, 54) }, { when: at(10, 3, 13, 10) }], student_comment: 'Can I get an extension?' };
    const r = settle([q(1, 'c0401', {})], twice);
    expect(r.score).toBe(11);                                                  // 2 full days, counted from the last one
    expect(r.review.map((x) => x.code)).toEqual(['resubmitted_late', 'student_comment']);
    expect(r.review[0].text).toContain('first on Sep 30, 9:54 PM (on time), again on Oct 3, 1:10 PM');
    const noTime = settle([q(1, 'c0401', {})], { ...onTime, turned_in_at: null });
    expect(noTime.review.map((x) => x.code)).toEqual(['no_time']);
  });

  it('cross-checks a hand-edited comment against the score', () => {
    expect(c.deductionsAddUp('Good work! -2: Q3 not answered. -4: submitted 2 days late.', 15, 9)).toBe(true);
    expect(c.deductionsAddUp('Good work! -2: Q3 not answered.', 15, 9)).toBe(false);
    expect(c.deductionsAddUp('Great work!', 15, 15)).toBe(true);
    expect(c.deductionsAddUp('Great work! Note: r0 holds -1.', 15, 15)).toBe(true);
  });
});
