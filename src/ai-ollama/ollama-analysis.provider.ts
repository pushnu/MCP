import { analysisResultSchema, analysisSystemPrompt } from "../analysis/analysis-prompt.js";
import { AnalysisProvider, type AnalysisRequest } from "../analysis/analysis-provider.js";
import type { OllamaConfig } from "./ollama.config.js";

/** 이 PC의 CPU에서도 끝나도록 넉넉히 잡은 응답 대기 (03 보완점의 임의 값). 화면 FindScheduleScreen의 POLL_LIMIT이 이보다 길다. */
export const OLLAMA_TIMEOUT_MS = 300_000;
/** 지시문·원문·응답이 잘리지 않을 문맥 길이 (03 보완점의 임의 값) */
export const OLLAMA_CONTEXT_TOKENS = 8192;

/** 실패한 Ollama 호출. 응답 본문에는 원문이 담길 수 있어 상태 코드만 남긴다. */
export class OllamaHttpError extends Error {
  constructor(readonly status: number) {
    super(`ollama ${status}`);
  }
}

/**
 * C-04 분석을 이 PC의 Ollama(무료, 로컬)로 돌린다. 전송 JSON은 PC 밖으로 나가지 않는다.
 * 응답 형식은 JSON Schema(format)로 묶고, 검증은 validateAnalysisResult가 한다.
 */
export class OllamaAnalysisProvider extends AnalysisProvider {
  readonly name = "ollama";
  readonly model: string;
  override readonly timeoutMs = OLLAMA_TIMEOUT_MS;

  constructor(private readonly config: OllamaConfig) {
    super();
    this.model = config.model;
  }

  async analyze(req: AnalysisRequest, signal: AbortSignal): Promise<unknown> {
    const content = req.payload.toString("utf8");
    const blocks = (JSON.parse(content) as { blocks: { blockId: string }[] }).blocks;
    const body = {
      model: this.model,
      stream: false,
      think: false,
      options: { temperature: 0, num_ctx: OLLAMA_CONTEXT_TOKENS },
      format: analysisResultSchema(blocks.map((b) => b.blockId)),
      messages: [
        { role: "system", content: analysisSystemPrompt({ today: req.today, timeZone: req.timeZone }) },
        { role: "user", content },
      ],
    };

    let res = await this.post(body, signal);
    // 생각(think) 끄기를 모르는 모델은 400을 준다. 그때만 think 없이 한 번 더 보낸다.
    if (res.status === 400) {
      const { think: _think, ...withoutThink } = body;
      res = await this.post(withoutThink, signal);
    }
    if (!res.ok) throw new OllamaHttpError(res.status);

    const reply = (await res.json()) as { message?: { content?: unknown } };
    const text = reply.message?.content;
    if (typeof text !== "string") return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      // 검증에서 AI_RESPONSE_INVALID가 된다.
      return null;
    }
  }

  private post(body: object, signal: AbortSignal): Promise<Response> {
    return fetch(`${this.config.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  }
}
