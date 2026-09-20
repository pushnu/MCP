import { Module } from '@nestjs/common';
import { HongmanMoodController } from './hongman-mood.controller.js';
import { HongmanMoodService } from './hongman-mood.service.js';

@Module({
  controllers: [HongmanMoodController],
  providers: [HongmanMoodService]
})
export class HongmanMoodModule {}
