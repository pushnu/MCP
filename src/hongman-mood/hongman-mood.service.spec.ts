import { Test, TestingModule } from '@nestjs/testing';
import { HongmanMoodService } from './hongman-mood.service.js';

describe('HongmanMoodService', () => {
  let service: HongmanMoodService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [HongmanMoodService],
    }).compile();

    service = module.get<HongmanMoodService>(HongmanMoodService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
