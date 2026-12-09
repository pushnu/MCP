/** 마지막 글자에 받침이 있으면 첫 조사, 없으면 둘째 조사를 붙인다. 한글이 아니면 첫 조사를 쓴다. */
export function withJosa(word: string, pair: "이/가" | "을/를"): string {
  const [withBatchim, without] = pair.split("/") as [string, string];
  const last = word.trimEnd().at(-1);
  if (last === undefined) return word;
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return `${word}${withBatchim}`;
  return `${word}${code % 28 === 0 ? without : withBatchim}`;
}
