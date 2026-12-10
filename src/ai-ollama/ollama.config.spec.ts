import { ollamaConfigFromEnv } from "./ollama.config.js";

describe("ollamaConfigFromEnv", () => {
  it("모델 이름이 없으면 켜지 않는다", () => {
    expect(ollamaConfigFromEnv({})).toBeNull();
    expect(ollamaConfigFromEnv({ ROBY_OLLAMA_MODEL: "  " })).toBeNull();
  });

  it("주소를 주지 않으면 이 PC의 기본 Ollama 주소를 쓴다", () => {
    expect(ollamaConfigFromEnv({ ROBY_OLLAMA_MODEL: " qwen3:8b " })).toEqual({
      model: "qwen3:8b",
      baseUrl: "http://127.0.0.1:11434",
    });
  });

  it("이 PC(루프백) 주소만 받는다", () => {
    expect(ollamaConfigFromEnv({ ROBY_OLLAMA_MODEL: "m", ROBY_OLLAMA_URL: "http://localhost:11500/" })).toEqual({
      model: "m",
      baseUrl: "http://localhost:11500",
    });
    expect(ollamaConfigFromEnv({ ROBY_OLLAMA_MODEL: "m", ROBY_OLLAMA_URL: "http://[::1]:11434" })?.baseUrl).toBe(
      "http://[::1]:11434",
    );
    for (const url of ["http://192.168.0.5:11434", "https://ollama.example.com", "file:///etc/passwd", "nonsense"]) {
      expect(ollamaConfigFromEnv({ ROBY_OLLAMA_MODEL: "m", ROBY_OLLAMA_URL: url })).toBeNull();
    }
  });
});
