import { OLLAMA_TIMEOUT_MS, OllamaAnalysisProvider } from "./ollama-analysis.provider.js";

const PAYLOAD = Buffer.from(
  JSON.stringify({
    blocks: [
      { blockId: "B01", text: "[이름] 님, 직무교육을 안내합니다." },
      { blockId: "B03", text: "제출 마감: 12월 4일(금) 오후 6시" },
    ],
    model: "qwen3:8b",
    promptVersion: "2026-12-10",
    provider: "ollama",
    purposes: ["EVENTS"],
  }),
  "utf8",
);
const RESULT = { summary: "요약", infoRequirements: [], documentRequirements: [], events: [], uncertainties: [] };
const ok = (content: string) =>
  new Response(JSON.stringify({ model: "qwen3:8b", message: { role: "assistant", content }, done: true }), {
    status: 200,
  });

describe("OllamaAnalysisProvider", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const provider = new OllamaAnalysisProvider({ model: "qwen3:8b", baseUrl: "http://127.0.0.1:11434" });
  const analyze = (signal = new AbortController().signal) =>
    provider.analyze({ payload: PAYLOAD, timeZone: "Asia/Seoul", today: "2026-12-01" }, signal);
  const body = (call = 0) => JSON.parse(fetchMock.mock.calls[call]![1].body as string) as Record<string, any>;

  beforeEach(() => {
    fetchMock = vi.fn(async () => ok(JSON.stringify(RESULT)));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("이름·모델·대기 시간을 알린다", () => {
    expect(provider.name).toBe("ollama");
    expect(provider.model).toBe("qwen3:8b");
    expect(provider.timeoutMs).toBe(OLLAMA_TIMEOUT_MS);
  });

  it("이 PC의 Ollama chat API에 저장한 바이트를 그대로 사용자 메시지로 보낸다", async () => {
    const signal = new AbortController().signal;
    await analyze(signal);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(init.method).toBe("POST");
    expect(init.signal).toBe(signal);
    const b = body();
    expect(b.model).toBe("qwen3:8b");
    expect(b.stream).toBe(false);
    expect(b.think).toBe(false);
    expect(b.options).toMatchObject({ temperature: 0 });
    expect(b.messages).toHaveLength(2);
    expect(b.messages[0].role).toBe("system");
    expect(b.messages[1]).toEqual({ role: "user", content: PAYLOAD.toString("utf8") });
  });

  it("지시문에 기준 날짜·시간대를 넣고, 응답 형식은 보낸 블록 ID만 허용한다", async () => {
    await analyze();
    const b = body();
    expect(b.messages[0].content).toContain("2026-12-01");
    expect(b.messages[0].content).toContain("Asia/Seoul");
    const blockId = b.format.properties.events.items.properties.evidence.properties.blockId;
    expect(blockId.enum).toEqual(["B01", "B03"]);
  });

  it("응답 본문의 JSON을 꺼내 준다", async () => {
    await expect(analyze()).resolves.toEqual(RESULT);
  });

  it("JSON이 아닌 응답은 null로 넘겨 검증에서 걸리게 한다", async () => {
    fetchMock.mockResolvedValue(ok("죄송하지만 JSON을 만들 수 없습니다"));
    await expect(analyze()).resolves.toBeNull();
  });

  it("생각 끄기를 모르는 모델(400)이면 think 없이 한 번 더 보낸다", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "think not supported" }), { status: 400 }));
    await expect(analyze()).resolves.toEqual(RESULT);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(body(1)).not.toHaveProperty("think");
  });

  it("실패하면 상태 코드만 담은 오류를 던진다", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "model '김로비' not found" }), { status: 404 }));
    const e = (await analyze().catch((err: unknown) => err)) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toContain("404");
    expect(e.message).not.toContain("김로비");
  });

  it("모델이 없으면(404) 이 PC의 Ollama에 모델 받기를 한 번만 맡긴다", async () => {
    const p = new OllamaAnalysisProvider({ model: "qwen3:8b", baseUrl: "http://127.0.0.1:11434" });
    let finishPull!: (r: Response) => void;
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/api/pull")
        ? new Promise<Response>((r) => (finishPull = r))
        : new Response(JSON.stringify({ error: "model not found" }), { status: 404 }),
    );
    const run = () =>
      p.analyze({ payload: PAYLOAD, timeZone: "Asia/Seoul", today: "2026-12-01" }, new AbortController().signal);

    await expect(run()).rejects.toThrow("404");
    await expect(run()).rejects.toThrow("404");
    const pulls = fetchMock.mock.calls.filter(([url]) => (url as string).endsWith("/api/pull"));
    expect(pulls).toHaveLength(1);
    expect(pulls[0]![0]).toBe("http://127.0.0.1:11434/api/pull");
    expect(JSON.parse(pulls[0]![1].body as string)).toEqual({ model: "qwen3:8b", stream: false });

    // 받기가 끝난 뒤에도 모델이 없으면 다시 맡긴다.
    finishPull(new Response("{}", { status: 200 }));
    await new Promise((r) => setTimeout(r, 0));
    await expect(run()).rejects.toThrow("404");
    expect(fetchMock.mock.calls.filter(([url]) => (url as string).endsWith("/api/pull"))).toHaveLength(2);
  });
});
