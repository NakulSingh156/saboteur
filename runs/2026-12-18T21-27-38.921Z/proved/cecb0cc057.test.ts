import { describe, expect, test } from "vitest";
import { normalizeURL } from "../../src";

describe("normalizeURL hash fragment decoding", () => {
  test("decodes percent-encoded slash in hash fragment", () => {
    expect(normalizeURL("http://example.com/path#fragment%2Fwith%2Fslashes")).toBe(
      "http://example.com/path#fragment/with/slashes"
    );
  });

  test("decodes percent-encoded slash in hash with mixed encoding", () => {
    expect(normalizeURL("#foo%2Fbar%20baz")).toBe("#foo/bar%20baz");
  });

  test("decodes percent-encoded slash in hash after path", () => {
    expect(normalizeURL("/path/to#section%2Fsubsection")).toBe(
      "/path/to#section/subsection"
    );
  });

  test("decodes multiple percent-encoded slashes in hash", () => {
    expect(normalizeURL("https://host.com/a/b#x%2Fy%2Fz")).toBe(
      "https://host.com/a/b#x/y/z"
    );
  });

  test("decodes percent-encoded slash in hash as literal slash", () => {
    const input = "http://example.com#a%2Fb%2Fc";
    const result = normalizeURL(input);
    expect(result).toBe("http://example.com#a/b/c");
  });
});