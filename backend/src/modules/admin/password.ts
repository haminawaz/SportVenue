import { passwordProblem } from '../auth/password.ts';

export const ADMIN_PASSWORD_MIN_LENGTH = 12;

/** The rules for owners, and longer: this one account can change every other. */
export function adminPasswordProblem(password: string, email: string): string | undefined {
  if (password && password.length < ADMIN_PASSWORD_MIN_LENGTH) return `Use at least ${ADMIN_PASSWORD_MIN_LENGTH} characters.`;
  const problem = passwordProblem(password);
  if (problem) return problem;
  const name = email.split('@')[0]!;
  if (name.length >= 4 && password.toLowerCase().includes(name.toLowerCase())) return 'Do not use your email in the password.';
  return undefined;
}
