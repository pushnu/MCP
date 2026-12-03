import { DynamicModule, Global, Inject, Injectable, Module, OnApplicationShutdown } from "@nestjs/common";
import { APP_SESSION_TOKEN } from "../common/access.js";
import { AfterCommit } from "./after-commit.js";
import { Clock } from "./clock.js";
import { CounterService } from "./counter.service.js";
import { Db, DB_PATH } from "./db.js";
import { ExecutionService } from "./execution.service.js";
import { FieldCrypto } from "./field-crypto.js";
import { KeyStore } from "./key-store.js";

export interface CoreOptions {
  dbPath: string;
  sessionToken: string;
}

/** 종료할 때 메모리의 키를 지운다. A-04가 잠금 처리를 더 하면 그쪽을 부르도록 바꾼다. */
@Injectable()
class KeyWiper implements OnApplicationShutdown {
  constructor(@Inject(KeyStore) private readonly keys: KeyStore) {}

  onApplicationShutdown(): void {
    this.keys.close();
  }
}

const SHARED = [Db, KeyStore, FieldCrypto, ExecutionService, Clock, CounterService, AfterCommit];

@Global()
@Module({})
export class CoreModule {
  static forRoot(options: CoreOptions): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: DB_PATH, useValue: options.dbPath },
        { provide: APP_SESSION_TOKEN, useValue: options.sessionToken },
        ...SHARED,
        KeyWiper,
      ],
      exports: [APP_SESSION_TOKEN, ...SHARED],
    };
  }
}
