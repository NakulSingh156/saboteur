import { describe, expect, test } from "vitest";
import { $URL } from "../../src";

describe("$URL search getter with single-character query", () => {
  test("search includes ? for single-key query with empty value", () => {
    const url = new $URL("https://example.com?a");
    expect(url.search).toBe("?a");
  });

  test("fullpath includes search for single-key query with empty value", () => {
    const url = new $URL("https://example.com/path?a");
    expect(url.fullpath).toBe("/path?a");
  });

  test("href includes search for single-key query with empty value", () => {
    const url = new $URL("https://example.com?a");
    expect(url.href).toBe("https://example.com?a");
  });

  test("searchParams works for single-key query with empty value", () => {
    const url = new $URL("https://example.com?a");
    expect(url.searchParams.get("a")).toBe("");
  });
});
