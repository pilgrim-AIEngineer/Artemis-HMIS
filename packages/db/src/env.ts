import pg from 'pg';
import { z } from 'zod';

const DEFAULT_OWNER_USER = 'hmis';

const pgEnvSchema = z.object({
  DATABASE_URL: z.url().optional(),
  POSTGRES_USER: z.string().min(1).default(DEFAULT_OWNER_USER),
  POSTGRES_PASSWORD: z.string().min(1).optional(),
  POSTGRES_DB: z.string().min(1).default('hmis'),
  PG_HOST: z.string().min(1).default('127.0.0.1'),
  PG_PORT: z.coerce.number().int().min(1).max(65535).optional(),
});

/**
 * Resolves the Postgres connection string.
 * `DATABASE_URL` wins (containers, CI, tests). Otherwise it is built from the same variables the
 * dev compose stack uses (`POSTGRES_*`, `PG_PORT`), so one `.env` drives both.
 */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const e = pgEnvSchema.parse(env);
  if (e.DATABASE_URL) return e.DATABASE_URL;
  if (!e.POSTGRES_PASSWORD || !e.PG_PORT) {
    throw new Error(
      'Database not configured: set DATABASE_URL, or POSTGRES_PASSWORD and PG_PORT (see .env.example).',
    );
  }
  return buildUrl(e.POSTGRES_USER, e.POSTGRES_PASSWORD, e.PG_HOST, e.PG_PORT, e.POSTGRES_DB);
}

function buildUrl(user: string, password: string, host: string, port: number, db: string): string {
  const u = encodeURIComponent(user);
  const p = encodeURIComponent(password);
  return `postgres://${u}:${p}@${host}:${port}/${encodeURIComponent(db)}`;
}

const emptyAsUndefined = (v: unknown) => (v === '' ? undefined : v);

const appEnvSchema = z.object({
  APP_DATABASE_URL: z.preprocess(emptyAsUndefined, z.url().optional()),
  APP_DB_USER: z.preprocess(emptyAsUndefined, z.string().min(1).default('hmis_app_login')),
  APP_DB_PASSWORD: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
});

/** App LOGIN role credentials, or null when not configured (migrate-cli provisions them). */
export function resolveAppLogin(
  env: NodeJS.ProcessEnv = process.env,
): { user: string; password: string } | null {
  const a = appEnvSchema.parse(env);
  return a.APP_DB_PASSWORD ? { user: a.APP_DB_USER, password: a.APP_DB_PASSWORD } : null;
}

/**
 * Connection string for web/worker business queries: the least-privileged app role
 * (member of `hmis_app`, no DELETE, append-only logs; packages/db/README.md).
 * `APP_DATABASE_URL` wins; else `APP_DB_USER`/`APP_DB_PASSWORD` on the same server as
 * `resolveDatabaseUrl()`. Falls back to the owner URL when no app login is configured (fresh dev
 * checkouts). With `NODE_ENV=production` it throws instead, and also when the app login is the owner.
 */
export function resolveAppDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const { APP_DATABASE_URL } = appEnvSchema.parse(env);
  const login = resolveAppLogin(env);
  const production = env.NODE_ENV === 'production';
  if (production && !APP_DATABASE_URL && !login) {
    throw new Error(
      'APP_DB_PASSWORD is not set, so the app would connect as the database owner, who can delete ' +
        'records and change the audit history. Set APP_DB_PASSWORD in .env to a new random password ' +
        '(12+ characters, not POSTGRES_PASSWORD), run the database migrations, then start again.',
    );
  }
  const url = APP_DATABASE_URL ?? withLogin(resolveDatabaseUrl(env), login);
  if (production) assertNotOwner(url, env);
  return url;
}

function withLogin(ownerUrl: string, login: { user: string; password: string } | null): string {
  if (!login) return ownerUrl;
  const url = new URL(ownerUrl);
  url.username = encodeURIComponent(login.user);
  url.password = encodeURIComponent(login.password);
  return url.toString();
}

function assertNotOwner(appUrl: string, env: NodeJS.ProcessEnv): void {
  const owners = env.DATABASE_URL
    ? [connectionUser(env.DATABASE_URL), env.POSTGRES_USER]
    : [env.POSTGRES_USER || DEFAULT_OWNER_USER];
  const user = connectionUser(appUrl);
  if (owners.includes(user)) {
    throw new Error(
      `The app login "${user}" is the database owner, who can delete records and change the audit ` +
        'history. Set APP_DB_USER (or the user in APP_DATABASE_URL) to a separate login such as ' +
        'hmis_app_login, with its own APP_DB_PASSWORD, run the database migrations, then start again.',
    );
  }
}

/** The user `pg` would log in as (it also honours `?user=` and escapes); opens no connection. */
function connectionUser(connectionString: string): string | undefined {
  return new pg.Client({ connectionString }).user;
}
