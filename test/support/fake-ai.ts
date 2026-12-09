import { Global, Module, type DynamicModule } from "@nestjs/common";
import { AnalysisProvider, type AnalysisRequest } from "../../src/analysis/analysis-provider.js";

/** 시험용 가짜 AI 제공자. 외부로 아무것도 보내지 않고, 부른 횟수와 요청을 남긴다. */
export class FakeAnalysisProvider extends AnalysisProvider {
  readonly name = "fake-ai";
  readonly model = "fake-model-1";
  readonly analyze = vi.fn<(req: AnalysisRequest, signal: AbortSignal) => Promise<unknown>>(async () => ({}));
}

/** createTestApp({ imports: [fakeAiModule(provider)] })로 AnalysisProvider를 등록한다. */
export function fakeAiModule(provider: AnalysisProvider = new FakeAnalysisProvider()): DynamicModule {
  @Global()
  @Module({})
  class FakeAiModule {}
  return {
    module: FakeAiModule,
    providers: [{ provide: AnalysisProvider, useValue: provider }],
    exports: [AnalysisProvider],
  };
}
