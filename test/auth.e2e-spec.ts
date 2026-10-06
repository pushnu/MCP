import { useMemoryAuth } from './auth-test-helper.js';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';

describe('Auth API', () => {
  let app: INestApplication;
  const credentials = {
    email: 'test@example.com',
    password: 'test-password-123',
  };
  beforeEach(async () => {
    const module = await useMemoryAuth(
      Test.createTestingModule({
        imports: [AppModule],
      }),
    ).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });
  afterEach(async () => {
    await app.close();
  });

  it('registers, logs in, authenticates and revokes the token', async () => {
    const registered = await request(app.getHttpServer())
      .post('/auth/register')
      .send(credentials)
      .expect(201);
    expect(Object.keys(registered.body).sort()).toEqual([
      'createdAt',
      'email',
      'id',
    ]);
    await request(app.getHttpServer())
      .post('/auth/register')
      .send(credentials)
      .expect(409);
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ ...credentials, email: ' TEST@example.com ' })
      .expect(200);
    const authorization = `Bearer ${login.body.accessToken}`;
    expect(login.body.expiresIn).toBe(3600);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', authorization)
      .expect(200)
      .expect(registered.body);
    await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Authorization', authorization)
      .expect(204);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', authorization)
      .expect(401);
  });

  it('rejects invalid credentials and missing, forged or expired tokens', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'invalid', password: 'short' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ ...credentials, role: 'admin' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/auth/register')
      .send(credentials)
      .expect(201);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ ...credentials, password: 'wrong-password' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ ...credentials, email: 'missing@example.com' })
      .expect(401);
    await request(app.getHttpServer()).get('/auth/me').expect(401);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${'x'.repeat(43)}`)
      .expect(401);
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send(credentials)
      .expect(200);
    const originalNow = Date.now;
    const spy = vi.spyOn(Date, 'now').mockReturnValue(originalNow() + 3600001);
    try {
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${login.body.accessToken}`)
        .expect(401);
    } finally {
      spy.mockRestore();
    }
  });
});
