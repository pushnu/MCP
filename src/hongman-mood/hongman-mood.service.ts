import { Injectable } from '@nestjs/common';
import { HongmanMood } from './interface/hongman-mood.interface.js';
import { CreateHongmanMoodDto } from './CreateHongmanMoodDto.js';

@Injectable()
export class HongmanMoodService {
    private readonly moods:HongmanMood[]=[];
    create(mood:CreateHongmanMoodDto){
        const newMood={...mood, id:this.moods.length+1};
        this.moods.push(newMood);
    }
    findAll():HongmanMood[]{
        return this.moods;
    }
    findOne(id:number):HongmanMood | undefined{
        return this.moods.find(mood=>mood.id===id);
    }
    update(id:number,mood:CreateHongmanMoodDto){
        this.moods[this.moods.findIndex(m=>m.id===id)]= {...mood,id: id}
    }
    remove(id:number):HongmanMood | undefined{
        const index=this.moods.findIndex(m=>m.id===id);
        return this.moods.splice(index,1)[0]
    }
    findByEmotion(emotion: string): HongmanMood[] {
        return this.moods.filter(mood => mood.emotion === emotion);
    }
}
