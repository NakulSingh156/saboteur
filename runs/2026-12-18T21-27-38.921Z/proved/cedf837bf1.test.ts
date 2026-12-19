import { describe, expect, test } from "vitest";
import { $URL } from "../../src";

describe("$URL isAbsolute", () => {
  test("returns truthy for URL with protocol", () => {
    const url = new $URL("https://example.com/path");
    expect(url.isAbsolute).toBeTruthy();
  });

  test("returns truthy for pathname starting with slash", () => {
    const url = new $URL("/path/to/resource");
    expect(url.isAbsolute).toBeTruthy();
  });

  test("returns false for relative path without leading slash", () => {
    const url = new $URL("foo/bar");
    expect(url.isAbsolute).toBe(false);
  });

  test("returns false for relative path with no leading slash", () => {
    const url = new $URL("path/to/resource");
    expect(url.isAbsolute).toBe(false);
  });

  test("returns false for empty pathname without protocol", () => {
    const url = new $URL("");
    expect(url.isAbsolute).toBe(false);
  });
});
