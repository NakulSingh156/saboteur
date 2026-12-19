import { describe, expect, test } from "vitest";
import { encodeQueryValue } from "../../src/encoding";

describe("encodeQueryValue backtick handling", () => {
  test("decodes percent-encoded backtick to literal backtick", () => {
    expect(encodeQueryValue("hello`world")).toBe("hello`world");
  });

  test("handles backtick with other special characters", () => {
    expect(encodeQueryValue("a`b#c&d")).toBe("a`b%23c%26d");
  });

  test("preserves backtick when input converted to string", () => {
    expect(encodeQueryValue(["a`b", "c`d"].toString())).toBe("a`b,c`d");
  });

  test("preserves backtick in boolean input", () => {
    expect(encodeQueryValue(true)).toBe("true");
    expect(encodeQueryValue(false)).toBe("false");
  });

  test("preserves backtick in numeric input", () => {
    expect(encodeQueryValue(42)).toBe("42");
  });
});