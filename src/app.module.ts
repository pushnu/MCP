import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { UsersModule } from './users/users.module.js';
import { CatsModule } from './cats/cats.module.js';
import { HongmanMoodModule } from './hongman-mood/hongman-mood.module.js';

@Module({
  imports: [UsersModule, CatsModule, HongmanMoodModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
