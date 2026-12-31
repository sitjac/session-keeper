import { describe, expect, test } from "vitest";

import { splitSearchHighlights } from "../packages/web/src/features/transcript/search-highlight.js";

describe("splitSearchHighlights", () => {
  test("returns plain text when query is empty", () => {
    expect(splitSearchHighlights("hello world", "  ")).toEqual([
      { text: "hello world", highlighted: false },
    ]);
  });

  test("splits all case-insensitive matches", () => {
    expect(splitSearchHighlights("Author and AUTHOR", "author")).toEqual([
      { text: "Author", highlighted: true },
      { text: " and ", highlighted: false },
      { text: "AUTHOR", highlighted: true },
    ]);
  });

  test("keeps surrounding text and handles no match", () => {
    expect(splitSearchHighlights("foo bar foo", "foo")).toEqual([
      { text: "foo", highlighted: true },
      { text: " bar ", highlighted: false },
      { text: "foo", highlighted: true },
    ]);
    expect(splitSearchHighlights("hello", "missing")).toEqual([
      { text: "hello", highlighted: false },
    ]);
  });
});
