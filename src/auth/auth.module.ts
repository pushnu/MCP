import { DatabaseModule } from '../database/database.module.js';
import { AuthGuard } from './auth.guard.js';
import { SessionsRepository } from './sessions.repository.js';
import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { UsersRepository } from '../users.repository.js';

@Module({
  imports: [DatabaseModule],
  controllers: [AuthController],
  providers: [AuthService, UsersRepository, SessionsRepository, AuthGuard],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}
