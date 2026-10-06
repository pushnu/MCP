import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../src/database/database.service.js';
import { UsersRepository, type UserRecord } from '../src/users.repository.js';
import { SessionsRepository } from '../src/auth/sessions.repository.js';
import type { TestingModuleBuilder } from '@nestjs/testing';

export function useMemoryAuth(builder: TestingModuleBuilder) {
  const users = new Map<string, UserRecord>();
  const sessions = new Map<string, { user: UserRecord; expiresAt: number }>();
  return builder
    .overrideProvider(DatabaseService)
    .useValue({})
    .overrideProvider(UsersRepository)
    .useValue({
      findByEmail: async (email: string) => users.get(email),
      create: async (email: string, passwordHash: string, salt: string) => {
        if (users.has(email)) throw new ConflictException();
        const user = {
          id: randomUUID(),
          email,
          passwordHash,
          salt,
          createdAt: new Date(),
        };
        users.set(email, user);
        return user;
      },
    })
    .overrideProvider(SessionsRepository)
    .useValue({
      create: async (key: string, user: UserRecord, expiresAt: number) => {
        sessions.set(key, { user, expiresAt });
      },
      find: async (key: string) => sessions.get(key),
      delete: async (key: string) => {
        sessions.delete(key);
      },
    });
}
