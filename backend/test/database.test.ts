import { readdirSync } from 'node:fs';

import { eq } from 'drizzle-orm';

import { rootCause } from '../src/db/errors.ts';
import { runMigrations } from '../src/db/migrations.ts';
import { facilities, sessions, users, userTokens } from '../src/db/schema/index.ts';
import { testEnv } from './support/env.ts';
import { newOwner, startApp, type Harness } from './support/harness.ts';

let t: Harness;
beforeAll(async () => {
  t = await startApp();
});
beforeEach(() => t.empty());
afterAll(() => t.stop());

async function insertFacility() {
  const [facility] = await t.db.insert(facilities).values({ name: 'Club', timezone: 'America/Chicago', currency: 'USD' }).returning();
  return facility!;
}

async function insertUser(email: string, facilityId?: string) {
  const values = { email, passwordHash: 'x', firstName: 'A', lastName: 'B', status: 'ACTIVE' as const, facilityId: facilityId ?? (await insertFacility()).id };
  const [user] = await t.db.insert(users).values(values).returning();
  return user!;
}

/** The PostgreSQL error code and constraint a query fails with. */
async function failure(query: Promise<unknown>) {
  const error = await query.then(
    () => null,
    (e: unknown) => rootCause(e),
  );
  return error && { code: error.code, constraint: error.constraint };
}

describe('migrations', () => {
  test('are all applied, and running them again changes nothing', async () => {
    const files = readdirSync('drizzle').filter((f) => f.endsWith('.sql'));
    const applied = async () => (await t.owner.query<{ n: number }>('select count(*)::int as n from drizzle.__drizzle_migrations')).rows[0]!.n;
    expect(await applied()).toBe(files.length);
    await runMigrations({ url: testEnv().owner, ssl: false });
    expect(await applied()).toBe(files.length);
  });

  test('two deployments at once take turns', async () => {
    const run = () => runMigrations({ url: testEnv().owner, ssl: false });
    await expect(Promise.all([run(), run(), run()])).resolves.toBeDefined();
  });
});

describe('the role the server uses', () => {
  test('is the restricted one, and cannot change the schema or empty a table', async () => {
    const { rows } = await t.db.$client.query<{ role: string }>('select current_user as role');
    expect(rows[0]!.role).toBe('sportvenue_app');
    const denied = '42501';
    expect((await failure(t.db.$client.query('create table intruder (id int)')))?.code).toBe(denied);
    expect((await failure(t.db.$client.query('drop table sessions')))?.code).toBe(denied);
    expect((await failure(t.db.$client.query('truncate sessions')))?.code).toBe(denied);
    expect((await failure(t.db.$client.query('select * from drizzle.__drizzle_migrations')))?.code).toBe(denied);
  });
});

describe('constraints', () => {
  test('an email belongs to one account, and is stored in lower case', async () => {
    await insertUser('jo@club.example');
    expect(await failure(insertUser('jo@club.example'))).toEqual({ code: '23505', constraint: 'users_email_unique' });
    expect(await failure(insertUser('Jo@Club.example'))).toEqual({ code: '23514', constraint: 'users_email_lowercase' });
  });

  test('a facility has one owner, and an owner needs a facility that exists', async () => {
    const { id } = await insertFacility();
    await insertUser('one@club.example', id);
    expect(await failure(insertUser('two@club.example', id))).toEqual({ code: '23505', constraint: 'users_facility_id_unique' });
    expect((await failure(insertUser('three@club.example', '00000000-0000-4000-8000-000000000000')))?.code).toBe('23503');
  });

  test('a session needs a user that exists', async () => {
    const orphan = t.db.insert(sessions).values({ tokenHash: 'h', userId: '00000000-0000-4000-8000-000000000000', expiresAt: new Date() });
    expect((await failure(orphan))?.code).toBe('23503');
  });

  test('deleting a user removes their sessions and links; a facility in use cannot be deleted', async () => {
    const user = await insertUser('jo@club.example');
    const expiresAt = new Date(Date.now() + 60_000);
    await t.db.insert(sessions).values({ tokenHash: 's', userId: user.id, expiresAt });
    await t.db.insert(userTokens).values({ tokenHash: 't', userId: user.id, purpose: 'PASSWORD_RESET', expiresAt });

    expect((await failure(t.db.delete(facilities).where(eq(facilities.id, user.facilityId))))?.code).toMatch(/^(23503|23001)$/);

    await t.db.delete(users).where(eq(users.id, user.id));
    expect(await t.db.$count(sessions)).toBe(0);
    expect(await t.db.$count(userTokens)).toBe(0);
  });
});

test('a registration that fails halfway leaves nothing behind', async () => {
  await t.post('/api/auth/register', newOwner('jo@club.example'));
  // The facility, its hours and its plan are inserted first, then the user is refused: they must go too.
  await t.post('/api/auth/register', newOwner('jo@club.example'));
  expect(await t.db.$count(users)).toBe(1);
  expect(await t.db.$count(facilities)).toBe(1);
});
