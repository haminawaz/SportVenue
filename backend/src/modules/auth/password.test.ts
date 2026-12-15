import { hashPassword, passwordProblem, verifyPassword } from './password.ts';

test('hashes with Argon2id and a new salt each time', async () => {
  const [a, b] = await Promise.all([hashPassword('courts4ever'), hashPassword('courts4ever')]);
  expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  expect(a).not.toBe(b);
  expect(await verifyPassword(a, 'courts4ever')).toBe(true);
  expect(await verifyPassword(a, 'courts4eveR')).toBe(false);
});

test('an accented letter matches however the keyboard encodes it', async () => {
  expect(await verifyPassword(await hashPassword('cafécourt1'), 'cafécourt1')).toBe(true);
});

test.each([
  ['', 'Enter a new password.'],
  ['abc1', 'Use at least 8 characters.'],
  ['lettersonly', 'Use at least one letter and one number.'],
  ['1234567890', 'Use at least one letter and one number.'],
  [`a1${'x'.repeat(127)}`, 'Use at most 128 characters.'],
  ['courts4ever', undefined],
])('passwordProblem(%j) is %j', (password, problem) => {
  expect(passwordProblem(password)).toBe(problem);
});
