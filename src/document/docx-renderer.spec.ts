import { fillXml } from "./docx-renderer.js";

const p = (...runs: string[]) => `<w:p>${runs.map((t) => `<w:r><w:t>${t}</w:t></w:r>`).join("")}</w:p>`;

describe("fillXml", () => {
  it("run 하나 안의 자리표시를 값으로 바꾸고 다른 run은 그대로 둔다", () => {
    const xml = fillXml(p("이름: {{name}}", "끝"), { name: "김로비" });
    expect(xml).toBe(
      '<w:p><w:r><w:t xml:space="preserve">이름: 김로비</w:t></w:r><w:r><w:t xml:space="preserve">끝</w:t></w:r></w:p>',
    );
  });

  it("여러 run으로 쪼개진 자리표시는 첫 run에 모아 바꾼다", () => {
    const xml = fillXml(p("{{na", "me}", "} 님"), { name: "김로비" });
    expect(xml).toBe(
      '<w:p><w:r><w:t xml:space="preserve">김로비 님</w:t></w:r><w:r><w:t xml:space="preserve"></w:t></w:r><w:r><w:t xml:space="preserve"></w:t></w:r></w:p>',
    );
  });

  it("값은 이스케이프하고 줄바꿈은 <w:br/>, 값 안의 자리표시는 다시 바꾸지 않는다", () => {
    const xml = fillXml(p("{{a}}"), { a: "x<y>&z {{a}}\r\n둘째", b: "" });
    expect(xml).toBe(
      '<w:p><w:r><w:t xml:space="preserve">x&lt;y&gt;&amp;z {{a}}</w:t><w:br/><w:t xml:space="preserve">둘째</w:t></w:r></w:p>',
    );
  });

  it("values에 없는 자리표시와 자리표시가 없는 문단은 그대로 둔다", () => {
    expect(fillXml(p("{{unknown}} &amp; 1"), {})).toBe(
      '<w:p><w:r><w:t xml:space="preserve">{{unknown}} &amp; 1</w:t></w:r></w:p>',
    );
    const plain = p("A &lt; B");
    expect(fillXml(plain, { a: "x" })).toBe(plain);
  });

  it("값의 XML 금지 제어 문자는 뺀다", () => {
    expect(fillXml(p("{{a}}"), { a: "a\u0001b\tc" })).toBe(
      '<w:p><w:r><w:t xml:space="preserve">ab\tc</w:t></w:r></w:p>',
    );
  });
});
