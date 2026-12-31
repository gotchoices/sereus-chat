import { expect, test } from '@playwright/test';
import { person } from './people';

const RELAY = '/ip4/127.0.0.1/tcp/4297/ws/p2p/12D3KooWRawPbxPtP1eZaJpumGnyWX2DcUyd3RQnydr3eAto4Az7';
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAAABJRU5ErkJggg==', 'base64');

// Mobile stories 40–42 in a browser: the picture, the look, the attachment limit, My network, a relay offer.
test('settings, my network and a relay offer', async ({ browser }) => {
  const ann = await person(browser, 'Ann');
  await ann.goto('/#/settings');

  await ann.locator('input[type=file][accept="image/*"]').setInputFiles([{ name: 'me.png', mimeType: 'image/png', buffer: PHOTO }]);
  await expect(ann.locator('img.avatar')).toBeVisible({ timeout: 30_000 });

  await ann.getByRole('radio', { name: 'Dark' }).check();
  await expect.poll(() => ann.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
  await ann.getByLabel('Attachments you send').selectOption('100');
  await ann.reload();
  await expect(ann.getByLabel('Attachments you send')).toHaveValue('100', { timeout: 30_000 });
  await expect.poll(() => ann.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
  await expect(ann.locator('img.avatar')).toBeVisible();

  await ann.getByRole('link', { name: 'My machines, and adding one' }).click();
  await expect(ann.locator('li[data-machine]')).toHaveCount(1, { timeout: 30_000 });
  await expect(ann.locator('li[data-machine]')).toContainText('This browser');

  // Notices (story 44): a service that makes an address for you shows it; nothing is sent here.
  await ann.getByRole('button', { name: 'Set up' }).click();
  await ann.locator('ul.rows button', { hasText: 'makes an address for you' }).first().click();
  await expect(ann.getByTestId('notifier-address')).not.toBeEmpty();
  await ann.getByRole('button', { name: 'Cancel' }).click();

  // A relay offered by a link: what it costs, then it is added.
  await ann.goto(`/#/relay/${encodeURIComponent(RELAY)}`);
  await expect(ann.getByRole('heading', { name: 'Use this relay?' })).toBeVisible({ timeout: 30_000 });
  await ann.goto(`/#/relay/${encodeURIComponent('/dns4/relay.example.com/tcp/443/wss')}`);
  await expect(ann.getByRole('heading', { name: 'This is not a relay we can read' })).toBeVisible({ timeout: 30_000 });

  // Forgetting the person here (web story 01, path E): the browser opens as a first visit.
  await ann.goto('/#/settings');
  await ann.getByRole('button', { name: 'Forget me in this browser' }).click();
  await ann.getByRole('dialog').getByRole('button', { name: 'Forget me in this browser' }).click();
  await expect(ann.getByLabel('Name')).toBeVisible({ timeout: 30_000 });
  await expect(ann.getByRole('button', { name: 'Start here' })).toBeVisible();
});
