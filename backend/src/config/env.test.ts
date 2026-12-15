import { readConfig, readMigrationConfig } from './env.ts';

const base = { DATABASE_URL: 'postgres://app:pw@db.example/sportvenue', WEB_ORIGIN: 'https://app.sportvenue.example' };
const production = { ...base, SMTP_URL: 'smtps://user:pw@mail.example', MAIL_FROM: 'SportVenue <hello@sportvenue.example>', TRUST_PROXY: '10.0.0.0/8' };

describe('readConfig', () => {
  test('an unset NODE_ENV is production, with verified TLS and registration closed', () => {
    expect(readConfig(production)).toMatchObject({ production: true, database: { ssl: true }, allowRegistration: false, trustProxy: '10.0.0.0/8' });
  });

  test('production needs a mail server, an https web address and to know its proxies', () => {
    expect(() => readConfig({ ...base, WEB_ORIGIN: 'http://app.example' })).toThrow(/SMTP_URL: is required[\s\S]*MAIL_FROM: is required[\s\S]*WEB_ORIGIN: must use https[\s\S]*TRUST_PROXY: is required/);
  });

  test('development works without them', () => {
    expect(readConfig({ ...base, NODE_ENV: 'development', WEB_ORIGIN: 'http://localhost:3000/', SMTP_URL: '' })).toMatchObject({ production: false, webOrigin: 'http://localhost:3000', database: { ssl: false } });
  });

  test.each([
    ['DATABASE_URL', 'mysql://app:hunter2@db/x'],
    ['DATABASE_URL', 'postgres://app:hunter2@db/x?sslmode=no-verify'],
    ['WEB_ORIGIN', 'https://app.example/path'],
    ['WEB_ORIGIN', '*'],
    ['TRUST_PROXY', 'true'],
    ['SMTP_URL', 'smtp://user:hunter2@mail.example?requireTLS=false&tls.rejectUnauthorized=false'],
    ['SESSION_TTL_DAYS', '365'],
    ['PORT', 'abc'],
  ])('refuses %s=%s, naming the variable but not its value', (name, value) => {
    const attempt = () => readConfig({ ...production, [name]: value });
    expect(attempt).toThrow(new RegExp(`${name}: `));
    expect(attempt).not.toThrow(/hunter2/);
  });

  test.each([
    ['0', 0],
    ['1', 1],
    ['10.0.0.0/8, 192.0.2.1', '10.0.0.0/8, 192.0.2.1'],
  ])('accepts TRUST_PROXY=%s', (value, expected) => {
    expect(readConfig({ ...production, TRUST_PROXY: value }).trustProxy).toBe(expected);
  });

  test('says which variables are missing', () => {
    expect(() => readConfig({})).toThrow(/DATABASE_URL: is missing[\s\S]*WEB_ORIGIN: is missing/);
    expect(() => readMigrationConfig(base)).toThrow(/MIGRATION_DATABASE_URL: is missing/);
  });
});
