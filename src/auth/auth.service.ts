import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { UsersRepository, type UserRecord } from '../users.repository.js';
import { CredentialsDto } from './credentials.dto.js';
import { SessionsRepository } from './sessions.repository.js';

const deriveKey = promisify(scrypt);
const SESSION_TTL_MS = 60 * 60 * 1000;

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersRepository,
    private readonly sessions: SessionsRepository,
  ) {}

  private publicUser(user: Pick<UserRecord, 'id' | 'email' | 'createdAt'>) {
    return { id: user.id, email: user.email, createdAt: user.createdAt };
  }

  async register(dto: CredentialsDto) {
    const salt = randomBytes(16).toString('hex');
    const hash = (await deriveKey(dto.password, salt, 64)) as Buffer;
    return this.publicUser(
      await this.users.create(dto.email, hash.toString('hex'), salt),
    );
  }

  async login(dto: CredentialsDto) {
    const user = await this.users.findByEmail(dto.email);
    const hash = (await deriveKey(
      dto.password,
      user?.salt ?? 'invalid-user-salt',
      64,
    )) as Buffer;
    if (
      !user ||
      !timingSafeEqual(hash, Buffer.from(user.passwordHash, 'hex'))
    ) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const now = Date.now();

    const accessToken = randomBytes(32).toString('base64url');
    await this.sessions.create(
      this.tokenHash(accessToken),
      user,
      now + SESSION_TTL_MS,
    );
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: SESSION_TTL_MS / 1000,
      user: this.publicUser(user),
    };
  }

  private tokenHash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  async authenticate(authorization?: string) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? '');
    if (!match) throw new UnauthorizedException('Authentication required');
    const key = this.tokenHash(match[1]);
    const session = await this.sessions.find(key);
    if (!session || session.expiresAt <= Date.now()) {
      await this.sessions.delete(key);
      throw new UnauthorizedException('Invalid or expired token');
    }
    return { key, user: this.publicUser(session.user) };
  }

  async logout(authorization?: string) {
    const { key } = await this.authenticate(authorization);
    await this.sessions.delete(key);
  }
}
