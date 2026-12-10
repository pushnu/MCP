/** 이 PC에서 도는 Ollama 설정. 환경 설정에서만 읽는다. 없으면 null(AI 분석 꺼짐) */
export interface OllamaConfig {
  model: string;
  /** 끝에 /가 없는 주소. 이 PC(루프백)만 허용한다. */
  baseUrl: string;
}

const DEFAULT_URL = "http://127.0.0.1:11434";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * ROBY_OLLAMA_MODEL(필수), ROBY_OLLAMA_URL(선택).
 * 개인정보가 PC 밖으로 나가지 않도록 루프백이 아닌 주소는 받지 않고 꺼진 것으로 본다.
 */
export function ollamaConfigFromEnv(env: NodeJS.ProcessEnv = process.env): OllamaConfig | null {
  const model = env.ROBY_OLLAMA_MODEL?.trim();
  if (!model) return null;
  const raw = env.ROBY_OLLAMA_URL?.trim() || DEFAULT_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname)) return null;
  return { model, baseUrl: url.origin };
}
