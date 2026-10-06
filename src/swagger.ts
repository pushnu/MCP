import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Todo List API')
    .setDescription('Todo를 생성, 조회, 수정, 삭제하는 REST API입니다.')
    .setVersion('1.0')
    .addBearerAuth()
    .addTag('auth', '회원가입 및 인증 API')
    .addTag('todos', 'Todo 관리 API')
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);

  SwaggerModule.setup('api', app, documentFactory);
}
