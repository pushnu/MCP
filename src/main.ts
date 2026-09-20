import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors();  
  const config = new DocumentBuilder()
    .setTitle('홍만봇 API')
    .setDescription('홍만이의 감정을 조회하는 API')
    .setVersion('1.0')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('hongmanapi', app, document);

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();