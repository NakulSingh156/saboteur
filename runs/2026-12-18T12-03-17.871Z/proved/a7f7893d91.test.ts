import { describe, expect, test } from "vitest";
import { toASCII } from "../../src/punycode";

describe("punycode surrogate pair handling", () => {
  test("encodes boundary high surrogate 0xDBFF with low surrogate 0xDC00", () => {
    // U+10FC00 = high surrogate 0xDBFF + low surrogate 0xDC00
    // 0xDBFF is the maximum valid high surrogate value
    const input = "\uDBFF\uDC00";
    expect(toASCII(input)).toBe("xn--4s22g");
  });

  test("encodes high surrogate 0xDBFE with low surrogate 0xDC00", () => {
    // U+10FBFF = high surrogate 0xDBFE + low surrogate 0xDC00
    // 0xDBFE is just below the boundary
    const input = "\uDBFE\uDC00";
    expect(toASCII(input)).toBe("xn--vy12g");
  });

  test("encodes common emoji astral characters", () => {
    // U+1F600 = grinning face emoji = high surrogate 0xD83D + low surrogate 0xDE00
    const input = "\uD83D\uDE00";
    expect(toASCII(input)).toBe("xn--e28h");
  });

  test("encodes multiple astral characters in sequence", () => {
    // Two astral characters: U+10FC00 + U+1F600
    const input = "\uDBFF\uDC00\uD83D\uDE00";
    expect(toASCII(input)).toBe("xn--e28h59462d");
  });
});