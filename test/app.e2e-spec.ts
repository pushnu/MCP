import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupSwagger } from '../src/swagger.js';
import { TodosService } from '../src/todos/todos.service.js';
import { useMemoryAuth } from './auth-test-helper.js';

describe('Todo API authentication and Swagger', () => {
  let app: INestApplication;
  const todos = {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  };
  beforeEach(async () => {
    vi.clearAllMocks();
    const module = await useMemoryAuth(
      Test.createTestingModule({ imports: [AppModule] }),
    )
      .overrideProvider(TodosService)
      .useValue(todos)
      .compile();
    app = module.createNestApplication();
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
  afterEach(async () => {
    await app.close();
  });
  it('documents Bearer security on every Todo operation', async () => {
    await request(app.getHttpServer()).get('/api').expect(200);
    const response = await request(app.getHttpServer())
      .get('/api-json')
      .expect(200);
    for (const [path, methods] of [
      ['/todos', ['get', 'post']],
      ['/todos/{id}', ['get', 'patch', 'delete']],
    ] as const) {
      for (const method of methods)
        expect(response.body.paths[path][method].security).toEqual([
          { bearer: [] },
        ]);
    }
  });
  it('rejects unauthenticated requests for all Todo operations', async () => {
    const api = request(app.getHttpServer());
    await api.post('/todos').send({ title: 'test' }).expect(401);
    await api.get('/todos').expect(401);
    await api.get('/todos/1').expect(401);
    await api.patch('/todos/1').send({ completed: true }).expect(401);
    await api.delete('/todos/1').expect(401);
    expect(todos.create).not.toHaveBeenCalled();
  });
  it('passes the authenticated owner to every operation and validates input', async () => {
    const api = request(app.getHttpServer());
    const credentials = {
      email: 'owner@example.com',
      password: 'password-12345',
    };
    const user = await api.post('/auth/register').send(credentials).expect(201);
    const login = await api.post('/auth/login').send(credentials).expect(200);
    const token = `Bearer ${login.body.accessToken}`;
    await api
      .post('/todos')
      .set('Authorization', token)
      .send({ title: 'test' })
      .expect(201);
    await api.get('/todos').set('Authorization', token).expect(200);
    await api.get('/todos/1').set('Authorization', token).expect(200);
    await api
      .patch('/todos/1')
      .set('Authorization', token)
      .send({ completed: true })
      .expect(200);
    await api.delete('/todos/1').set('Authorization', token).expect(200);
    for (const method of Object.values(todos))
      expect(method.mock.calls[0][0]).toBe(user.body.id);
    await api
      .post('/todos')
      .set('Authorization', token)
      .send({ title: 'test', userId: 'forged' })
      .expect(400);
    await api
      .patch('/todos/1')
      .set('Authorization', token)
      .send({ title: null })
      .expect(400);
    await api
      .patch('/todos/1')
      .set('Authorization', token)
      .send({ completed: null })
      .expect(400);
    await api.get('/todos/invalid').set('Authorization', token).expect(400);
  });
});
