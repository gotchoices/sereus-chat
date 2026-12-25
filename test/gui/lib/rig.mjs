/**
 * The regression rig's shared parts (test/gui/README.md → "Regression scenarios"): checks and a
 * summary, a device driven over adb and Maestro, cadrons run here with cadre-cli, serchat as the
 * other person, and a capture server standing in for a notification service.
 *
 * Secrets stay out of the output: node codes and invitation links are handed from one tool to
 * the next and never printed, and nothing here logs a notification address in full.
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectBridge } from '../../devices/bridge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const CHAT = join(here, '../../..');
export const SER = join(CHAT, '..');
export const FLOWS = join(here, '../flows');
export const SERCHAT = join(CHAT, 'apps/cli/dist/serchat.js');
/** The sereus checkout the rig's cadrons run from (SEREUS overrides, e.g. a branch's worktree). */
const SEREUS = process.env.SEREUS ?? join(SER, 'sereus');
/** cadre-cli from that checkout, so a branch's cadron is what runs (CADRE overrides). */
export const CADRE = process.env.CADRE ?? join(SEREUS, 'packages/cadre-cli/dist/bin/cadre.js');
/** The notifier package a rig cadron loads, from the same checkout (NOTIFIER overrides). */
export const NOTIFIER_NODE = process.env.NOTIFIER ?? join(SEREUS, 'packages/cadre-notifier/dist/node/index.js');
export const RELAY_ADDR = process.env.RELAY_ADDR ?? '/dns4/relay.sereus.org/tcp/4011/ws/p2p/12D3KooWMD7E7UH4rkCqiFE69n7FNqrKo1Xx3yDUU8JvwtaH39bD';
const SDK = process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk');
const ADB = join(SDK, 'platform-tools/adb');
const ENV = { ...process.env, ANDROID_HOME: SDK, MAESTRO_CLI_NO_ANALYTICS: '1', PATH: `${process.env.PATH}:${join(homedir(), '.maestro', 'bin')}` };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const elapsed = () => ((Date.now() - t0) / 1000).toFixed(1);
let logFile = null;
export function logTo(path) { logFile = path; }
export function log(line) {
  const text = `[${elapsed()}s] ${line}`;
  console.log(text);
  if (logFile) appendFileSync(logFile, `${text}\n`);
}

// ── Checks ────────────────────────────────────────────────────────────────────────────────────

