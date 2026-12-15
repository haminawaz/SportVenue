import { createHash, randomBytes } from 'node:crypto';

/**
 * SHA-256 is right for these tokens and wrong for passwords: a token is 256
 * random bits, so it cannot be guessed from its hash however fast the hash is.
 */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A new secret for a cookie or a link. Give `token` to the user and store only `tokenHash`. */
export function createToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}
