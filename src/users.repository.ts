import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from './database/database.service.js';

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  salt: string;
  createdAt: Date;
}
const USER_COLUMNS =
  'id, email, password_hash AS "passwordHash", salt, created_at AS "createdAt"';
@Injectable()
export class UsersRepository {
  constructor(private readonly db: DatabaseService) {}

  async findByEmail(email: string) {
    return (
      await this.db.query<UserRecord>(
        `SELECT ${USER_COLUMNS} FROM app_private.users WHERE email = $1`,
        [email],
      )
    ).rows[0];
  }

  async create(email: string, passwordHash: string, salt: string) {
    try {
      return (
        await this.db.query<UserRecord>(
          `INSERT INTO app_private.users (id, email, password_hash, salt) VALUES ($1,$2,$3,$4) RETURNING ${USER_COLUMNS}`,
          [randomUUID(), email, passwordHash, salt],
        )
      ).rows[0];
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException('Email already registered');
      throw error;
    }
  }
}
