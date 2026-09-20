import { Test, TestingModule } from '@nestjs/testing';
import { HongmanMoodController } from './hongman-mood.controller.js';

describe('HongmanMoodController', () => {
  let controller: HongmanMoodController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HongmanMoodController],
    }).compile();

    controller = module.get<HongmanMoodController>(HongmanMoodController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
