import { describe, expect, it } from "vitest";

import { highlightCode } from "../packages/web/src/code-highlight.js";

describe("code highlighting", () => {
  it("highlights TypeScript and keeps raw code text intact", () => {
    const code = 'const danger = "<script>alert(1)</script>";';
    const highlighted = highlightCode(code, "ts");
    expect(highlighted.language).toBe("typescript");
    expect(highlighted.tokens.some((token) => token.className.includes("hljs-keyword"))).toBe(true);
    expect(highlighted.tokens.some((token) => token.className.includes("hljs-string"))).toBe(true);
    expect(highlighted.tokens.map((token) => token.text).join("")).toBe(code);
  });

  it("supports common language aliases and falls back to plain text", () => {
    expect(highlightCode("echo hi", "sh").tokens.some((token) => token.className)).toBe(true);
    expect(highlightCode("<div />", "vue").language).toBe("xml");
    expect(highlightCode("plain <text>", "plaintext")).toEqual({
      language: "plaintext",
      tokens: [{ className: "", text: "plain <text>" }],
    });
  });
});
