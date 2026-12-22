import { describe, expect, test } from "vitest";
import { isRelative } from "../../src";

describe("isRelative", () => {
  test("returns true for relative paths starting with ./ or ../", () => {
    expect(isRelative("./foo")).toBe(true);
    expect(isRelative("../foo")).toBe(true);
  });

  test("returns false for absolute paths or paths with internal ./ or ../", () => {
    expect(isRelative("foo/bar/./baz")).toBe(false);
    expect(isRelative("foo/bar/../baz")).toBe(false);
    expect(isRelative("/foo/bar")).toBe(false);
    expect(isRelative("foo/bar")).toBe(false);
  });
});
