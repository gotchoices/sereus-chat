import { type Browser, expect, type Page } from '@playwright/test';

/** A browser of one's own, opened at `path`, with its errors in the test's output. */
export async function browserFor(browser: Browser, name: string, path = '/'): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', error => console.log(`[${name}] ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') console.log(`[${name}] ${message.text()}`); });
  await page.goto(path);
  return page;
}

/** A person past the first-run name (web story 02). */
export async function person(browser: Browser, name: string, path = '/'): Promise<Page> {
  const page = await browserFor(browser, name, path);
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Start here' }).click();
  return page;
}

/** `inviter` starts a strand and `invitee` joins it from the link. Returns the strand's id. */
export async function startStrand(inviter: Page, browser: Browser, inviteeName: string): Promise<{ invitee: Page; strandId: string }> {
  await inviter.getByRole('link', { name: 'New strand' }).click();
  await expect(async () => {
    await inviter.getByRole('button', { name: /invitation/i }).click();
    await expect(inviter.locator('#link')).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 90_000 });
  const link = await inviter.locator('#link').inputValue();
  expect(link).toContain('https://sereus.org/chat/invite/#');
  const invitee = await person(browser, inviteeName, `/#${link.split('#')[1]}`);
  await invitee.getByRole('button', { name: 'Join this strand' }).click({ timeout: 60_000 });
  await expect(invitee).toHaveURL(/#\/s\/[^/]+$/, { timeout: 120_000 });
  expect(invitee.url()).not.toContain(link.split('#')[1]!.slice(0, 20));
  return { invitee, strandId: invitee.url().split('/s/')[1]! };
}

/** Send `text` in the open strand. */
export async function say(page: Page, text: string): Promise<void> {
  await page.getByLabel('Message').fill(text);
  await page.keyboard.press('Enter');
}

export const opened = (page: Page, strandId: string) => page.goto(`/#/s/${strandId}`);
export const conversation = (page: Page) => page.locator('main ol');
