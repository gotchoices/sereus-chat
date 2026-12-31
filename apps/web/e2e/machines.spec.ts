import { expect, test } from '@playwright/test';
import { browserFor, conversation, opened, person, say, startStrand } from './people';

// Web story 01: a second browser joins Ann's machines with a code from her first, and is Ann there.
test('a browser added to Ann\'s machines has her strands and speaks as her', async ({ browser }) => {
  const started = Date.now();
  const log = (what: string) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${what}`);

  const ann = await person(browser, 'Ann');
  const { invitee: bob, strandId } = await startStrand(ann, browser, 'Bob');
  await say(bob, 'Before the second browser');
  await opened(ann, strandId);
  await expect(conversation(ann)).toContainText('Before the second browser', { timeout: 90_000 });
  log('Ann and Bob share a strand');

  await ann.goto('/#/machines');
  await ann.getByRole('button', { name: 'Add a machine' }).click();
  await ann.getByRole('button', { name: 'A browser or computer' }).click();
  const code = await ann.locator('#machine-code').inputValue({ timeout: 60_000 });
  expect(code).toMatch(/^sereus-owner-grant:/);
  log('Ann made a code for another machine');

  // As a phone's camera opens the code's link (web story 01, path B): the code after the `#`.
  const second = await browserFor(browser, 'Ann 2', `/#add=${encodeURIComponent(code)}`);
  await expect(second.getByLabel('Code from your other machine')).toHaveValue(code);
  expect(second.url()).not.toContain('add=');
  await second.getByLabel('Name').fill('Ann');
  await second.getByRole('button', { name: 'Continue' }).click();
  await expect(second.locator(`nav a[data-strand="${strandId}"]`)).toBeVisible({ timeout: 180_000 });
  log('the second browser has Ann\'s strand');

  await opened(second, strandId);
  await expect(conversation(second)).toContainText('Before the second browser', { timeout: 120_000 });
  await say(second, 'From Ann\'s second browser');
  await expect(conversation(bob)).toContainText('From Ann\'s second browser', { timeout: 120_000 });
  await expect(conversation(bob).locator('li', { hasText: 'From Ann\'s second browser' })).toContainText('Ann');
  log('Bob has it, from Ann');
});
