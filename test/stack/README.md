# Stack checks

The **sereus stack** checked on its own, in Node: no app, no device, no emulator. This folder is
chat's stack regression suite, apart from chat's own tests (`packages/core`, `apps/cli`), so that
"did the stack break?" has an answer separate from "did chat break?".

## The suite

```sh
yarn stack:suite                     # from the repo root: every check, about ten minutes
node test/stack/run.mjs found        # the checks whose name contains "found"
```

`scripts/use-stack.sh npm --install` runs it after every stack change (`--no-check` skips it).

- **The checks** are listed in `suite.json`: each is a script here that exits 0 when the stack does
  what it asks.
- **Expected failures:** `expect: "fail"` marks behaviour the stack does not have yet, with the issue
  that tracks it. The run fails when any check does something other than expected, including such a
  check passing: then the stack has changed, so drop the mark and revisit what chat does about it.
  A check that also exits non-zero when its rig fails names its expected failure's code (`failExit`),
  so a broken rig is reported as one, not as the expected failure.
- **Relays:** checks that need one get it on loopback, in the runner's process (`local-relay.mjs`).
- **Writing a check:** use only the stack's packages (`solo-node.mjs` builds one node and a strand of
  a tiny sApp), state the question in the header, exit 1 when the answer is wrong and 2 or more when
  the rig itself failed, then add it to `suite.json`.

Not in the suite, and kept as tools:
- **Measurements:** `cpu-cost`, `formation-cost`, `handshake-cost`, `history-scale`,
  `large-write-cost`, `message-latency`, `slow-peer`, `optimystic-insert-scale`,
  `relay-reservation-cap`, `webrtc-phone-to-phone`, `probe-services`.
- **Helpers:** `classic-level-driver`, `local-relay`, `solo-node`, `loop-hog`, `ws-latency`,
  `ws-trace`, `rn-timers`, `longest-outage.py`.
