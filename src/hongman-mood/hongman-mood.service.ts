import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HongmanMood } from './hongman-mood.entity.js';
import { CreateHongmanMoodDto } from './CreateHongmanMoodDto.js';

@Injectable()
export class HongmanMoodService {
    constructor(
        @InjectRepository(HongmanMood)
        private moodRepository: Repository<HongmanMood>,
    ) {}

    async create(mood: CreateHongmanMoodDto) {
        const newMood = this.moodRepository.create(mood);
        return this.moodRepository.save(newMood);
    }

    findAll(): Promise<HongmanMood[]> {
        return this.moodRepository.find();
    }

    findOne(id: number): Promise<HongmanMood | null> {
        return this.moodRepository.findOneBy({ id });
    }

    async update(id: number, mood: CreateHongmanMoodDto) {
        await this.moodRepository.update(id, mood);
    }

    async remove(id: number) {
        const found = await this.moodRepository.findOneBy({ id });
        await this.moodRepository.delete(id);
        return found;
    }

    findByEmotion(emotion: string): Promise<HongmanMood[]> {
        return this.moodRepository.find({ where: { emotion } });
    }
}