import { expect, test } from '@playwright/test';
import { conversation, opened, person, say, startStrand } from './people';

// Mobile stories 21, 23, 30–33 in a browser: a strand's details, its drive, what was shared, search.
test('details, drive, media and search, then leaving', async ({ browser }) => {
  const ann = await person(browser, 'Ann');
  const { invitee: bob, strandId } = await startStrand(ann, browser, 'Bob');
  await say(bob, 'bring the signed waiver');
  await opened(ann, strandId);
  await expect(conversation(ann)).toContainText('bring the signed waiver', { timeout: 90_000 });

  // Details: who is here, a private name and a note, quiet and hidden.
  await ann.goto(`/#/s/${strandId}/info`);
  await expect(ann.getByText('Only invited people are here.')).toBeVisible({ timeout: 60_000 });
  await ann.locator('button[data-member]', { hasText: 'Bob' }).click();
  await ann.getByRole('menuitem', { name: 'Give them a name of your own' }).click();
  await ann.getByLabel('Your name for Bob').fill('Bobby');
  await ann.getByRole('button', { name: 'Save' }).click();
  await expect(ann.locator('button[data-member]', { hasText: 'Bobby' })).toContainText('calls themselves Bob', { timeout: 30_000 });
  await ann.getByRole('button', { name: /Add a note for yourself/ }).click();
  await ann.getByLabel('Your note on this strand').fill('cycling waivers');
  await ann.getByRole('button', { name: 'Save' }).click();
  await expect(ann.getByRole('button', { name: /cycling waivers/ })).toBeVisible();
  await ann.getByRole('button', { name: /^Mute/ }).click();
  await expect(ann.getByRole('button', { name: /^Mute/ })).toContainText('Quiet, unless somebody names you');
  await ann.getByRole('button', { name: /^Hide/ }).click();
  await expect(ann.locator(`nav a[data-strand="${strandId}"]`)).toHaveCount(0, { timeout: 30_000 });
  await ann.getByLabel('Find a conversation').fill('Bobby');
  await expect(ann.locator(`nav a[data-strand="${strandId}"]`)).toBeVisible();
  await ann.getByRole('button', { name: /^Unhide/ }).click();
  await ann.getByLabel('Find a conversation').fill('');

  // The drive: Ann adds a file, Bob opens it.
  await ann.goto(`/#/s/${strandId}/drive`);
  await ann.getByTestId('drive-input').setInputFiles([{ name: 'waiver.txt', mimeType: 'text/plain', buffer: Buffer.from('I agree') }]);
  await expect(ann.locator('li[data-file="waiver.txt"]')).toBeVisible({ timeout: 60_000 });
  await bob.goto(`/#/s/${strandId}/drive`);
  const file = bob.locator('li[data-file="waiver.txt"] button.item');
  await expect(async () => {
    await bob.reload();
    await expect(file).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 120_000 });
  const download = bob.waitForEvent('download', { timeout: 120_000 });
  await expect(async () => { await file.click(); await download; }).toPass({ timeout: 120_000 });
  expect((await download).suggestedFilename()).toBe('waiver.txt');

  // Search finds what Bob said, everywhere and in this conversation.
  await ann.goto('/#/search/waiver');
  await expect(ann.locator('ul.hits a')).toContainText('bring the signed', { timeout: 90_000 });
  await ann.goto(`/#/s/${strandId}/search`);
  await ann.getByLabel('Search').fill('signed');
  await ann.getByRole('button', { name: 'Search this conversation' }).click();
  await expect(ann.locator('ul.hits a')).toContainText('signed', { timeout: 90_000 });

  // What was shared: the drive is apart; a photo sent in the conversation is listed.
  await ann.goto(`/#/s/${strandId}`);
  await ann.getByTestId('attach-input').setInputFiles([{ name: 'route.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }]);
  await say(ann, 'the route');
  await expect(conversation(ann).locator('img[data-attachment]')).toBeVisible({ timeout: 60_000 });
  await ann.goto(`/#/s/${strandId}/media`);
  await expect(ann.locator('ul.grid img[data-attachment]')).toHaveCount(1, { timeout: 60_000 });

  // Bob leaves: the strand is gone from his list.
  await bob.goto(`/#/s/${strandId}/info`);
  await bob.getByRole('button', { name: 'Leave', exact: true }).click();
  await bob.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await expect(bob.locator(`nav a[data-strand="${strandId}"]`)).toHaveCount(0, { timeout: 60_000 });
});
