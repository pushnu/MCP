import { Module, type DynamicModule } from "@nestjs/common";
import { AnalysisProvider } from "../analysis/analysis-provider.js";
import { OllamaAnalysisProvider } from "./ollama-analysis.provider.js";
import { ollamaConfigFromEnv } from "./ollama.config.js";

/**
 * 03 보완점 N-03: AI 분석은 이 PC의 Ollama로 한다.
 * ROBY_OLLAMA_MODEL이 있을 때만 AnalysisProvider를 전역으로 내보낸다. 없으면 A-01의 ai.configured가 false다.
 */
@Module({})
export class OllamaModule {
  static fromEnv(env: NodeJS.ProcessEnv = process.env): DynamicModule {
    const config = ollamaConfigFromEnv(env);
    if (!config) return { module: OllamaModule };
    return {
      module: OllamaModule,
      global: true,
      providers: [{ provide: AnalysisProvider, useValue: new OllamaAnalysisProvider(config) }],
      exports: [AnalysisProvider],
    };
  }
}
