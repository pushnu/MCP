import { AuthModule } from './auth/auth.module.js';
import { Module } from '@nestjs/common';
import { TodosModule } from './todos/todos.module.js';

@Module({
  imports: [TodosModule, AuthModule],
})
export class AppModule {}
