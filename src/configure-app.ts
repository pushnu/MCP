import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ApiError } from "./common/api-error.js";
import { ApiExceptionFilter } from "./common/api-exception.filter.js";

/** main.ts와 시험이 같은 설정을 쓰도록 한곳에 둔다. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix("api");
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      exceptionFactory: (errors) =>
        new ApiError(400, "VALIDATION_ERROR", "요청 값을 확인해 주세요.", { fields: errors.map((e) => e.property) }),
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();
}
