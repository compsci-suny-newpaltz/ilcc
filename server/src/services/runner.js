/*
 * runner.js — Run-to-completion service.
 *
 * Assembles source code from a string, loads it into the interpreter,
 * and runs it until the program finishes or needs user input.
 *
 * Usage:
 *   const session = createRunSession(sourceCode, callbacks);
 *   session.start();                  // begin execution
 *   session.provideInput('42');       // resume after an input_request
 *   session.cleanup();                // delete temp files
 *
 * Callbacks:
 *   onOutput(text)     — called on every write (AOUT, DOUT, SOUT, etc.)
 *   onInputRequest()   — called when the program hits SIN/DIN with no buffered input
 *   onDone()           — called when the program halts normally
 *   onError(message, detail) — called on assembly or runtime errors;
 *                        detail = { phase: 'assemble' | 'run', line?, text? }
 *
 * options.ext ('a' by default) may be 'bin' or 'hex' to load hand-written
 * machine code the same way the lcc command does.
 */

const fs     = require('fs');
const path   = require('path');
const os     = require('os');
const crypto = require('crypto');

const Assembler   = require('../web_ilcc/assembler');
const Interpreter = require('../web_ilcc/interpreter');

/* options.echoInput (default true): echo consumed stdin into output like a tty.
   The autograder passes false so expected_stdout needn't include the inputs. */
function createRunSession(sourceCode, callbacks, options = {}) {
  const { onOutput, onInputRequest, onDone, onError } = callbacks;
  const { echoInput = true, loadPoint = 0 } = options;
  const ext = ['bin', 'hex'].includes(options.ext) ? options.ext : 'a';

  /* ── 1. Write source to a temp .a (or .bin / .hex) file ── */
  const id    = crypto.randomUUID();
  const aPath = path.join(os.tmpdir(), `lcc-${id}.${ext}`);
  let   ePath = null;

  fs.writeFileSync(aPath, sourceCode, 'utf8');

  /* ── 2. Assemble .a → .e ── */
  const assembler = new Assembler();
  try {
    assembler.main([aPath]);
    ePath = assembler.outputFileName;
  } catch (err) {
    cleanup();
    /* The assembler stops at the first error, so its line counter is where it happened. */
    const line = ext === 'a' && assembler.errors?.length && assembler.lineNum > 0 ? assembler.lineNum : null;
    onError(err.message, { phase: 'assemble', line, text: line ? String(assembler.currentLine ?? '').trim() : '' });
    return null;
  }

  /* ── 3. Create and configure the interpreter ── */
  const interp = new Interpreter();
  interp.loadPoint = loadPoint;
  interp.onOutput = onOutput;
  interp.onInputRequest = onInputRequest;
  interp.echoInput = echoInput;
  interp.loadExecutableFile(ePath);

  /* ── Helpers ── */

  function cleanup() {
    try { fs.unlinkSync(aPath); } catch {}
    if (ePath) { try { fs.unlinkSync(ePath); } catch {} }
  }

  /* Run the interpreter to completion. Suspends automatically at input
     instructions and resumes when provideInput() resolves the promise. */
  async function run() {
    try {
      while (interp.running) {
        await interp.handleSteps(1);
      }
    } catch (err) {
      cleanup();
      onError(`Runtime error: ${err.message}`, { phase: 'run' });
      return;
    }
    cleanup();
    onDone();
  }

  /* ── Public session API ── */
  return {
    start() {
      run();  // fire and forget — errors handled inside run()
    },

    /* Called when the user submits input in the terminal. */
    provideInput(text) {
      interp.inputBuffer += text + '\n';
      if (interp._inputResolve) {
        const resolve = interp._inputResolve;
        interp._inputResolve = null;
        resolve();
      }
    },

    cleanup,
  };
}

module.exports = { createRunSession };
