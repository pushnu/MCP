import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
}

@Injectable()
export class UsersRepository {
  private readonly users = new Map<string, UserRecord>();

  findByEmail(email: string) {
    return this.users.get(email);
  }

  create(email: string, passwordHash: string, salt: string) {
    if (this.users.has(email))
      throw new ConflictException('Email already registered');
    const user = {
      id: randomUUID(),
      email,
      passwordHash,
      salt,
      createdAt: new Date().toISOString(),
    };
    this.users.set(email, user);
    return user;
  }
}
