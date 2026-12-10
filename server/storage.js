// Player profile storage. Uses Postgres when DATABASE_URL is set (works with
// Render Postgres, Neon, Supabase...), otherwise a JSON file in DATA_DIR.
import fs from 'fs';
import path from 'path';

export async function createStorage() {
  if (process.env.DATABASE_URL) {
    try {
      const s = await pgStorage(process.env.DATABASE_URL);
      console.log('[storage] using Postgres');
      return s;
    } catch (e) {
      console.error('[storage] Postgres failed, falling back to JSON file:', e.message);
    }
  }
  const s = fileStorage(process.env.DATA_DIR || './data');
  console.log('[storage] using JSON file in', process.env.DATA_DIR || './data');
  return s;
}

async function pgStorage(url) {
  const { default: pg } = await import('pg');
  const tryConnect = async (ssl) => {
    const pool = new pg.Pool({ connectionString: url, ssl, max: 4 });
    await pool.query('select 1');
    return pool;
  };
  let pool;
  const noSsl = process.env.PGSSL === 'disable' || /sslmode=disable/.test(url);
  try { pool = await tryConnect(noSsl ? false : { rejectUnauthorized: false }); }
  catch (e) { if (noSsl) throw e; pool = await tryConnect(false); }
  await pool.query(`create table if not exists players (
    id text primary key, data jsonb not null, updated_at timestamptz not null default now())`);
  return {
    kind: 'postgres',
    async load(id) {
      const r = await pool.query('select data from players where id = $1', [id]);
      return r.rows[0]?.data || null;
    },
    async save(id, data) {
      await pool.query(`insert into players (id, data, updated_at) values ($1, $2, now())
        on conflict (id) do update set data = excluded.data, updated_at = now()`, [id, data]);
    },
    async flush() {},
  };
}

function fileStorage(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'players.json');
  let db = {};
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { db = {}; }
  let dirty = false, writing = false;
  const write = () => {
    if (!dirty || writing) return;
    dirty = false; writing = true;
    const tmp = file + '.tmp';
    fs.writeFile(tmp, JSON.stringify(db), (err) => {
      if (err) { writing = false; console.error('[storage]', err.message); return; }
      fs.rename(tmp, file, () => { writing = false; });
    });
  };
  setInterval(write, 4000).unref();
  return {
    kind: 'file',
    async load(id) { return db[id] ? JSON.parse(JSON.stringify(db[id])) : null; },
    async save(id, data) { db[id] = JSON.parse(JSON.stringify(data)); dirty = true; },
    async flush() {
      if (!dirty) return;
      dirty = false;
      fs.writeFileSync(file + '.tmp', JSON.stringify(db));
      fs.renameSync(file + '.tmp', file);
    },
  };
}
