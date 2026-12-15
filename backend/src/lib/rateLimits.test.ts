import { createRequestLimiter, ipKey } from './rateLimits.ts';

test.each([
  ['203.0.113.7', '203.0.113.7'],
  ['::ffff:203.0.113.7', '203.0.113.7'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
  ['2001:0DB8:0001:0002::9', '2001:db8:1:2::/64'],
  ['2001:db8::1', '2001:db8:0:0::/64'],
  ['::1', '0:0:0:0::/64'],
])('ipKey(%s) is %s', (ip, key) => {
  expect(ipKey(ip)).toBe(key);
});

test('the request limit refuses with a 429 that says how long to wait', async () => {
  const limiter = createRequestLimiter(2, 60);
  await limiter.consume('a');
  await limiter.consume('a');
  await expect(limiter.consume('a')).rejects.toMatchObject({ status: 429, details: { retryAfterSeconds: 60 } });
  await expect(limiter.consume('b')).resolves.toBeUndefined();
});
