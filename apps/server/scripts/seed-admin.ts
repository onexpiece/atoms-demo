import pg from 'pg';
import { hashPassword } from '../src/auth.js';
import { loadConfig } from '../src/config.js';

async function main(): Promise<void> {
  const [email, password] = process.argv.slice(2);
  if (!email || !password || password.length < 8) {
    console.error('usage: pnpm seed:admin <email> <password(>=8)>');
    process.exit(1);
  }
  const cfg = loadConfig();
  const pool = new pg.Pool({ connectionString: cfg.DATABASE_ADMIN_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const hash = await hashPassword(password);
    const u = await client.query(
      `INSERT INTO users(username, email, password_hash, platform_role, status, lang)
       VALUES ($1,$2,$3,'admin','active','zh')
       ON CONFLICT (email) DO UPDATE SET platform_role='admin', password_hash=EXCLUDED.password_hash
       RETURNING id, username`,
      [`admin_${email.split('@')[0]}`, email, hash]
    );
    const user = u.rows[0] as { id: number; username: string };
    const w = await client.query(
      `INSERT INTO workspaces(owner_id, name, plan, is_default) VALUES ($1,$2,'max',true)
       ON CONFLICT DO NOTHING RETURNING id`,
      [user.id, `${user.username}'s Atoms`]
    );
    if (w.rows[0]) {
      await client.query(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING`, [(w.rows[0] as { id: number }).id, user.id]);
    }
    await client.query('COMMIT');
    console.log(`admin ready: id=${user.id} email=${email}`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

void main();