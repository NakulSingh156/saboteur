import { describe, expect, test } from "vitest";
import { resolveURL } from "../../src";

describe("resolveURL query merging", () => {
  test("a later search with no parameters keeps the base query", () => {
    expect(resolveURL("http://example.com/path?foo=bar", "b?bar=1")).toBe(
      "http://example.com/path/b?foo=bar&bar=1",
    );
  });

  test("a later search overrides the values of the base query", () => {
    expect(resolveURL("http://example.com/path?foo=bar", "b?foo=baz")).toBe(
      "http://example.com/path/b?foo=baz",
    );
  });

  test("parameters without values are kept in the merged query", () => {
    expect(
      resolveURL("http://example.com/path?foo=bar&baz=qux", "b?foo&new"),
    ).toBe("http://example.com/path/b?foo&baz=qux&new");
  });

  test("a parameter overridden with an empty value drops the base value", () => {
    expect(
      resolveURL("http://example.com/path?foo=bar&baz=qux", "b?foo="),
    ).toBe("http://example.com/path/b?foo&baz=qux");
  });

  test("a later search with only empty pairs clears the base query", () => {
    expect(resolveURL("http://example.com/path?=", "b?&=")).toBe(
      "http://example.com/path/b",
    );
  });

  test("a later search with only empty pairs clears the base query and keeps the hash", () => {
    expect(
      resolveURL("http://example.com/path?=", "b?&=#sec"),
    ).toBe("http://example.com/path/b#sec");
  });

  test("a later search with only empty pairs clears a query of empty separators", () => {
    expect(resolveURL("http://example.com/path?&", "b?&")).toBe(
      "http://example.com/path/b",
    );
  });

  test("a later search with only empty pairs clears a query of repeated separators", () => {
    expect(resolveURL("http://example.com/path?&=", "b?&=&")).toBe(
      "http://example.com/path/b",
    );
  });

  test("a later search with only empty pairs clears a query of empty assignments", () => {
    expect(resolveURL("http://example.com/path?&=", "b?=")).toBe(
      "http://example.com/path/b",
    );
  });

  test("a later search with parameters overrides a query of empty separators", () => {
    expect(resolveURL("http://example.com/path?=", "b?x=1")).toBe(
      "http://example.com/path/b?x=1",
    );
  });

  test("a later search appends its path to the base path", () => {
    expect(resolveURL("http://example.com/foo?x=1", "bar", "baz?y=2")).toBe(
      "http://example.com/foo/bar/baz?x=1&y=2",
    );
  });

  test("a later search without a query keeps the base query", () => {
    expect(resolveURL("http://example.com/path?foo=bar", "b")).toBe(
      "http://example.com/path/b?foo=bar",
    );
  });

  test("an empty input leaves the base URL unchanged", () => {
    expect(resolveURL("http://example.com/path?foo=bar", "")).toBe(
      "http://example.com/path?foo=bar",
    );
  });
});
