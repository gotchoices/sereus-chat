/**
 * A phone and a browser in one conversation (design/stories/web): the web app, built and served
 * here against the rig's relay, in a headless Chromium, and the phone app on a device. One invites,
 * the other joins, and each receives a text from the other; the phone's `[conn]` lines say whether
 * the link between them went direct (WebRTC).
 *
 *   node test/gui/phone-and-browser.mjs <serial>
 *   PHONE_INVITES=1  the phone invites and the browser joins (default: the browser invites)
 *   ADD_BROWSER=1    instead, the browser joins the phone's own machines with a code from the phone
 *                    (web story 01), then has the phone's strand and writes in it as the same person
 *   APK=<path>       install this build on the phone first
 *   BROWSER_RELAY=<multiaddr>  the browser's relay, when it should differ from the phone's (an
 *                    https page needs the relay's webrtc-direct address; the phone keeps RELAY_ADDR)
 *   HTTPS=1          serve the page over https (a throwaway certificate), so the browser keeps an
 *                    https page's rules: no plain ws:// connections
 *   HOLD_MS=<ms>     then keep exchanging a text each way every HOLD_EVERY_MS (60 s)
 *   HEADED=1         show the browser
 *
 * The phone's app data is wiped. Invitation links and machine codes are handed over, never printed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectLogcat } from './logcat.mjs';
import { CHAT, Device, RELAY_ADDR, log, setUpDevice, sleep, until } from './lib/rig.mjs';

const [serial] = process.argv.slice(2);
if (!serial) { console.error('usage: phone-and-browser.mjs <serial>'); process.exit(2); }
const WEB = join(CHAT, 'apps/web');
const PORT = 4298;
const ORIGIN = `${process.env.HTTPS === '1' ? 'https' : 'http'}://localhost:${PORT}`;
const { chromium } = createRequire(join(WEB, 'package.json'))('@playwright/test');
const ADB = join(process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk'), 'platform-tools/adb');

/** Build the web app for the rig's relay and serve it here; resolves once it answers. */
async function serveWeb() {
  const env = { ...process.env, VITE_RELAY_ADDR: process.env.BROWSER_RELAY ?? RELAY_ADDR, BUILD_DIR: 'test-results/phone-site' };
  if (process.env.HTTPS === '1') {
    const dir = mkdtempSync(join(tmpdir(), 'chat-web-tls-'));
    const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(`no test certificate: ${made.stderr}`);
    env.PREVIEW_TLS = `${join(dir, 'key.pem')}:${join(dir, 'cert.pem')}`;
  }
  const built = spawnSync('npx', ['vite', 'build'], { cwd: WEB, env, encoding: 'utf8' });
  if (built.status !== 0) throw new Error(`web build failed:\n${built.stderr.slice(-2000)}`);
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: WEB, env, stdio: 'ignore' });
  // The throwaway certificate is not trusted: the check only needs the server to answer.
  const up = await until(async () => spawnSync('curl', ['-skf', `${ORIGIN}/`]).status === 0, 30_000, 500);
  if (!up) throw new Error('web preview did not start');
  return server;
}

/**
 * Web story 01 from a phone: the phone founds a strand (an invitation to it), makes a code for
 * another machine, and the browser joins the phone's machines with it. Returns the strand's id,
 * once the browser lists it.
 */
