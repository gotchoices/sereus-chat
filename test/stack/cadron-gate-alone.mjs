/**
 * cadron-gate-alone.mjs — does a cadron left alone ever run a strand without a table the founder
 * wrote? (gotchoices/sereus#101)
 *
 * THE CASE. The inviter makes an invitation, and its cadron (a server-class member of its party)
 * is still fetching the new strand when the inviter goes away. Left alone, the cadron's
 * first-sync gate must either stay shut (it lacks data, and says so) or open with every table it
 * needs. Since 3.0 at least, the gate can open on an empty read once the cadron's cohort has
 * collapsed to itself: it then runs the strand without `Strand.Manager` and refuses every join
 * (`host-strand-invite-refused`).
 *
 * WHAT THIS SCRIPT DOES. Runs chat's diagnostic `member-start-alone.diag.test.ts` in
 * `STOP=sweep` mode (packages/core, through vitest, so it uses the core's own test party and
 * cadre member). For each stop moment just after a commit of the strand is held elsewhere, a
 * fresh inviter and cadron; the inviter stops at that moment, and the cadron must not end up
 * active without its `Strand.Manager` row.
 *
 * Probabilistic: whether an attempt lands in the window (Header held, Manager not) is timing. A
 * failure is conclusive; a pass is weaker evidence. SWEEP_MS widens or shifts the moments.
 *
 * Exit 0 = no attempt ran the strand without Manager. Exit 1 = one did (the bug).
 * Exit 3 = the rig failed (setup, timeouts), with the diagnostic's output above.
 *
 *   node cadron-gate-alone.mjs
 *   SWEEP_MS=0,25,50,75,100 node cadron-gate-alone.mjs
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const core = join(fileURLToPath(new URL('.', import.meta.url)), '../../packages/core');
const child = spawn('npx', ['vitest', 'run', 'src/sereus/member-start-alone.diag.test.ts'], {
  cwd: core,
  env: { ...process.env, STOP: 'sweep' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
for (const s of [child.stdout, child.stderr]) {
  s.setEncoding('utf8').on('data', (d) => { out += d; process.stdout.write(d); });
}
child.on('exit', (code) => {
  if (/ACTIVE WITHOUT Manager/.test(out)) {
    console.log('\nFAIL: a cadron left alone ran the strand without its Strand.Manager row (sereus#101)');
    process.exit(1);
  }
  if (code === 0 && /Tests\s+1 passed/.test(out)) {
    console.log('\nPASS: no attempt ran the strand without Strand.Manager');
    process.exit(0);
  }
  console.log(`\nRIG: the diagnostic did not complete (vitest exit ${code})`);
  process.exit(3);
});
