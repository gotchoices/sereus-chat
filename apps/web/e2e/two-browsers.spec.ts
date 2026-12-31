import { type Browser, expect, type Page, test } from '@playwright/test';

/** A person with a browser of their own, past the first-run name (web story 02). */
async function person(browser: Browser, name: string, path = '/'): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', error => console.log(`[${name}] ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') console.log(`[${name}] ${message.text()}`); });
  await page.goto(path);
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Start here' }).click();
  return page;
}

test('two browsers start a strand and talk', async ({ browser }) => {
  const started = Date.now();
  const log = (what: string) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${what}`);

  const ann = await person(browser, 'Ann');
  await ann.getByRole('link', { name: 'New strand' }).click();
  await expect(async () => {
    await ann.getByRole('button', { name: /invitation/i }).click();
    await expect(ann.locator('#link')).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
  const link = await ann.locator('#link').inputValue();
  expect(link).toContain('https://sereus.org/chat/invite/#');
  log('Ann made an invitation');

  // The link as it is written, opened in this app rather than on the site.
  const bob = await person(browser, 'Bob', `/#${link.split('#')[1]}`);
  await expect(bob.getByRole('button', { name: 'Join this strand' })).toBeVisible({ timeout: 60_000 });
  await bob.getByRole('button', { name: 'Join this strand' }).click();
  await expect(bob).toHaveURL(/#\/s\/[^/]+$/, { timeout: 120_000 });
  expect(bob.url()).not.toContain(link.split('#')[1]!.slice(0, 20));
  log('Bob joined');

  await bob.getByLabel('Message').fill('Hello from Bob');
  await bob.keyboard.press('Enter');
  await ann.goto('/#/');
  await ann.locator('nav a[data-strand]').first().click();
  await expect(ann.locator('ol')).toContainText('Hello from Bob', { timeout: 90_000 });
  log('Ann has Bob\'s message');

  await ann.getByLabel('Message').fill('Hi Bob');
  await ann.keyboard.press('Enter');
  await expect(bob.locator('ol')).toContainText('Hi Bob', { timeout: 90_000 });
  log('Bob has Ann\'s reply');

  await bob.reload();
  await expect(bob.locator('ol')).toContainText('Hi Bob', { timeout: 60_000 });
  log('Bob is back after a reload');
});