const results = [];
/** Record one check. `detail` says what was seen (times, counts), pass or fail. */
export function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return !!ok;
}
/** A finding that is reported but does not fail the run (a diagnostic). */
export function note(name, detail) {
  results.push({ name, ok: null, detail });
  log(`NOTE  ${name} — ${detail}`);
}
export function summary() {
  const failed = results.filter((r) => r.ok === false);
  const passed = results.filter((r) => r.ok === true);
  console.log('\n──────── summary ────────');
  for (const r of results) console.log(`${r.ok === null ? 'NOTE' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  console.log(`${passed.length} passed, ${failed.length} failed${results.some((r) => r.ok === null) ? `, ${results.filter((r) => r.ok === null).length} notes` : ''}`);
  return failed.length === 0;
}
/** Wait for `fn` to return something truthy, or undefined after `ms`. */
export async function until(fn, ms, every = 1000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() >= deadline) return undefined;
    await sleep(every);
  }
}

// ── A device ──────────────────────────────────────────────────────────────────────────────────

export class Device {
  constructor(serial, appId = 'org.sereus.chat') {
    this.serial = serial;
    this.appId = appId;
  }
  adb(...args) { return spawnSync(ADB, ['-s', this.serial, ...args], { encoding: 'utf8', env: ENV }).stdout ?? ''; }
  /** The screen's view tree, as uiautomator dumps it. */
  ui() {
    for (let i = 0; i < 3; i++) {
      this.adb('shell', 'uiautomator', 'dump', '/sdcard/rig-ui.xml');
      const xml = this.adb('shell', 'cat', '/sdcard/rig-ui.xml');
      // Samsung's USB-connection dialog ("Attention") comes up when the cable reconnects; it is
      // the phone's, not the app's: dismiss it and look again.
      if (!xml.includes('package="com.samsung.android.MtpApplication"')) return xml;
      this.adb('shell', 'input', 'keyevent', '4');
    }
    return this.adb('shell', 'cat', '/sdcard/rig-ui.xml');
  }
  /** Visible texts, links and codes dropped. */
  texts(xml = this.ui()) {
    return [...xml.matchAll(/text="([^"]{1,200})"/g)].map((m) => m[1]).filter((t) => !/sereus-join|https?:\/\/|invite\//.test(t));
  }
  #center(xml, attr) {
    const m = xml.match(new RegExp(`${attr}[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`));
    return m ? [(+m[1] + +m[3]) >> 1, (+m[2] + +m[4]) >> 1] : null;
  }
  tap(x, y) { this.adb('shell', 'input', 'tap', String(x), String(y)); }
  /** Tap the element with this testID; false when it is not on screen. */
  tapId(id, xml = this.ui()) {
    const c = this.#center(xml, `resource-id="${id}"`);
    if (c) this.tap(...c);
    return !!c;
  }
  /** Tap the element whose text matches `re` exactly (case-insensitive). */
  tapText(text, xml = this.ui()) {
    const m = [...xml.matchAll(/text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].find((x) => x[1].toLowerCase() === text.toLowerCase());
    if (m) this.tap((+m[2] + +m[4]) >> 1, (+m[3] + +m[5]) >> 1);
    return !!m;
  }
  type(text) { this.adb('shell', 'input', 'text', text.replace(/ /g, '%s')); }
  swipeUp() {
    // Input is in the override size when one is set (the S7: physical 1440x2560, override 1080x1920).
    const sizes = this.adb('shell', 'wm', 'size');
    const size = sizes.match(/Override size: (\d+)x(\d+)/) ?? sizes.match(/(\d+)x(\d+)/);
    const [w, h] = size ? [+size[1], +size[2]] : [1080, 2400];
    this.adb('shell', 'input', 'swipe', String(w >> 1), String(Math.round(h * 0.75)), String(w >> 1), String(Math.round(h * 0.3)), '300');
  }
  /** Scroll down until the element with this testID is on screen, then tap it. */
  async scrollToTap(id, swipes = 10) {
    for (let i = 0; i <= swipes; i++) {
      if (this.tapId(id)) return true;
      this.swipeUp();
      await sleep(700);
    }
    return false;
  }
  /**
   * Close the soft keyboard if it is showing. Back does that and only that while the keyboard is
   * up (with none up it would leave the screen); Escape closes a whole modal on some devices.
   */
  hideKeyboard() {
    if (/mInputShown=true/.test(this.adb('shell', 'dumpsys', 'input_method'))) this.adb('shell', 'input', 'keyevent', '4');
  }
  open(link) { this.adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', link, this.appId); }
  /** Bring the app to the front (the person comes back). */
  front() { this.awake(); this.adb('shell', 'monkey', '-p', this.appId, '-c', 'android.intent.category.LAUNCHER', '1'); }
  /** Leave the app (the person presses Home). */
  home() { this.adb('shell', 'input', 'keyevent', 'HOME'); }
  wipe() { this.adb('shell', 'pm', 'clear', this.appId); }
  /** Screen on and the lock screen dismissed (a run that turned the screen off locks it). */
  awake() {
    this.adb('shell', 'input', 'keyevent', '224');
    this.adb('shell', 'wm', 'dismiss-keyguard');
  }
  /**
   * Keeps the screen on for a run: a phone on wifi is usually not charging, so "stay awake" does
   * nothing, and a dark screen fails every Maestro step. Raises the screen timeout and returns
   * what puts the phone's own value back (call it in the run's cleanup).
   */
  keepAwake(ms = 30 * 60_000) {
    const before = this.adb('shell', 'settings', 'get', 'system', 'screen_off_timeout').trim();
    this.adb('shell', 'settings', 'put', 'system', 'screen_off_timeout', String(ms));
    this.awake();
    return async () => { if (/^\d+$/.test(before)) this.adb('shell', 'settings', 'put', 'system', 'screen_off_timeout', before); };
  }
  install(apk) { return this.adb('install', '-r', apk); }
  /** Run a Maestro flow; returns its exit status. Values are passed with -e and never printed. */
  flow(name, vars = {}) {
    this.awake();
    const r = spawnSync('maestro', ['--device', this.serial, 'test', join(FLOWS, name), ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`])], { env: ENV, encoding: 'utf8' });
    if (r.status !== 0) log(`flow ${name} failed: ${(r.stdout ?? '').split('\n').filter((l) => /FAILED|Error/.test(l)).slice(-3).join(' | ').replace(/sereus-join:\S+/g, '<code>')}`);
    return r.status;
  }
  /** Open a strand's conversation and send `text` from the composer. */
  async say(strandId, text) {
    this.open(`chat://strand/${strandId}`);
    if (!await this.waitFor((xml) => /resource-id="composer"/.test(xml) && !/not available/.test(xml), 60_000)) throw new Error(`strand ${strandId.slice(0, 8)} did not open`);
    this.tapId('composer');
    await sleep(800);
    this.type(text);
    await sleep(800);
    this.tapId('composer-send');
    await sleep(500);
  }
  /** Open a strand's conversation and wait for `text` in it; the time it appeared, or null. */
  async sees(strandId, text, ms) {
    this.open(`chat://strand/${strandId}`);
    const xml = await this.waitFor((x) => x.includes(text), ms, 2500);
    return xml ? Date.now() : null;
  }
  /** Make an invitation to a new strand on the device; returns its link (never print it). */
  async makeInvitation() {
    this.open('chat://invite');
    if (!await this.waitFor((xml) => /Make an invitation/.test(xml), 60_000)) throw new Error('no invitation screen');
    this.tapText('Make an invitation');
    const xml = await this.waitFor((x) => /https:\/\/sereus\.org\/chat\/invite\/[^"\s]+/.test(x), 120_000);
    if (!xml) throw new Error(`no invitation was made; screen: ${this.texts().join(' | ')}`);
    return xml.match(/https:\/\/sereus\.org\/chat\/invite\/[^"\s]+/)[0].replace(/&amp;/g, '&');
  }
  /** Wait until the screen shows something matching `test` (a function of the view tree). */
  async waitFor(test, ms, every = 2000) {
    return until(() => { const xml = this.ui(); return test(xml) ? xml : null; }, ms, every);
  }
}

// ── A device set up for a scenario ───────────────────────────────────────────────────────────

/**
 * A fresh app on `dev` (its data wiped), set up with `name` and the relay, with `cadron` claimed
 * as its machine. The notices offer that follows a claim is declined.
 */
export async function setUpDevice(dev, { name, cadron }) {
  dev.awake();
  await sleep(1500);
  let setUp = false;
  for (let i = 0; i < 2 && !setUp; i++) {
    dev.wipe();
    setUp = dev.flow('rn-setup.yaml', { NAME: name, RELAY: encodeURIComponent(RELAY_ADDR) }) === 0;
  }
  if (!setUp) throw new Error('setup flow failed twice');
  if (cadron) await claimCadron(dev, cadron);
}

/** The device claims `cadron` through My network (paste its code, Next, Add); a notices offer is declined. */
export async function claimCadron(dev, cadron) {
  if (dev.flow('rn-enter-node-code.yaml', { CODE: cadron.code() }) !== 0) throw new Error('could not enter the node code');
  for (let i = 0; i < 10 && !dev.texts().some((t) => /^add$/i.test(t)); i++) { dev.tapId('cadre-node-code-next'); await sleep(3000); }
  dev.tapText('ADD');
  if (!await dev.waitFor((xml) => /Machine added/.test(xml), 180_000)) throw new Error(`the device did not claim ${cadron.name}`);
  dev.tapText('OK');
  if (await dev.waitFor((xml) => /NOT NOW/i.test(xml), 15_000)) dev.tapText('NOT NOW');
}

// ── A cadron run here ────────────────────────────────────────────────────────────────────────

let nextPort = 4600;
/**
 * A cadre-cli node in a temporary directory, reachable through the relay, optionally loading
 * extension packages. `DEBUG` lines (the notifier's decisions) are kept in `lines`.
 */
export async function startCadron({ name, extensions = [], debug = '' }) {
  const dir = mkdtempSync(join(tmpdir(), `rig-${name}-`));
  const port = nextPort; nextPort += 4;
  const health = port + 2;
  // Another run's cadron on these ports would be mistaken for this one.
  if (await fetch(`http://localhost:${health}/status`).then(() => true, () => false)) {
    throw new Error(`port ${health} already answers: another rig run is still going (or left a cadron behind)`);
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CADRE')));
  if (spawnSync(process.execPath, [CADRE, 'init', '--dir', dir, '--port', String(port), '--ws-port', String(port + 1)], { env }).status !== 0) throw new Error(`cadre init failed for ${name}`);
  const config = join(dir, 'cadre.yaml');
  if (extensions.length) {
    appendFileSync(config, `extensions:\n${extensions.map((e) => `  - module: ${JSON.stringify(e.module)}\n${e.options ? `    options: ${JSON.stringify(e.options)}\n` : ''}`).join('')}`);
  }
  const lines = [];
  let proc = null;
  const start = () => {
    proc = spawn(process.execPath, [CADRE, 'start', '-c', config, '--health-port', String(health), '--metrics-port', String(health + 1)], {
      cwd: dir, env: { ...env, CADRE_RELAY_ADDRS: RELAY_ADDR, ...(debug ? { DEBUG: debug } : {}) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const s of [proc.stdout, proc.stderr]) {
      s.setEncoding('utf8').on('data', (d) => { for (const l of d.split('\n')) if (l.trim() && !/sereus-join/.test(l)) lines.push({ at: Date.now(), text: l }); });
    }
  };
  start();
  const status = () => fetch(`http://localhost:${health}/status`).then((r) => r.json()).catch(() => null);
  const up = await until(async () => { const s = await status(); return (s?.multiaddrs ?? []).some((a) => a.includes('p2p-circuit')) ? s : null; }, 120_000, 2000);
  if (!up) throw new Error(`cadron ${name} did not come up with a relayed address`);
  const cadron = {
    name, dir, lines, peerId: up.peerId,
    status,
    /** The node code, which claims it; never print it. */
    code() {
      const out = spawnSync(process.execPath, [CADRE, 'code', '-c', config, '--health-port', String(health)], { encoding: 'utf8', env }).stdout ?? '';
      const m = out.match(/sereus-join:\S+/);
      if (!m) throw new Error(`no node code from ${name}`);
      return m[0];
    },
    /** Lines since `since` (epoch ms) matching `re`. */
    seen(re, since = 0) { return lines.filter((l) => l.at >= since && re.test(l.text)); },
    async stop() {
      if (!proc || proc.exitCode !== null) return;
      proc.kill('SIGTERM');
      if (!await until(() => proc.exitCode !== null, 20_000, 250)) { proc.kill('SIGKILL'); await until(() => proc.exitCode !== null, 5_000, 250); }
    },
    async restart() {
      await cadron.stop();
      start();
      return until(async () => (await status())?.node?.running, 120_000, 2000);
    },
    async extensionState(id) { return (await status())?.node?.extensions?.find((e) => e.extensionId === id)?.state; },
  };
  return cadron;
}

// ── serchat, the other person ────────────────────────────────────────────────────────────────

/**
 * A serchat profile with a relay and, given a cadron, that cadron claimed as its machine. Then
 * `idle` with its development bridge, so the rig can invite and send.
 */
export async function startSerchat({ name = 'Serchat', cadron = null, port = 9310 } = {}) {
  if (await fetch(`http://localhost:${port}/`).then(() => true, () => false)) throw new Error(`bridge port ${port} is in use: another run is still going`);
  const home = mkdtempSync(join(tmpdir(), 'rig-serchat-'));
  const run = (args, input) => spawnSync(process.execPath, [SERCHAT, '--home', home, '-p', 'rig', ...args], { encoding: 'utf8', ...(input ? { input } : {}) });
  const set = run(['--wait', '30', 'profile', 'set', `name=${name}`, ';', 'relay', 'add', 'relay.sereus.org']);
  if (set.status !== 0) throw new Error(`serchat setup failed: ${set.stderr}`);
  if (cadron) {
    const claimed = run(['--wait', '30', 'network', 'add', '-'], cadron.code());
    if (claimed.status !== 0) throw new Error(`serchat could not claim ${cadron.name}: ${(claimed.stderr || claimed.stdout).replace(/sereus-join:\S+/g, '<code>')}`);
  }
  let notes = '';
  const idle = spawn(process.execPath, [SERCHAT, '--home', home, '-p', 'rig', '-v', '--bridge', String(port), 'idle'], { stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [idle.stdout, idle.stderr]) s.setEncoding('utf8').on('data', (d) => { notes += d; });
  if (!await until(() => notes.includes('idle;') || idle.exitCode !== null, 120_000, 250) || idle.exitCode !== null) throw new Error('serchat did not start');
  const bridge = await connectBridge(`node:${port}`);
  return {
    bridge,
    /** Make a strand and an invitation; returns its id and the link's token (never print it). */
    async invite() {
      const { url, strandId } = await bridge.call('invite');
      await until(() => bridge.call('arm', strandId), 60_000, 1000);
      return { strandId, token: url.slice(url.indexOf('#') + 1) };
    },
    /** Send; returns { ok, ms } or { ok: false, error }. */
    async send(strandId, text) {
      try { const r = await bridge.call('send', strandId, text); return { ok: true, ms: r?.ms }; } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
    },
    seen: (text) => bridge.call('seen', text),
    /** Accept an invitation link; returns the strand id. */
    async accept(link) { const r = await bridge.call('accept', link); return r.strandId; },
    arm: (strandId) => until(() => bridge.call('arm', strandId), 60_000, 1000),
    async stop() { idle.kill('SIGTERM'); await until(() => idle.exitCode !== null, 20_000, 250); },
  };
}

// ── A stand-in notification service ──────────────────────────────────────────────────────────

/**
 * An HTTP server that records every notice POSTed to it, for the "web address" service: the
 * device registers `url`, and the cadron posts each notice here.
 */
export async function captureServer() {
  const notices = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let json = null;
      try { json = JSON.parse(body); } catch { /* not JSON */ }
      notices.push({ at: Date.now(), path: req.url, json });
      res.statusCode = 200;
      res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  const port = server.address().port;
  return {
    notices,
    /** The address the device registers (the cadron runs on this machine). */
    url: `http://127.0.0.1:${port}/rig`,
    since: (at) => notices.filter((n) => n.at >= at),
    close: () => new Promise((r) => server.close(() => r())),
  };
}

/**
 * A fresh ntfy.sh topic standing in for a person's notification service, read back over HTTPS.
 * The device registers `url` as a "web address" (the cadron POSTs the notice's JSON there and ntfy
 * keeps it as the message). sereus 2.5 sends notices only to public https hosts, so a local
 * capture server cannot stand in. The topic is random and used once; it is not printed.
 * ntfy.sh limits requests per address (the cadron's sends come from this machine too): this
 * subscribes once rather than polling, and a run's own sends are few.
 */
export async function ntfyCapture() {
  const topic = `rig-${[...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const notices = [];
  const seen = new Set();
  let stopped = false;
  let abort = new AbortController();
  // One long-lived subscription (ntfy's streaming JSON), not polling: ntfy.sh limits requests per
  // address, and polling from this machine used up the allowance the cadron's sends share (429).
  const subscribe = async () => {
    while (!stopped) {
      try {
        const res = await fetch(`https://ntfy.sh/${topic}/json`, { signal: abort.signal });
        const decoder = new TextDecoder();
        let buffer = '';
        for await (const chunk of res.body) {
          buffer += decoder.decode(chunk, { stream: true });
          let nl;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl);
            buffer = buffer.slice(nl + 1);
            if (!line.trim()) continue;
            const m = JSON.parse(line);
            if (m.event !== 'message' || seen.has(m.id)) continue;
            seen.add(m.id);
            let json = null;
            try { json = JSON.parse(m.message); } catch { json = { message: m.message }; }
            notices.push({ at: Date.now(), json });
          }
        }
      } catch { /* reconnect */ }
      if (!stopped) await sleep(5000);
    }
  };
  void subscribe();
  // Wait until the subscription is open, so the first notice is not missed.
  await sleep(3000);
  return {
    notices,
    url: `https://ntfy.sh/${topic}`,
    since: (at) => notices.filter((n) => n.at >= at),
    close: async () => { stopped = true; abort.abort(); },
  };
}

export function readIf(path) { return existsSync(path) ? readFileSync(path, 'utf8') : ''; }
export function writeNote(path, text) { writeFileSync(path, text); }
