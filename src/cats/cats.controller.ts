import { Controller, Get, Param, Post, Body, Put, Delete } from '@nestjs/common';
import { CreateCatDto } from './CreateCatDto.js';
import { CatsService } from './cats.service.js';
import { Cat } from './interface/cat.interface.js';

@Controller('cats')
export class CatsController {
    constructor(private catsService:CatsService){};
    @Get()  
    findAll() :Cat[]{
        return this.catsService.findAll();
    }
    @Get(':id')
    findOne(@Param('id')id:string):string{
        return `This action returns a #${id} cat`;
    }   
    
    @Post()
    create(@Body() createCatDto: CreateCatDto){
        return this.catsService.create(createCatDto);
    }
    
    @Put(':id')
    update(@Param('id')id: string, @Body() CreateCatDto: CreateCatDto){
        return `This action updates a #${id} cat`;
    }
    @Delete(':id')
    remove(@Param('id')id: string){
        return `This action remove a #${id}`;
    }
    
}
