import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Logger,
} from '@nestjs/common';
import type { Pool, QueryResultRow } from 'pg';
import { createPool } from './database.config.js';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private pool?: Pool;

  async onModuleInit() {
    this.pool = createPool();
    this.pool.on('error', () =>
      Logger.error('Database connection interrupted', 'DatabaseService'),
    );
    try {
      await this.pool.query('SELECT 1');
    } catch {
      await this.pool.end();
      this.pool = undefined;
      throw new Error(
        'Database connection failed; check DATABASE_URL and network',
      );
    }
  }

  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    values: unknown[] = [],
  ) {
    if (!this.pool) throw new Error('Database is not initialized');
    return this.pool.query<T>(sql, values);
  }

  async onModuleDestroy() {
    await this.pool?.end();
  }
}
