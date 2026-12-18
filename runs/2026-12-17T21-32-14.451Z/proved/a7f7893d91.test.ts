import { describe, expect, test } from "vitest";
import { encodeHost } from "../../src";

// Regression test for a bug in src/punycode.ts where the high-surrogate
// detection in toASCII's code-point decode loop used `r < 56319` instead of
// `r <= 56319`, excluding the boundary leading surrogate 0xDBFF. Astral
// characters whose leading surrogate is 0xDBFF (U+10000..U+10FFFF) were then
// encoded as lone surrogates, producing corrupted punycode.
describe("punycode: high-surrogate boundary 0xDBFF (0xDBFF must pair with low surrogate)", () => {
  test("U+10FFFF (leading surrogate 0xDBFF) encodes to punycode", () => {
    // U+10FFFF = high surrogate 0xDBFF (56319, the excluded boundary) + low 0xDFFF
    expect(encodeHost("\u{10FFFF}")).toBe("xn--dn32g");
  });

  test("U+10FC00 (leading surrogate 0xDBFF) encodes to punycode", () => {
    // U+10FC00 = high surrogate 0xDBFF + low surrogate 0xDC00
    expect(encodeHost("\u{10FC00}")).toBe("xn--4s22g");
  });

  test("encodeHost output stays within the punycode alphabet", () => {
    // Corrupted lone-surrogate decoding can emit stray characters outside the
    // punycode/base-36 alphabet produced by the encoder.
    const output = encodeHost("a\u{10FFFF}b.example");
    expect(output).toBe("xn--ab-ke24y.example");
    expect(output).toMatch(/^[a-z0-9.-]+$/);
  });

  test("multi-label host with U+10FFFF label encodes correctly", () => {
    expect(encodeHost("\u{10FFFF}.example")).toBe("xn--dn32g.example");
  });

  test("lowest astral character U+10000 still encodes (control)", () => {
    // U+10000 = high surrogate 0xD800 (55296) + low 0xDC00: unaffected by the bug.
    expect(encodeHost("\u{10000}")).toBe("xn--2n7c");
  });

  test("astral character U+1D11E (leading surrogate 0xD834) still encodes (control)", () => {
    // U+1D11E = high surrogate 0xD834 (not near the boundary) + low 0xDD1E.
    expect(encodeHost("\u{1D11E}")).toBe("xn--md1h");
  });
});