- **One-off repros:** `contention-repro.sh`, `small-cohort-repro.sh`.
- **Against a real server** (not a stack-only check: it runs chat's model):
  `packages/core/src/sereus/join-through-remote-cadron.test.ts` (`yarn workspace @chat/core test:remote-cadron`),
  a join answered by a cadre-host cadron on a VPS with the inviter off. Loopback cannot catch how a server
  advertises itself; this found gotchoices/sereus#71. How to run it is in its header.
  The same bug in one process, in `yarn test`: `packages/core/src/sereus/join-from-another-network.test.ts`
  (the joiner's connection gater refuses interface addresses, as another network would). Passes since
  sereus 2.0.0.
- **Settled upstream by design:** `lens-over-strand` (two schema versions on one strand). Optimystic
  1.29 refuses a write under a replaced table description, and sereus 1.24 refuses an outdated app.

## found-strand: where this folder started

### Why it exists

Founding a strand on a device does not converge for us — see
`design/specs/mobile/STATUS.md` and gotchoices/Optimystic#8. The upstream
integration suite is green because it injects `MemoryRawStorage`, so it never
exercises the React Native storage adapter in composition with the stack above it.

This harness closes exactly that gap, by putting the adapter the phone runs over a
real on-disk LevelDB:

```
CadreNode → … → LevelDBRawStorage        (@optimystic/db-p2p-storage-rn)
                   └─ LevelDBLike over classic-level   (instead of rn-leveldb)
```

That substitution is legitimate rather than a hack: the storage classes depend only
on the `LevelDBLike` interface and never import `rn-leveldb` (which is why it is a
PEER dependency), and the package's own tests use the same approach.

### What a result means

| outcome | reading |
| --- | --- |
| **PASS** | Storage semantics, the adapter, the schema and our `foundStrand` usage are all fine. The gap is the RN runtime itself — Hermes, the `rn-leveldb` native module, or the device. |
| **FAIL** | The defect reproduces in Node, under a debugger, with no device — the artifact upstream has been missing. Re-run with `DEBUG=optimystic:*,sereus:cadre:*`. |

As of cadre-core 0.13.0 + `@optimystic/*` 1.0.0-beta.3 it **passes in ~0.2 s**, with
or without a listen address (`LISTEN_ADDRS=none` matches the phone, which cannot
listen). The same call on a real device had not converged after 44 minutes.

### What has been ruled out with this harness

- **Per-operation storage latency is NOT the variable.** `STORAGE_OP_DELAY_MS` sleeps
  before every raw-storage op (the same idea as the integration harness's own
  `storageOpDelayMs`). Founding scales cleanly and linearly with it — 0.3 s at 0 ms,
  1.8 s at 5 ms, 3.1 s at 10 ms, 8.1 s at 50 ms, no cliff. Reaching the device's
  600 s would need roughly **3,700 ms per operation**, which no bridge crossing
  approaches. So slowness on device and non-convergence on device are separate
  problems, and upstream's `storageOpDelayMs` will not reproduce ours either.
- **Scheduling is UNTESTED, not disproven.** `rn-leveldb` is a synchronous native
  module behind `async` methods that never `await`, so its operations settle on the
  microtask queue and never yield to timers or sockets; `classic-level` does real
  I/O and yields on every op. To test whether that matters we tried an in-memory
  driver with and without a yield — but both arms failed identically with
  `sync for collection optimystic/schema exhausted 10 retries`, which is a bug in
  the hand-rolled driver rather than a finding. Writing a faithful LevelDB
  substitute is its own project; the attempt was removed rather than left to
  mislead. **The scheduling hypothesis remains open.**

## Knobs

- `STRAND_TIMEOUT_MS` — how long to wait before calling it a failure (default 600000)
- `LISTEN_ADDRS=none` — listen on nothing, as React Native does
- `DEBUG=optimystic:*,sereus:cadre:*` — block-level trace

## Scope

Deliberately one node, one table, no peers, no relay — the smallest thing that
should be trivially true. It is a *validator*, not a test suite: it answers "is the
stack usable at all from a cold start", and nothing else.

## The other scripts, and what now covers them

This folder is for reproducing **bare stack** behaviour — `CadreNode` with no chat model,
often in shapes a test suite cannot take (separate processes, a frozen peer, a slow link)
— as evidence for upstream issues. Chat-level behaviour is tested elsewhere now:
`packages/core` (contract and diagnostics tests, in process) and `apps/cli/test`
(serchat scenarios, real processes). Scripts are kept until the upstream question they
support is settled, then retired.

| Script | Question | Also covered by |
|---|---|---|
| `found-strand.mjs` | Does founding one strand converge? | Same code as the core's `runFoundStrandCheck` (core test, phone `diagnose found`) |
| `handshake-cost.mjs` | Primitive crypto costs | Same code as `runCryptoCost` (core test, phone `diagnose crypto`) |
| `two-party-formation.mjs` | Two parties form a strand through a relay (`--host`/`--join` for separate processes) | Core `runTwoPartyCheck` (in process); serchat scenario "invite, join and talk" (chat level) |
| `restart-reconverge.mjs` | Do two relay-only parties converge after a restart? | serchat scenario "invite, join and talk … the inviter restarts" (chat level) |
| `offline-inviter-join.mjs` | A join while the inviter is offline | serchat scenario "a join while the inviter is offline" (chat level) |
| `formation-cost.mjs` | Where founding and joining spend their time, step by step (wall vs CPU; `RELAY_ADDR`, `FOUND_ONLY`, `MESSAGES`, `TRACE_SQL`); the repro in Optimystic#39 | — |
| `message-latency.mjs` | Where one message's time goes | `test/devices/devtime.mjs` (two devices or serchat) |
| `owner-recovery.mjs` | Recovery with an offline backup owner key | — (serchat `cadre` commands, Phase 7b) |
| `cadron-gate-alone.mjs` | Does a cadron left alone ever run a strand without a table the founder wrote? (sereus#101; probabilistic, a sweep of stop moments) | An exception to "only the stack's packages": it runs the core's `member-start-alone.diag.test.ts` (`STOP=sweep`) through vitest, for the core's test party and cadre member |
| `slow-peer.mjs`, `contention-repro.sh`, `small-cohort-repro.sh` | Stalled peers, contention, two-machine cohorts | — |
| `relay-reservation-cap.mjs`, `probe-services.mjs` | Relay limits; what a node exposes | — |
| `cpu-cost.mjs`, `loop-hog.mjs`, `rn-timers.mjs`, `ws-latency.mjs`, `ws-trace.mjs` | Modules that model a device in Node (slow crypto, a starved loop, RN timers, link latency, socket tracing) | — (used by the scripts above) |
