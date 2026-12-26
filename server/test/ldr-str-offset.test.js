/* `ldr r0, r1` and `str r0, r1` with no offset mean offset 0, as in the
   original lcc. They used to assemble to nothing at all, without an error,
   so every later word sat one address early and the program ran on, wrong.
   (lcc 6.0 gives the same bytes for both spellings and prints 7, 8.) */
import { describe, it, expect } from 'vitest';
import { createRunSession } from '../src/services/runner.js';

function run(source) {
  return new Promise((resolve, reject) => {
    let out = '';
    const s = createRunSession(source, {
      onOutput: (t) => { out += t; },
      onInputRequest: () => s.provideInput(''),
      onDone: () => resolve(out),
      onError: (m) => reject(new Error(m)),
    }, { echoInput: false });
    s.start();
  });
}

const program = (offset) => `        lea r1, x
        ldr r0, r1${offset}     ; load x
        dout r0
        nl
        add r0, r0, 1
        str r0, r1${offset} ; store it back
        ldr r2, r1, 0
        dout r2
        nl
        halt
x:      .word 7
`;

describe('ldr / str without an offset', () => {
  it('assemble as offset 0', async () => {
    expect(await run(program(''))).toBe('7\n8\n');
  });
  it('and the written-out form still does the same', async () => {
    expect(await run(program(', 0'))).toBe('7\n8\n');
  });
  it('an offset that is given is still used', async () => {
    expect(await run('        lea r1, x\n        ldr r0, r1, 1\n        dout r0\n        nl\n        halt\nx:      .word 7\ny:      .word 9\n')).toBe('9\n');
  });
});
