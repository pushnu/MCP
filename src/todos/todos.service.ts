import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { CreateTodoDto } from './dto/create-todo.dto.js';
import { UpdateTodoDto } from './dto/update-todo.dto.js';
import { Todo } from './entities/todo.entity.js';

const TODO_COLUMNS =
  'id, user_id AS "userId", title, description, completed, created_at AS "createdAt", updated_at AS "updatedAt"';
@Injectable()
export class TodosService {
  constructor(private readonly db: DatabaseService) {}

  async create(userId: string, dto: CreateTodoDto): Promise<Todo> {
    const result = await this.db.query<Todo>(
      `INSERT INTO app_private.todos (user_id, title, description) VALUES ($1, $2, $3) RETURNING ${TODO_COLUMNS}`,
      [userId, dto.title, dto.description ?? null],
    );
    return result.rows[0];
  }

  async findAll(userId: string): Promise<Todo[]> {
    return (
      await this.db.query<Todo>(
        `SELECT ${TODO_COLUMNS} FROM app_private.todos WHERE user_id = $1 ORDER BY id`,
        [userId],
      )
    ).rows;
  }

  async findOne(userId: string, id: number): Promise<Todo> {
    return this.requireTodo(
      (
        await this.db.query<Todo>(
          `SELECT ${TODO_COLUMNS} FROM app_private.todos WHERE user_id = $1 AND id = $2`,
          [userId, id],
        )
      ).rows[0],
      id,
    );
  }

  async update(userId: string, id: number, dto: UpdateTodoDto): Promise<Todo> {
    const assignments: string[] = [];
    const values: unknown[] = [userId, id];
    for (const field of ['title', 'description', 'completed'] as const) {
      if (dto[field] !== undefined) {
        values.push(dto[field]);
        assignments.push(`${field} = $${values.length}`);
      }
    }
    if (!assignments.length) return this.findOne(userId, id);
    const result = await this.db.query<Todo>(
      `UPDATE app_private.todos SET ${assignments.join(', ')}, updated_at = now() WHERE user_id = $1 AND id = $2 RETURNING ${TODO_COLUMNS}`,
      values,
    );
    return this.requireTodo(result.rows[0], id);
  }

  async remove(userId: string, id: number): Promise<Todo> {
    const result = await this.db.query<Todo>(
      `DELETE FROM app_private.todos WHERE user_id = $1 AND id = $2 RETURNING ${TODO_COLUMNS}`,
      [userId, id],
    );
    return this.requireTodo(result.rows[0], id);
  }

  private requireTodo(todo: Todo | undefined, id: number): Todo {
    if (!todo) throw new NotFoundException(`Todo ${id}를 찾을 수 없습니다.`);
    return todo;
  }
}
