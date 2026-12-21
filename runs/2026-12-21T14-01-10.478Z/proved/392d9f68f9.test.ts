import { describe, expect, test } from "vitest";
import { encodeHost } from "../../src";

describe("encodeHost", () => {
  test("keeps uppercase ASCII hostnames unchanged", () => {
    expect(encodeHost("EXAMPLE.COM")).toBe("EXAMPLE.COM");
    expect(encodeHost("Example.ORG")).toBe("Example.ORG");
  });

  test("preserves mixed casing in hostnames", () => {
    expect(encodeHost("ExAmPle.CaSE.Com")).toBe("ExAmPle.CaSE.Com");
    expect(encodeHost("Example-Host.COM")).toBe("Example-Host.COM");
  });

  test("preserves the casing of punycode-encoded labels", () => {
    expect(encodeHost("München.de")).toBe("xn--Mnchen-3ya.de");
    expect(encodeHost("MÜNCHEN.de")).toBe("xn--MNCHEN-psa.de");
    expect(encodeHost("Ünïcodé.Com")).toBe("xn--ncod-fna6ftb.Com");
  });

  test("preserves the casing of the userinfo before the host", () => {
    expect(encodeHost("USER@Example.COM")).toBe("USER@Example.COM");
    expect(encodeHost("user@EXAMPLE.com")).toBe("user@EXAMPLE.com");
  });

  test("leaves lowercase hostnames unchanged", () => {
    expect(encodeHost("example.com")).toBe("example.com");
    expect(encodeHost("")).toBe("");
  });
});
