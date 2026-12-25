// Storage in Postgres (Supabase, Cloud SQL or any other). Used when DATABASE_URL is set.
// Everything is in its own schema with row security on and no policies: Supabase publishes the `public`
// schema over the web, and none of this may ever be readable that way.
import { AsyncLocalStorage } from 'node:async_hooks';

const TABLES = { users: 'wtw.users', intros: 'wtw.introductions', reports: 'wtw.reports' };
const LOCK = 7273001; // any fixed number: whoever holds it is the only one changing anything
const SCHEMA = `
  create schema if not exists wtw;
  create table if not exists wtw.users (
    id text primary key, doc json not null, invite text generated always as (doc->>'invite') stored, updated_at timestamptz not null default now());
  create unique index if not exists users_invite on wtw.users (invite);
  create table if not exists wtw.introductions (id text primary key, doc json not null, updated_at timestamptz not null default now());
  create table if not exists wtw.reports (id text primary key, doc json not null, updated_at timestamptz not null default now());
  create table if not exists wtw.photos (id text primary key, jpeg bytea not null, updated_at timestamptz not null default now());
  create table if not exists wtw.usage (day date, id text, calls int not null, primary key (day, id));
  alter table wtw.users enable row level security;
  alter table wtw.introductions enable row level security;
  alter table wtw.reports enable row level security;
  alter table wtw.photos enable row level security;
  alter table wtw.usage enable row level security;`;

// Next bundles its own copy of this module; both copies share one set of connections.
const KEY = Symbol.for('worththewait.postgres');
const inside = new AsyncLocalStorage(); // the connection of the change in progress, if there is one

const url = () => new URL(process.env.DATABASE_URL);
const local = () => ['', 'localhost', '127.0.0.1', '[::1]'].includes(url().hostname) || url().searchParams.has('host');
export const where = () => `Postgres at ${url().searchParams.get('host') || url().host}`;

function connect() {
  globalThis[KEY] ||= (async () => {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 10_000, allowExitOnIdle: true,
      // never in plain text over a network, even if the address forgets to ask for encryption
      ...(local() || url().searchParams.has('sslmode') ? {} : { ssl: true }),
    });
    pool.on('error', (err) => console.error(`[database] ${err.message}`)); // a dropped idle connection is replaced
    await locked(pool, (db) => db.query(SCHEMA));
    return pool;
  })().catch((err) => { globalThis[KEY] = null; throw err; });
  return globalThis[KEY];
}

async function locked(pool, fn) {
  const db = await pool.connect();
  let broken;
  try {
    await db.query("begin; set local lock_timeout = '10s'; set local idle_in_transaction_session_timeout = '15s'");
    await db.query('select pg_advisory_xact_lock($1)', [LOCK]);
    const out = await fn(db);
    await db.query('commit');
    return out;
  } catch (err) {
    await db.query('rollback').catch((e) => { broken = e; });
    throw err;
  } finally { db.release(broken); }
}
const q = async (text, values) => (await (inside.getStore() || await connect()).query(text, values)).rows;

// Postgres refuses two things JavaScript strings may hold: a zero byte and half of an emoji.
const clean = (doc) => JSON.stringify(doc, (_, v) => (typeof v === 'string' ? v.replaceAll('\0', '').toWellFormed() : v));

export const get = async (kind, id) => (await q(`select doc from ${TABLES[kind]} where id = $1`, [id]))[0]?.doc || null;
export const list = async (kind) => (await q(`select doc from ${TABLES[kind]}`)).map((r) => r.doc);
export const put = async (kind, id, doc) => {
  await q(`insert into ${TABLES[kind]} (id, doc) values ($1, $2) on conflict (id) do update set doc = excluded.doc, updated_at = now()`, [id, clean(doc)]);
};
export const drop = async (kind, id) => { await q(`delete from ${TABLES[kind]} where id = $1`, [id]); };
export const byInvite = async (token) => (await q('select doc from wtw.users where invite = $1', [token]))[0]?.doc || null;

export const getPhoto = async (uid) => (await q('select jpeg from wtw.photos where id = $1', [uid]))[0]?.jpeg || null;
export const putPhoto = async (uid, buf) => {
  await q('insert into wtw.photos (id, jpeg) values ($1, $2) on conflict (id) do update set jpeg = excluded.jpeg, updated_at = now()', [uid, buf]);
};
export const dropPhoto = async (uid) => { await q('delete from wtw.photos where id = $1', [uid]); };

export async function usageOn(day, uid) {
  const [r] = await q('select coalesce(sum(calls), 0)::int as total, coalesce(sum(calls) filter (where id = $2), 0)::int as mine from wtw.usage where day = $1', [day, uid]);
  return r;
}
export async function bump(day, uid) {
  await q('insert into wtw.usage (day, id, calls) values ($1, $2, 1) on conflict (day, id) do update set calls = wtw.usage.calls + 1', [day, uid]);
  await q('delete from wtw.usage where day < $1', [day]); // only today is kept
}

/** One change at a time across every process using this database. All of it is saved, or none of it. */
export const alone = async (fn) => locked(await connect(), (db) => inside.run(db, fn));
