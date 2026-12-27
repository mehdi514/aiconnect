// The rate limit a site copies for its MCP route: how many requests one address gets in a window, which addresses
// count as one visitor, and what happens once every place is taken. The time is passed in, so no test waits.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createRateLimit, networkOf, visitorAddress } from './rateLimit.mjs';

const WINDOW_MS = 60_000;

const headersOf = (headers) => new Response(null, { headers }).headers;

test('an address gets its limit in a window, then waits for the window to end', () => {
  const take = createRateLimit({ limit: 2, windowMs: WINDOW_MS });
  assert.equal(take('198.51.100.7', 0).ok, true);
  assert.equal(take('198.51.100.7', 1_000).ok, true);
  assert.deepEqual(take('198.51.100.7', 1_500), { ok: false, retryAfterSeconds: 59 });
  // A refused request does not push the end of the window back.
  assert.deepEqual(take('198.51.100.7', WINDOW_MS - 1), { ok: false, retryAfterSeconds: 1 });
  assert.equal(take('198.51.100.7', WINDOW_MS).ok, true);
});

test('one address past its limit leaves the others their own', () => {
  const take = createRateLimit({ limit: 1, windowMs: WINDOW_MS });
  take('198.51.100.7', 0);
  assert.equal(take('198.51.100.7', 0).ok, false);
  assert.equal(take('198.51.100.8', 0).ok, true);
});

test('an IPv6 visitor who moves inside their /64 stays one visitor, and the next /64 is another', () => {
  const take = createRateLimit({ limit: 1, windowMs: WINDOW_MS });
  assert.equal(take('2001:db8:0:1::1', 0).ok, true);
  assert.equal(take('2001:0DB8:0000:0001:a1b2:c3d4:e5f6:0007', 0).ok, false);
  assert.equal(take('2001:db8:0:2::1', 0).ok, true);
});

test('each way to write an address gives the network it belongs to', () => {
  const networks = {
    '198.51.100.7': '198.51.100.7',
    '::ffff:198.51.100.7': '198.51.100.7',
    '::FFFF:198.51.100.7': '198.51.100.7',
    '2001:db8::': '2001:db8:0:0',
    '2001:db8::7': '2001:db8:0:0',
    '2001:db8:0:1:2:3:4:5': '2001:db8:0:1',
    '::1': '0:0:0:0',
  };
  for (const [address, network] of Object.entries(networks)) {
    assert.equal(networkOf(address), network, address);
  }
});

test('with every place taken a new address is refused until the oldest window ends, and a counted one goes on', () => {
  const take = createRateLimit({ limit: 5, windowMs: WINDOW_MS, maxAddresses: 2 });
  take('198.51.100.1', 0);
  take('198.51.100.2', 10_000);
  assert.deepEqual(take('198.51.100.3', 20_000), { ok: false, retryAfterSeconds: 40 });
  assert.equal(take('198.51.100.1', 20_000).ok, true);
  assert.equal(take('198.51.100.3', WINDOW_MS).ok, true);
  // The first window's place went to the third address, so the fourth waits for the second window.
  assert.deepEqual(take('198.51.100.4', WINDOW_MS), { ok: false, retryAfterSeconds: 10 });
});

test('the address comes from the header the site names, and requests without it share one count', () => {
  const headers = headersOf({ 'x-real-ip': ' 198.51.100.7 ', 'cf-connecting-ip': '198.51.100.8' });
  assert.equal(visitorAddress(headers), '198.51.100.7');
  assert.equal(visitorAddress(headers, 'cf-connecting-ip'), '198.51.100.8');
  assert.equal(visitorAddress(headersOf({ 'x-forwarded-for': '198.51.100.9' })), 'unknown');
});

test('the Next.js example keeps the same copy', async () => {
  const example = new URL('../../../../../examples/nextjs/lib/rateLimit.mjs', import.meta.url);
  const template = new URL('./rateLimit.mjs', import.meta.url);
  assert.equal(await readFile(example, 'utf8'), await readFile(template, 'utf8'));
});
