import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { UsersModule } from './users/users.module.js';
import { CatsModule } from './cats/cats.module.js';
import { HongmanMoodModule } from './hongman-mood/hongman-mood.module.js';
import { HongmanMood } from './hongman-mood/hongman-mood.entity.js';

@Module({
  imports: [
    TypeOrmModule.forRoot(
      process.env.DATABASE_URL
        ? {
            type: 'postgres',
            url: process.env.DATABASE_URL,
            entities: [HongmanMood],
            synchronize: true,
            ssl: { rejectUnauthorized: false },
          }
        : {
            type: 'better-sqlite3',
            database: 'db.sqlite',
            entities: [HongmanMood],
            synchronize: true,
          }
    ),
    UsersModule,
    CatsModule,
    HongmanMoodModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}