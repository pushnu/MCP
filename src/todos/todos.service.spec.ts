import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TodosService } from './todos.service.js';

describe('TodosService', () => {
  let service: TodosService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [TodosService],
    }).compile();

    service = module.get<TodosService>(TodosService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('creates a todo with server-managed fields', () => {
    const todo = service.create({
      title: 'NestJS 공부하기',
      description: 'Todo API 만들기',
    });

    expect(todo).toMatchObject({
      id: 1,
      title: 'NestJS 공부하기',
      description: 'Todo API 만들기',
      completed: false,
    });
    expect(todo.createdAt).toBeInstanceOf(Date);
    expect(todo.updatedAt).toBeInstanceOf(Date);
  });

  it('returns all created todos', () => {
    service.create({ title: '첫 번째 할 일' });
    service.create({ title: '두 번째 할 일' });

    expect(service.findAll()).toHaveLength(2);
  });

  it('updates an existing todo', () => {
    const created = service.create({ title: '공부하기' });
    const updated = service.update(created.id, {
      title: 'NestJS 공부하기',
      completed: true,
    });

    expect(updated.title).toBe('NestJS 공부하기');
    expect(updated.completed).toBe(true);
  });

  it('removes an existing todo', () => {
    const created = service.create({ title: '삭제할 일' });

    expect(service.remove(created.id)).toEqual(created);
    expect(service.findAll()).toHaveLength(0);
  });

  it('throws NotFoundException for an unknown todo', () => {
    expect(() => service.findOne(999)).toThrow(NotFoundException);
    expect(() => service.update(999, { completed: true })).toThrow(
      NotFoundException,
    );
    expect(() => service.remove(999)).toThrow(NotFoundException);
  });
});
