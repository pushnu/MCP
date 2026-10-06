import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import {
  Body,
  Req,
  UseGuards,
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
  ApiBearerAuth,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { TodosService } from './todos.service.js';
import { CreateTodoDto } from './dto/create-todo.dto.js';
import { UpdateTodoDto } from './dto/update-todo.dto.js';
import { Todo } from './entities/todo.entity.js';

@ApiTags('todos')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: '로그인 필요' })
@UseGuards(AuthGuard)
@Controller('todos')
export class TodosController {
  constructor(private readonly todosService: TodosService) {}

  @Post()
  @ApiOperation({ summary: 'Todo 생성' })
  @ApiCreatedResponse({ description: 'Todo 생성 완료', type: Todo })
  @ApiBadRequestResponse({ description: '요청 데이터 검증 실패' })
  create(
    @Req() request: AuthenticatedRequest,
    @Body() createTodoDto: CreateTodoDto,
  ) {
    return this.todosService.create(request.user.id, createTodoDto);
  }

  @Get()
  @ApiOperation({ summary: '내 Todo 목록 조회' })
  @ApiOkResponse({ description: 'Todo 목록', type: Todo, isArray: true })
  findAll(@Req() request: AuthenticatedRequest) {
    return this.todosService.findAll(request.user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Todo 단건 조회' })
  @ApiOkResponse({ description: '조회된 Todo', type: Todo })
  @ApiBadRequestResponse({ description: 'ID가 정수가 아님' })
  @ApiNotFoundResponse({ description: 'Todo를 찾을 수 없음' })
  findOne(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.todosService.findOne(request.user.id, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Todo 수정' })
  @ApiOkResponse({ description: '수정된 Todo', type: Todo })
  @ApiBadRequestResponse({ description: 'ID 또는 요청 데이터 검증 실패' })
  @ApiNotFoundResponse({ description: 'Todo를 찾을 수 없음' })
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() updateTodoDto: UpdateTodoDto,
  ) {
    return this.todosService.update(request.user.id, id, updateTodoDto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Todo 삭제' })
  @ApiOkResponse({ description: '삭제된 Todo', type: Todo })
  @ApiBadRequestResponse({ description: 'ID가 정수가 아님' })
  @ApiNotFoundResponse({ description: 'Todo를 찾을 수 없음' })
  remove(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.todosService.remove(request.user.id, id);
  }
}
