import { createHash, randomBytes } from 'node:crypto';

/** SHA-256 is fine here (never for passwords): a 256-bit random token cannot be guessed from its hash. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A new secret for a cookie or a link. Give `token` to the user and store only `tokenHash`. */
export function createToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}
