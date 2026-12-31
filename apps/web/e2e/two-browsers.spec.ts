import { expect, test } from '@playwright/test';
import { conversation, opened, person, say, startStrand } from './people';

test('two browsers start a strand and talk', async ({ browser }) => {
  const started = Date.now();
  const log = (what: string) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${what}`);

  const ann = await person(browser, 'Ann');
  const { invitee: bob, strandId } = await startStrand(ann, browser, 'Bob');
  log('Bob joined');

  await say(bob, 'Hello from Bob');
  await opened(ann, strandId);
  await expect(conversation(ann)).toContainText('Hello from Bob', { timeout: 90_000 });
  log('Ann has Bob\'s message');

  await say(ann, 'Hi Bob');
  await expect(conversation(bob)).toContainText('Hi Bob', { timeout: 90_000 });
  log('Bob has Ann\'s reply');

  await bob.reload();
  await expect(conversation(bob)).toContainText('Hi Bob', { timeout: 60_000 });
  log('Bob is back after a reload');
});
