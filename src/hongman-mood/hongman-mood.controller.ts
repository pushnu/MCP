import { Body, Controller, Get, Param, Post, Put, Delete, Query } from '@nestjs/common';
import { HongmanMoodService } from './hongman-mood.service.js';
import { HongmanMood } from './hongman-mood.entity.js';
import { CreateHongmanMoodDto } from './CreateHongmanMoodDto.js';

@Controller('hongman-mood')
export class HongmanMoodController {
    constructor(private hongmanmoodService:HongmanMoodService){};
    @Get()
    findAll(): Promise<HongmanMood[]>{
        return this.hongmanmoodService.findAll();
    }
    @Get('search')
    findByEmotion(@Query('emotion') emotion: string): Promise<HongmanMood[]> {
            return this.hongmanmoodService.findByEmotion(emotion);
    }

    @Get(':id')
    findOne(@Param('id')id:string):Promise<HongmanMood | null>{
        return this.hongmanmoodService.findOne(+id);
    }
    @Post()
    create(@Body()createHongmanDto:CreateHongmanMoodDto){
        return this.hongmanmoodService.create(createHongmanDto);
    }
    @Put(':id')
    update(@Param('id')id:string, @Body()updateHongmanDto:CreateHongmanMoodDto){
        return this.hongmanmoodService.update(+id,updateHongmanDto);
    }
    @Delete(':id')
    remove(@Param('id')id:string){
        return this.hongmanmoodService.remove(+id);
    }
}
