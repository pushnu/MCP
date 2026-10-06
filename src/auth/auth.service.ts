import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { UsersRepository, type UserRecord } from '../users.repository.js';
import { CredentialsDto } from './credentials.dto.js';

const deriveKey = promisify(scrypt);
const SESSION_TTL_MS = 60 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly sessions = new Map<
    string,
    { user: UserRecord; expiresAt: number }
  >();
  constructor(private readonly users: UsersRepository) {}

  private publicUser(user: UserRecord) {
    return { id: user.id, email: user.email, createdAt: user.createdAt };
  }

  async register(dto: CredentialsDto) {
    const salt = randomBytes(16).toString('hex');
    const hash = (await deriveKey(dto.password, salt, 64)) as Buffer;
    return this.publicUser(
      this.users.create(dto.email, hash.toString('hex'), salt),
    );
  }

  async login(dto: CredentialsDto) {
    const user = this.users.findByEmail(dto.email);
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
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(key);
    }
    const accessToken = randomBytes(32).toString('base64url');
    this.sessions.set(this.tokenHash(accessToken), {
      user,
      expiresAt: now + SESSION_TTL_MS,
    });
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

  authenticate(authorization?: string) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? '');
    if (!match) throw new UnauthorizedException('Authentication required');
    const key = this.tokenHash(match[1]);
    const session = this.sessions.get(key);
    if (!session || session.expiresAt <= Date.now()) {
      this.sessions.delete(key);
      throw new UnauthorizedException('Invalid or expired token');
    }
    return { key, user: this.publicUser(session.user) };
  }

  logout(authorization?: string) {
    const { key } = this.authenticate(authorization);
    this.sessions.delete(key);
  }
}
