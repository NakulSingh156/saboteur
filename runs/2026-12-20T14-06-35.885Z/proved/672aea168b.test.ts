import { describe, expect, test } from "vitest";
import { encodeHost } from "../../src";

describe("encodeHost", () => {
  test("preserves the casing of the hostname", () => {
    expect(encodeHost("ExAmPle.COM")).toBe("ExAmPle.COM");
    expect(encodeHost("WWW.Example.Com")).toBe("WWW.Example.Com");
    expect(encodeHost("Example-Host.IO")).toBe("Example-Host.IO");
  });

  test("keeps userinfo casing intact while encoding the hostname", () => {
    expect(encodeHost("User@Example.COM")).toBe("User@Example.COM");
  });

  test("encodes non-ASCII hostnames without changing case", () => {
    expect(encodeHost("EXAMPLE.भारत.COM")).toBe("EXAMPLE.xn--h2brj9c.COM");
  });

  test("returns an empty string for the default argument", () => {
    expect(encodeHost()).toBe("");
    expect(encodeHost("")).toBe("");
  });
});
