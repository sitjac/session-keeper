import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("go", go);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("plaintext", plaintext);
hljs.registerLanguage("python", python);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("yaml", yaml);

const LANGUAGE_ALIASES: Record<string, string> = {
  cjs: "javascript",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  h: "cpp",
  hpp: "cpp",
  html: "xml",
  js: "javascript",
  jsonc: "json",
  jsx: "javascript",
  md: "markdown",
  mjs: "javascript",
  py: "python",
  sh: "bash",
  shell: "bash",
  svg: "xml",
  ts: "typescript",
  tsx: "typescript",
  txt: "plaintext",
  vue: "xml",
  yml: "yaml",
  zsh: "bash",
};

export interface HighlightToken {
  className: string;
  text: string;
}

export interface HighlightedCode {
  language?: string;
  tokens: HighlightToken[];
}

function plainToken(text: string): HighlightToken[] {
  return text ? [{ className: "", text }] : [];
}

function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(amp|lt|gt|quot|#39|#x27);/g,
    (entity, name: string) =>
      ({ amp: "&", gt: ">", lt: "<", quot: '"', "#39": "'", "#x27": "'" })[name] ?? entity,
  );
}

function tokenizeHighlightedHtml(html: string): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  const stack: string[] = [];
  const pushToken = (text: string, className: string) => {
    if (!text) {
      return;
    }
    const last = tokens[tokens.length - 1];
    if (last && last.className === className) {
      last.text += text;
    } else {
      tokens.push({ className, text });
    }
  };
  const pattern = /<span class="([^"]+)">|<\/span>|[^<]+/g;
  let match = pattern.exec(html);

  while (match !== null) {
    const token = match[0];
    if (token === "</span>") {
      stack.pop();
    } else if (token.startsWith("<span")) {
      stack.push(match[1] ?? "");
    } else {
      pushToken(decodeHtmlEntities(token), stack.filter(Boolean).join(" "));
    }
    match = pattern.exec(html);
  }

  return tokens;
}

export function highlightCode(content: string, language?: string): HighlightedCode {
  const requested = language?.trim().toLowerCase();
  const resolved = requested ? (LANGUAGE_ALIASES[requested] ?? requested) : undefined;

  if (resolved && resolved !== "plaintext" && hljs.getLanguage(resolved)) {
    try {
      const result = hljs.highlight(content, { language: resolved, ignoreIllegals: true });
      return {
        language: resolved,
        tokens: tokenizeHighlightedHtml(result.value),
      };
    } catch {
      return { language: resolved, tokens: plainToken(content) };
    }
  }

  if (!resolved && content.trim().length > 0 && content.length <= 4000) {
    try {
      const auto = hljs.highlightAuto(content);
      if (auto.language) {
        return {
          language: auto.language,
          tokens: tokenizeHighlightedHtml(auto.value),
        };
      }
    } catch {
      // Fall through to plain text.
    }
  }

  return { language: resolved, tokens: plainToken(content) };
}
