import { describe, expect, test } from "vitest";
import { $URL } from "../../src";

describe("saboteur: cfbd68be07 - search getter handles single-char query", () => {
  test("search includes '?' for single-character serialized query (key-only param)", () => {
    // A URL like "?a" parses to query { a: "" } which serializes to "a" (length 1)
    // The bug changes q.length > 0 to q.length > 1, which would drop this query entirely
    const url = new $URL("https://example.com/path?a");

    // Current behavior: search should be "?a"
    expect(url.search).toBe("?a");
    // fullpath and href should also include the query
    expect(url.fullpath).toBe("/path?a");
    expect(url.href).toBe("https://example.com/path?a");
  });

  test("search includes '?' for single-character key with empty value", () => {
    // "?a=" parses to { a: "" } which serializes to "a" (length 1) because empty values are omitted
    // This is the same case as the key-only param - the bug would drop it
    const url = new $URL("https://example.com/path?a=");
    expect(url.search).toBe("?a");
    expect(url.fullpath).toBe("/path?a");
    expect(url.href).toBe("https://example.com/path?a");
  });

  test("search is empty string when query is empty", () => {
    const url = new $URL("https://example.com/path");
    expect(url.search).toBe("");
    expect(url.fullpath).toBe("/path");
    expect(url.href).toBe("https://example.com/path");
  });
});