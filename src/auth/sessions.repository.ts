import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import type { UserRecord } from '../users.repository.js';
@Injectable()
export class SessionsRepository {
  constructor(private readonly db: DatabaseService) {}
  async create(key: string, user: UserRecord, expiresAt: number) {
    await this.db.query(
      'DELETE FROM app_private.auth_sessions WHERE expires_at <= $1',
      [new Date(Date.now())],
    );
    await this.db.query(
      'INSERT INTO app_private.auth_sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
      [key, user.id, new Date(expiresAt)],
    );
  }
  async find(key: string) {
    const result = await this.db.query<
      Pick<UserRecord, 'id' | 'email' | 'createdAt'> & { expiresAt: Date }
    >(
      `SELECT u.id, u.email, u.created_at AS "createdAt", s.expires_at AS "expiresAt" FROM app_private.auth_sessions s JOIN app_private.users u ON u.id = s.user_id WHERE s.token_hash = $1`,
      [key],
    );
    const row = result.rows[0];
    return row
      ? { user: row, expiresAt: new Date(row.expiresAt).getTime() }
      : undefined;
  }
  async delete(key: string) {
    await this.db.query(
      'DELETE FROM app_private.auth_sessions WHERE token_hash = $1',
      [key],
    );
  }
}
