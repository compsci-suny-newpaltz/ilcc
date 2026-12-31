/* '\0' is the null character, as in the original lcc: a loop over a string
   compares with it. It used to be refused as an invalid escape. */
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
    s?.start();
  });
}

describe('character constants', () => {
  it("'\\0' is 0, next to the other escapes", async () => {
    expect(await run(`        mov r0, '\\0'
        dout r0
        nl
        mov r0, '\\n'
        dout r0
        nl
        mov r0, '0'
        dout r0
        nl
        halt
`)).toBe('0\n10\n48\n');
  });
  it('an escape that does not exist is still an error', async () => {
    await expect(run("        mov r0, '\\q'\n        halt\n")).rejects.toThrow(/escape/i);
  });
});
