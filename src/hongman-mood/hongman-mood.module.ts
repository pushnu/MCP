import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HongmanMoodController } from './hongman-mood.controller.js';
import { HongmanMoodService } from './hongman-mood.service.js';
import { HongmanMood } from './hongman-mood.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([HongmanMood])],
  controllers: [HongmanMoodController],
  providers: [HongmanMoodService]
})
export class HongmanMoodModule {} 