import { AnalysisProvider } from "../analysis/analysis-provider.js";
import { OllamaModule } from "./ollama.module.js";

describe("OllamaModule", () => {
  it("모델이 정해지지 않으면 AI 제공자를 등록하지 않는다", () => {
    const m = OllamaModule.fromEnv({});
    expect(m.providers ?? []).toHaveLength(0);
    expect(m.exports ?? []).toHaveLength(0);
  });

  it("모델이 정해지면 AnalysisProvider를 전역으로 내보낸다", () => {
    const m = OllamaModule.fromEnv({ ROBY_OLLAMA_MODEL: "qwen3:8b" });
    expect(m.global).toBe(true);
    expect(m.exports).toEqual([AnalysisProvider]);
    const p = m.providers![0] as { provide: unknown; useValue: AnalysisProvider };
    expect(p.provide).toBe(AnalysisProvider);
    expect(p.useValue.model).toBe("qwen3:8b");
  });
});
