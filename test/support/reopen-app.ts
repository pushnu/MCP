import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../../src/app.module.js";
import { configureApp } from "../../src/configure-app.js";
import { Clock } from "../../src/core/clock.js";
import { Db } from "../../src/core/db.js";
import { prepareDatabase } from "../../src/core/startup.js";
import { TEST_TOKEN, type TestApp } from "./test-app.js";

/**
 * 같은 DB 파일과 시계로 앱을 한 번 더 띄운다 ("앱을 다시 띄운 뒤" 시험용).
 * 원래 앱을 먼저 닫지 않아도 된다. 다 쓰면 반드시 close()를 부른다.
 */
export async function reopenTestApp(t: TestApp): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot({ dbPath: t.db.conn.name, sessionToken: TEST_TOKEN })],
  })
    .overrideProvider(Clock)
    .useValue(t.clock)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  prepareDatabase(app.get(Db), t.clock.now());
  await app.init();
  return app;
}
