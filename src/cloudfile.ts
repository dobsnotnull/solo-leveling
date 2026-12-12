import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import pg from 'pg';

/**
 * Keeps the SQLite file in Postgres (Neon), for hosts whose disk is wiped when they sleep.
 * restore() before opening the file; then every change is copied up within about two seconds.
 * Only for one running copy of the bot. Without DATABASE_URL nothing here runs.
 */
export class CloudFile {
  private readonly pool: pg.Pool;
  private timer?: NodeJS.Timeout;
  private saved = 0;
  private saving: Promise<void> = Promise.resolve();

  constructor(url: string, private readonly file: string, private readonly name: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 1, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 30_000 });
    this.pool.on('error', (e) => console.error('[cloudfile] connection:', e.message));
  }

  /** Throws if the cloud can't be reached, so the bot never starts from an empty file by mistake. */
  async restore(): Promise<boolean> {
    await this.pool.query('CREATE TABLE IF NOT EXISTS files (name text PRIMARY KEY, data bytea NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    const r = await this.pool.query<{ data: Buffer }>('SELECT data FROM files WHERE name = $1', [this.name]);
    mkdirSync(dirname(this.file), { recursive: true });
    for (const s of ['', '-wal', '-shm']) rmSync(this.file + s, { force: true });
    if (!r.rows[0]) return false;
    writeFileSync(this.file, r.rows[0].data);
    return true;
  }

  /** changes: total rows changed on the open connection. snapshot: write a clean copy of the database to that path. */
  watch(db: { changes: () => number; snapshot: (to: string) => void }) {
    this.saved = db.changes();
    const save = () => {
      this.saving = this.saving.then(async () => {
        const n = db.changes();
        if (n === this.saved) return;
        const tmp = `${this.file}.copy`;
        rmSync(tmp, { force: true });
        db.snapshot(tmp);
        const data = readFileSync(tmp);
        rmSync(tmp, { force: true });
        await this.pool.query('INSERT INTO files (name, data) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET data = excluded.data, updated_at = now()', [this.name, data]);
        this.saved = n;
      }).catch((e) => console.error('[cloudfile] save failed, trying again:', (e as Error).message));
      return this.saving;
    };
    this.timer = setInterval(() => void save(), 2000);
    this.flush = save;
  }

  flush: () => Promise<void> = async () => {};

  async close() {
    clearInterval(this.timer);
    await this.flush();
    await this.pool.end();
  }
}
