import { z } from 'zod';

/**
 * The only place that reads environment variables. Every value is checked once
 * at startup, so a wrong setting stops the process with a clear message
 * instead of failing later. Messages name the variable, never its value.
 */

type Env = Record<string, string | undefined>;

const databaseUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\//, 'must start with postgres:// or postgresql://')
  // In a URL these would silently override the TLS settings below.
  .refine((v) => !/[?&]ssl(mode)?=/.test(v), 'must not set ssl or sslmode; use DATABASE_SSL');

const origin = z.string().transform((value, ctx) => {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url && /^https?:$/.test(url.protocol) && url.pathname === '/' && !url.search && !url.hash) return url.origin;
  ctx.addIssue({ code: 'custom', message: 'must be an origin such as https://app.example.com, without a path' });
  return z.NEVER;
});

/**
 * The reverse proxies whose X-Forwarded-For header is believed: their
 * addresses or ranges, separated by commas, or how many there are in front.
 * "true" would believe everyone, and let any client fake its address.
 */
const trustProxy = z
  .string()
  .refine((v) => v !== 'true', 'must list proxy addresses or ranges such as 10.0.0.0/8, or be the number of proxies')
  .transform((v) => (/^\d+$/.test(v) ? Number(v) : v));

const shared = {
  // Unset means production, so forgetting it can only make things stricter.
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  DATABASE_SSL: z.enum(['verify', 'disable']).optional(),
};

const serverSchema = z
  .object({
    ...shared,
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    WEB_ORIGIN: origin,
    ADMIN_ORIGIN: origin.optional(),
    ADMIN_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(8),
    TRUST_PROXY: trustProxy.optional(),
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    SMTP_URL: z
      .string()
      .regex(/^smtps?:\/\//, 'must start with smtp:// or smtps://')
      // Nodemailer reads options from the URL, where they would override the TLS rules in mailer.ts.
      .refine((v) => !v.includes('?'), 'must not have options after a "?"')
      .optional(),
    MAIL_FROM: z.string().optional(),
    OPERATOR_EMAIL: z.email('must be an email address').optional(),
  })
  .superRefine((env, ctx) => {
    const problem = (name: string, message: string) => ctx.addIssue({ code: 'custom', path: [name], message });
    // Each area trusts only its own site. With one address for both, the web app could call the admin API.
    if (env.ADMIN_ORIGIN === env.WEB_ORIGIN) problem('ADMIN_ORIGIN', 'must not be the same as WEB_ORIGIN');
    if (env.NODE_ENV !== 'production') return;
    if (env.ADMIN_ORIGIN && !env.ADMIN_ORIGIN.startsWith('https://')) problem('ADMIN_ORIGIN', 'must use https in production');
    if (!env.SMTP_URL) problem('SMTP_URL', 'is required in production');
    if (!env.MAIL_FROM) problem('MAIL_FROM', 'is required in production');
    if (!env.WEB_ORIGIN.startsWith('https://')) problem('WEB_ORIGIN', 'must use https in production');
    // HTTPS ends at a proxy, so there is one. Without this, all visitors would share its address and its rate limits.
    if (env.TRUST_PROXY === undefined) problem('TRUST_PROXY', 'is required in production: the proxy addresses, or 0 if there is no proxy');
  });

const migrationSchema = z.object({ ...shared, MIGRATION_DATABASE_URL: databaseUrl });

const seedSchema = migrationSchema.extend({
  SUPER_ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email('must be an email address')),
  SUPER_ADMIN_PASSWORD: z.string(),
});

function read<S extends z.ZodType>(schema: S, env: Env): z.output<S> {
  // "NAME=" in an .env file means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const result = schema.safeParse(present);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.code === 'invalid_type' ? 'is missing' : i.message}`);
  throw new Error(`Invalid environment:\n${lines.join('\n')}`);
}

/** TLS with certificate checks unless switched off, which only development and tests do by default. */
const useSsl = (env: { NODE_ENV: string; DATABASE_SSL?: 'verify' | 'disable' }) => (env.DATABASE_SSL ?? (env.NODE_ENV === 'production' ? 'verify' : 'disable')) === 'verify';

export function readConfig(source: Env = process.env) {
  const env = read(serverSchema, source);
  return {
    production: env.NODE_ENV === 'production',
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    database: { url: env.DATABASE_URL, ssl: useSsl(env), poolMax: env.DATABASE_POOL_MAX },
    /** The web app's address: the only origin allowed to call the API, and where emailed links point. */
    webOrigin: env.WEB_ORIGIN,
    /** The Super Admin panel: its address, the only origin allowed to call /api/admin. Without one, there is no admin API. */
    admin: env.ADMIN_ORIGIN ? { origin: env.ADMIN_ORIGIN, sessionTtlMs: env.ADMIN_SESSION_TTL_HOURS * 60 * 60_000 } : null,
    trustProxy: env.TRUST_PROXY ?? false,
    sessionTtlMs: env.SESSION_TTL_DAYS * 24 * 60 * 60_000,
    mail: {
      smtpUrl: env.SMTP_URL,
      from: env.MAIL_FROM ?? 'SportVenue <no-reply@localhost>',
      /** The inbox of whoever runs SportVenue: told about sign-ups, demo and quote requests. */
      operator: env.OPERATOR_EMAIL,
    },
  };
}

export type Config = ReturnType<typeof readConfig>;

export function readMigrationConfig(source: Env = process.env) {
  const env = read(migrationSchema, source);
  return { url: env.MIGRATION_DATABASE_URL, ssl: useSsl(env) };
}

/** For the seed only. The server never reads these. */
export function readSeedConfig(source: Env = process.env) {
  const env = read(seedSchema, source);
  return { url: env.MIGRATION_DATABASE_URL, ssl: useSsl(env), email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD };
}
