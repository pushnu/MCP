import { NotFoundException } from '@nestjs/common';
import { TodosService } from './todos.service.js';
import { DatabaseService } from '../database/database.service.js';

describe('Todo database ownership', () => {
  const query = vi.fn();
  const service = new TodosService({ query } as unknown as DatabaseService);
  beforeEach(() => query.mockReset());
  it('scopes reads, updates and deletes to both owner and id', async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(service.findOne('owner-id', 12)).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      service.update('owner-id', 12, { completed: true }),
    ).rejects.toThrow(NotFoundException);
    await expect(service.remove('owner-id', 12)).rejects.toThrow(
      NotFoundException,
    );
    for (const [sql, values] of query.mock.calls) {
      expect(sql).toContain('WHERE user_id = $1 AND id = $2');
      expect(values.slice(0, 2)).toEqual(['owner-id', 12]);
    }
  });
  it('uses parameterized values for creation and owner-filtered listing', async () => {
    query.mockResolvedValue({ rows: [{ id: 1 }] });
    const title = "don't interpolate this";
    await service.create('owner-id', { title });
    expect(query.mock.calls[0][0]).not.toContain(title);
    expect(query.mock.calls[0][1]).toEqual(['owner-id', title, null]);
    await service.findAll('owner-id');
    expect(query.mock.calls[1][0]).toContain('WHERE user_id = $1');
    expect(query.mock.calls[1][1]).toEqual(['owner-id']);
  });
});
