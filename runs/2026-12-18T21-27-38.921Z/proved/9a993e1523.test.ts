import { describe, expect, test } from "vitest";
import { parseURL } from "../../src";

describe("parseURL special protocols", () => {
  test("vbscript protocol with colon is parsed correctly", () => {
    const result = parseURL("vbscript:alert(1)");
    expect(result).toEqual({
      protocol: "vbscript:",
      auth: "",
      host: "",
      href: "vbscript:alert(1)",
      pathname: "alert(1)",
      search: "",
      hash: "",
    });
  });

  test("vbscript protocol uppercase with colon is parsed correctly", () => {
    const result = parseURL("VBSCRIPT:alert(1)");
    expect(result).toEqual({
      protocol: "vbscript:",
      auth: "",
      host: "",
      href: "VBSCRIPT:alert(1)",
      pathname: "alert(1)",
      search: "",
      hash: "",
    });
  });

  test("vbscript protocol with null byte prefix is parsed correctly", () => {
    const result = parseURL("\0vbscript:alert(1)");
    expect(result).toEqual({
      protocol: "vbscript:",
      auth: "",
      host: "",
      href: "vbscript:alert(1)",
      pathname: "alert(1)",
      search: "",
      hash: "",
    });
  });
});