async function addBrowserToPhone(page) {
  await dev.makeInvitation();
  dev.open('chat://machines');
  if (!await dev.waitFor(xml => /resource-id="cadre-add-my-machines"/.test(xml), 60_000)) throw new Error('no machines screen');
  dev.tapId('cadre-add-my-machines');
  if (!await dev.waitFor(xml => /A browser or computer/i.test(xml), 20_000)) throw new Error('no add-machine choice');
  dev.tapText('A browser or computer');
  const xml = await dev.waitFor(x => /sereus-owner-grant:[^"\s]+/.test(x), 120_000);
  if (!xml) throw new Error(`no machine code on the phone: ${dev.texts().join(' | ')}`);
  const machineCode = xml.match(/sereus-owner-grant:[^"\s]+/)[0];
  log(`the phone made a machine code (${secs()})`);
  await page.getByRole('button', { name: 'Add this browser to machines I already have' }).click();
  await page.getByLabel('Code from your other machine').fill(machineCode);
  await page.getByRole('button', { name: 'Continue' }).click();
  const row = page.locator('nav a[data-strand]').first();
  await row.waitFor({ timeout: 240_000 });
  const id = await row.getAttribute('data-strand');
  log(`the browser joined the phone's machines and lists its strand (${secs()})`);
  await page.goto(`${ORIGIN}/#/s/${id}`);
  return id;
}

/** The browser person: a fresh context, past the first-run name. */
async function browserPerson(browser, name) {
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage();
  page.on('pageerror', error => log(`[browser] ${error.message}`));
  await page.goto(`${ORIGIN}/`);
  await page.getByLabel('Name').fill(name);
  if (process.env.ADD_BROWSER !== '1') await page.getByRole('button', { name: 'Start here' }).click();
  return page;
}

const conversation = page => page.locator('main ol');
async function browserSays(page, text) {
  await page.getByLabel('Message').fill(text);
  await page.keyboard.press('Enter');
}

const t0 = Date.now();
const secs = (from = t0) => `${((Date.now() - from) / 1000).toFixed(1)} s`;
const dev = new Device(serial);
let server = null;
let browser = null;
let appLog = null;
let code = 1;
try {
  server = await serveWeb();
  log(`web app served (${secs()})`);
  const restore = dev.keepAwake();
  if (process.env.APK) dev.install(process.env.APK);
  await setUpDevice(dev, { name: 'Phone' });
  appLog = collectLogcat(ADB, serial);
  log(`phone set up (${secs()})`);
  browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
  const page = await browserPerson(browser, 'Browser');

  let strandId;
  const tJoin = Date.now();
  if (process.env.ADD_BROWSER === '1') {
    strandId = await addBrowserToPhone(page);
    // The phone opens the strand once; the flows then act on it (see below).
    await dev.sees(strandId, '', 60_000);
  } else if (process.env.PHONE_INVITES === '1') {
    const link = await dev.makeInvitation();
    await page.goto(`${ORIGIN}/#${link.slice(link.indexOf('#') + 1)}`);
    await page.getByRole('button', { name: 'Join this strand' }).click({ timeout: 120_000 });
    await page.waitForURL(/#\/s\/[^/]+$/, { timeout: 180_000 });
    strandId = page.url().split('/s/')[1];
    log(`the browser joined the phone's strand (${secs(tJoin)})`);
    // Opened once: a link into the running app pauses it for a moment, which drops a direct link
    // (CadreService, leaving the foreground). From here on the flows act on the open conversation.
    await dev.sees(strandId, '', 60_000);
  } else {
    await page.getByRole('link', { name: 'New strand' }).click();
    await page.getByRole('button', { name: /invitation/i }).click();
    const link = await page.locator('#link').inputValue({ timeout: 120_000 });
    strandId = (await page.getByRole('link', { name: 'Done' }).getAttribute('href')).split('/s/')[1];
    if (dev.flow('rn-join.yaml', { LINK: `chat://invite/${link.slice(link.indexOf('#') + 1)}` }) !== 0) throw new Error('the phone did not join');
    log(`the phone joined the browser's strand (${secs(tJoin)})`);
    await page.goto(`${ORIGIN}/#/s/${strandId}`);
  }

  const exchange = async (label) => {
    const fromPhone = `phone-${label}-${Date.now().toString(36)}`;
    const t1 = Date.now();
    if (dev.flow('rn-send-text.yaml', { TEXT: fromPhone }) !== 0) throw new Error('the phone did not send');
    await conversation(page).getByText(fromPhone).waitFor({ timeout: 180_000 });
    const phoneToBrowser = secs(t1);
    const fromBrowser = `browser-${label}-${Date.now().toString(36)}`;
    const t2 = Date.now();
    await browserSays(page, fromBrowser);
    if (dev.flow('rn-see-text.yaml', { TEXT: fromBrowser }) !== 0) throw new Error(`the phone did not show ${fromBrowser}`);
    log(`${label}: phone → browser ${phoneToBrowser}, browser → phone ${secs(t2)}`);
  };
  await exchange('first');

  const hold = Number(process.env.HOLD_MS ?? 0);
  const every = Number(process.env.HOLD_EVERY_MS ?? 60_000);
  for (let n = 1, end = Date.now() + hold; Date.now() < end; n++) {
    const next = Date.now() + every;
    await exchange(`hold ${n}`);
    await sleep(Math.max(0, next - Date.now()));
  }
  await restore();
  code = 0;
} catch (err) {
  log(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  if (appLog) {
    const logFile = join(CHAT, 'test/gui/out', `phone-and-browser-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
    await appLog.stop(logFile);
    log(`phone's log: ${logFile}`);
    const links = appLog.lines().sort().filter(l => /\[(conn|ice)\] (direct|left|aborted|pc\d+ (connected|closed))/.test(l) && !/connected: /.test(l));
    log(`phone's links:\n    ${links.slice(-14).map(l => l.replace(/ [A-Z]\/ReactNativeJS\(\s*\d+\): /, ' ')).join('\n    ') || '(none logged)'}`);
  }
  await browser?.close();
  server?.kill();
  log(code === 0 ? `PASS (${secs()})` : 'FAIL');
  process.exit(code);
}
