import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module.js';
import { setupSwagger } from './../src/swagger.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    setupSwagger(app);
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('serves Swagger UI and an OpenAPI document', async () => {
    await request(app.getHttpServer()).get('/api').expect(200);

    await request(app.getHttpServer())
      .get('/api-json')
      .expect(200)
      .expect((response) => {
        expect(response.body.info.title).toBe('Todo List API');
        expect(response.body.paths['/todos']).toBeDefined();
        expect(response.body.paths['/todos/{id}']).toBeDefined();
      });
  });

  it('supports the todo CRUD flow', async () => {
    const created = await request(app.getHttpServer())
      .post('/todos')
      .send({ title: 'NestJS 공부하기', description: 'CRUD 완성하기' })
      .expect(201);

    expect(created.body).toMatchObject({
      id: 1,
      title: 'NestJS 공부하기',
      description: 'CRUD 완성하기',
      completed: false,
    });

    await request(app.getHttpServer())
      .get('/todos')
      .expect(200)
      .expect((response) => {
        expect(response.body).toHaveLength(1);
      });

    await request(app.getHttpServer())
      .patch('/todos/1')
      .send({ completed: true })
      .expect(200)
      .expect((response) => {
        expect(response.body.completed).toBe(true);
      });

    await request(app.getHttpServer()).delete('/todos/1').expect(200);
    await request(app.getHttpServer()).get('/todos/1').expect(404);
  });

  it('rejects invalid todo input and non-numeric ids', async () => {
    await request(app.getHttpServer())
      .post('/todos')
      .send({ title: '', unexpected: true })
      .expect(400);

    await request(app.getHttpServer()).get('/todos/not-a-number').expect(400);
  });

  afterEach(async () => {
    await app.close();
  });
});
