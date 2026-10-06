import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../dist/app.module.js';
import { setupSwagger } from '../dist/swagger.js';
import { createPool } from '../src/database/database.config.js';

const email = `db-check-${randomUUID()}@example.com`;
const credentials = { email, password: randomUUID() };
const pool = createPool();
let app;
async function startApp() {
  const instance = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  instance.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  setupSwagger(instance);
  await instance.init();
  return instance;
}
try {
  app = await startApp();
  const api = () => request(app.getHttpServer());
  await api().post('/auth/register').send(credentials).expect(201);
  await api().post('/auth/register').send(credentials).expect(409);
  await api()
    .post('/auth/login')
    .send({ ...credentials, password: 'wrong-password-123' })
    .expect(401);
  const login = await api().post('/auth/login').send(credentials).expect(200);
  const authorization = `Bearer ${login.body.accessToken}`;
  await api().get('/auth/me').set('Authorization', authorization).expect(200);
  await api()
    .get('/api-json')
    .expect(200)
    .expect((response) => {
      if (!response.body.paths['/auth/login'])
        throw new Error('Swagger auth route missing');
    });
  await app.close();
  app = undefined;
  app = await startApp();
  await api()
    .get('/auth/me')
    .set('Authorization', authorization)
    .expect(200)
    .expect((response) => {
      if (response.body.email !== email)
        throw new Error('User persistence verification failed');
    });
  await api()
    .post('/auth/logout')
    .set('Authorization', authorization)
    .expect(204);
  await api().get('/auth/me').set('Authorization', authorization).expect(401);
  const second = await api().post('/auth/login').send(credentials).expect(200);
  await pool.query(
    "UPDATE app_private.auth_sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1",
    [second.body.user.id],
  );
  await api()
    .get('/auth/me')
    .set('Authorization', `Bearer ${second.body.accessToken}`)
    .expect(401);
  console.log(
    'Database verification passed: signup, duplicate email, invalid login, login, Swagger, restart persistence, logout and expiry',
  );
} catch (error) {
  console.error(
    'Database verification failed:',
    error.code ??
      error.message?.replace(/postgres(?:ql)?:\/\/\S+/g, '[REDACTED]') ??
      'UNKNOWN',
  );
  process.exitCode = 1;
} finally {
  await app?.close();
  try {
    await pool.query('DELETE FROM app_private.users WHERE email = $1', [email]);
    console.log('Temporary verification user and sessions removed');
  } finally {
    await pool.end();
  }
}
