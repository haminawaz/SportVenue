import { hash, verify } from '@node-rs/argon2';

/** Argon2id (the library's default variant) with OWASP's recommended minimum: 19 MiB of memory, 2 passes, 1 thread. */
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

/** Keyboards and systems encode letters such as "é" in different ways; this makes them the same password. */
const normalize = (password: string) => password.normalize('NFKC');

export const hashPassword = (password: string) => hash(normalize(password), OPTIONS);

export const verifyPassword = (passwordHash: string, password: string) => verify(passwordHash, normalize(password));

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** The rules and wording of WebApp/src/lib/passwordRules.ts, plus a maximum length. Keep them in step. */
export function passwordProblem(password: string): string | undefined {
  if (!password) return 'Enter a new password.';
  if (password.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (!(/[A-Za-z]/.test(password) && /\d/.test(password))) return 'Use at least one letter and one number.';
  return undefined;
}
