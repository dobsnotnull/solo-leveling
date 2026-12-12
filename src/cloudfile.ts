import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import pg from 'pg';

/**
 * Keeps the SQLite file in Postgres (Neon), for hosts whose disk is wiped when they sleep.
 * restore() before opening the file; then every change is copied up within about two seconds.
 * Each start takes over with a new version number, so an older copy still shutting down can't overwrite newer data. Without DATABASE_URL nothing here runs.
 */
export class CloudFile {
  private readonly pool: pg.Pool;
  private timer?: NodeJS.Timeout;
  private saved = 0;
  private version = 0;
  private saving: Promise<void> = Promise.resolve();

  constructor(url: string, private readonly file: string, private readonly name: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 1, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 30_000 });
    this.pool.on('error', (e) => console.error('[cloudfile] connection:', e.message));
  }

  /** Throws if the cloud can't be reached, so the bot never starts from an empty file by mistake. */
  async restore(): Promise<boolean> {
    await this.pool.query('CREATE TABLE IF NOT EXISTS files (name text PRIMARY KEY, data bytea NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    await this.pool.query('ALTER TABLE files ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0');
    const r = await this.pool.query<{ data: Buffer; version: number }>('UPDATE files SET version = version + 1 WHERE name = $1 RETURNING data, version', [this.name]);
    mkdirSync(dirname(this.file), { recursive: true });
    for (const s of ['', '-wal', '-shm']) rmSync(this.file + s, { force: true });
    if (!r.rows[0]) return false;
    this.version = r.rows[0].version;
    writeFileSync(this.file, r.rows[0].data);
    return true;
  }

  /** changes: total rows changed on the open connection. snapshot: write a clean copy of the database to that path. */
  watch(db: { changes: () => number; snapshot: (to: string) => void }) {
    this.saved = db.changes();
    const save = () => {
      const job = this.saving.then(async () => {
        const n = db.changes();
        if (n === this.saved) return;
        const tmp = `${this.file}.copy`;
        rmSync(tmp, { force: true });
        db.snapshot(tmp);
        const data = readFileSync(tmp);
        rmSync(tmp, { force: true });
        const r = await this.pool.query(
          'INSERT INTO files (name, data, version) VALUES ($1, $2, $3) ON CONFLICT (name) DO UPDATE SET data = excluded.data, updated_at = now() WHERE files.version = $3',
          [this.name, data, this.version],
        );
        if (!r.rowCount) throw new Error('a newer copy of the bot has taken over');
        this.saved = n;
      });
      this.saving = job.catch(() => {});
      return job;
    };
    this.timer = setInterval(() => void save().catch((e) => console.error('[cloudfile] save failed, trying again:', (e as Error).message)), 2000);
    this.flush = save;
  }

  /** Saves now; throws if the data did not reach the cloud. */
  flush: () => Promise<void> = async () => {};

  /** Keeps one copy per day, the newest `keep` of them. */
  async daily(day: string, keep: number) {
    await this.flush();
    await this.pool.query('INSERT INTO files (name, data) SELECT $1, data FROM files WHERE name = $2 ON CONFLICT (name) DO NOTHING', [`${this.name}@${day}`, this.name]);
    await this.pool.query('DELETE FROM files WHERE name LIKE $1 AND name NOT IN (SELECT name FROM files WHERE name LIKE $1 ORDER BY name DESC LIMIT $2)', [`${this.name}@%`, keep]);
  }

  async close() {
    clearInterval(this.timer);
    await this.flush().catch((e) => console.error('[cloudfile] last save failed:', (e as Error).message));
    await this.pool.end();
  }
}
