import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { TodosService } from './todos.service.js';
import { CreateTodoDto } from './dto/create-todo.dto.js';
import { UpdateTodoDto } from './dto/update-todo.dto.js';
import { Todo } from './entities/todo.entity.js';

@ApiTags('todos')
@Controller('todos')
export class TodosController {
  constructor(private readonly todosService: TodosService) {}

  @Post()
  @ApiOperation({ summary: 'Todo 생성' })
  @ApiCreatedResponse({ description: 'Todo 생성 완료', type: Todo })
  @ApiBadRequestResponse({ description: '요청 데이터 검증 실패' })
  create(@Body() createTodoDto: CreateTodoDto) {
    return this.todosService.create(createTodoDto);
  }

  @Get()
  @ApiOperation({ summary: '전체 Todo 조회' })
  @ApiOkResponse({ description: 'Todo 목록', type: Todo, isArray: true })
  findAll() {
    return this.todosService.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Todo 단건 조회' })
  @ApiOkResponse({ description: '조회된 Todo', type: Todo })
  @ApiBadRequestResponse({ description: 'ID가 정수가 아님' })
  @ApiNotFoundResponse({ description: 'Todo를 찾을 수 없음' })
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.todosService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Todo 수정' })
  @ApiOkResponse({ description: '수정된 Todo', type: Todo })
  @ApiBadRequestResponse({ description: 'ID 또는 요청 데이터 검증 실패' })
  @ApiNotFoundResponse({ description: 'Todo를 찾을 수 없음' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateTodoDto: UpdateTodoDto,
  ) {
    return this.todosService.update(id, updateTodoDto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Todo 삭제' })
  @ApiOkResponse({ description: '삭제된 Todo', type: Todo })
  @ApiBadRequestResponse({ description: 'ID가 정수가 아님' })
  @ApiNotFoundResponse({ description: 'Todo를 찾을 수 없음' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.todosService.remove(id);
  }
}
