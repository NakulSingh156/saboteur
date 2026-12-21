import { describe, expect, test } from "vitest";
import { encodeHost } from "../../src";

describe("encodeHost punycode labels", () => {
  test("encodes a label that is only U+0080", () => {
    expect(encodeHost("\u0080")).toBe("xn--a");
  });

  test("encodes U+0080 between basic characters", () => {
    expect(encodeHost("ab\u0080cd")).toBe("xn--abcd-ca");
  });

  test("encodes U+0080 in one label of a multi-label host", () => {
    expect(encodeHost("abc.\u0080.def")).toBe("abc.xn--a.def");
  });

  test("encodes U+0081 alongside U+0080", () => {
    expect(encodeHost("\u0081\u0080")).toBe("xn--ab");
  });
});
