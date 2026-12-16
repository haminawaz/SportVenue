import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { eq } from 'drizzle-orm';

import { sslOptions } from '../../db/client.ts';
import { adminAuditLog, superAdmin, superAdminSessions } from '../../db/schema/index.ts';
import { hashPassword } from '../auth/password.ts';
import { adminPasswordProblem } from './password.ts';

type Input = { url: string; ssl: boolean; email: string; password: string; resetPassword?: boolean };

/**
 * Creates the one Super Admin. Run again, it changes nothing: the password may
 * have been changed since. Only with `resetPassword`, for when the password is
 * lost, does it replace the email and password of the account there is, and
 * sign it out everywhere.
 */
export async function seedSuperAdmin({ url, ssl, email, password, resetPassword = false }: Input): Promise<'created' | 'exists' | 'reset'> {
  const problem = adminPasswordProblem(password, email);
  if (problem) throw new Error(`SUPER_ADMIN_PASSWORD is not strong enough. ${problem}`);
  const client = new pg.Client({ connectionString: url, ssl: sslOptions(ssl), connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    const passwordHash = await hashPassword(password);
    return await drizzle(client).transaction(async (tx) => {
      // The unique column decides, so two seeds at once still make one account.
      const created = await tx.insert(superAdmin).values({ email, passwordHash }).onConflictDoNothing({ target: superAdmin.onlyOne }).returning({ id: superAdmin.id });
      if (created.length > 0) return 'created';
      if (!resetPassword) return 'exists';
      const [admin] = await tx.update(superAdmin).set({ email, passwordHash, passwordChangedAt: new Date() }).returning({ id: superAdmin.id });
      await tx.delete(superAdminSessions).where(eq(superAdminSessions.adminId, admin!.id));
      await tx.insert(adminAuditLog).values({ adminId: admin!.id, adminEmail: email, action: 'PASSWORD_RESET_BY_SEED', targetType: 'super_admin', targetId: admin!.id, target: email });
      return 'reset';
    });
  } finally {
    await client.end();
  }
}
