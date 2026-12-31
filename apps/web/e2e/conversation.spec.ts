import { expect, test } from '@playwright/test';
import { conversation, opened, person, say, startStrand } from './people';

// A 1×1 PNG, as a photo to send.
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// Mobile stories 12, 13, 20, 21 in a browser (web story 04): files, replies, reactions, edits.
test('a photo and a file cross, and a reply is edited, reacted to and deleted', async ({ browser }) => {
  const ann = await person(browser, 'Ann');
  const { invitee: bob, strandId } = await startStrand(ann, browser, 'Bob');
  await opened(ann, strandId);

  // Bob sends a photo and a file, with a line of text.
  await bob.getByTestId('attach-input').setInputFiles([
    { name: 'dot.png', mimeType: 'image/png', buffer: PHOTO },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('route notes') },
  ]);
  await expect(bob.getByRole('list', { name: 'Attach' }).getByRole('listitem')).toHaveCount(2);
  await say(bob, 'a photo and the notes');
  await expect(conversation(ann)).toContainText('a photo and the notes', { timeout: 90_000 });
  await expect(conversation(ann).locator('img[data-attachment]')).toBeVisible({ timeout: 90_000 });
  const chip = conversation(ann).getByRole('button', { name: /notes\.txt/ });
  await expect(async () => {
    await chip.click();
    await expect(ann.getByRole('dialog').getByRole('link', { name: 'Save' })).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 90_000 });
  const download = ann.waitForEvent('download');
  await ann.getByRole('dialog').getByRole('link', { name: 'Save' }).click();
  expect((await download).suggestedFilename()).toBe('notes.txt');
  await ann.keyboard.press('Escape');

  // Ann replies to it.
  const bobs = conversation(ann).locator('li.message', { hasText: 'a photo and the notes' });
  await bobs.getByRole('button', { name: 'More' }).click();
  await ann.getByRole('menuitem', { name: 'Reply' }).click();
  await say(ann, 'got them');
  const reply = conversation(bob).locator('li.message', { hasText: 'got them' });
  await expect(reply.locator('blockquote')).toContainText('a photo and the notes', { timeout: 90_000 });

  // Bob reacts; Ann edits her reply, then deletes it.
  await reply.getByRole('button', { name: 'More' }).click();
  await bob.getByRole('menuitem', { name: /React/ }).click();
  const mine = conversation(ann).locator('li.message', { hasText: 'got them' });
  await expect(mine).toContainText('👍', { timeout: 90_000 });
  await mine.getByRole('button', { name: 'More' }).click();
  await ann.getByRole('menuitem', { name: 'Edit' }).click();
  await ann.getByLabel('Message').fill('got them, thanks');
  await ann.keyboard.press('Enter');
  await expect(conversation(bob)).toContainText('got them, thanks', { timeout: 90_000 });
  await conversation(ann).locator('li.message', { hasText: 'got them, thanks' }).getByRole('button', { name: 'More' }).click();
  await ann.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(conversation(bob)).not.toContainText('got them, thanks', { timeout: 90_000 });
});
