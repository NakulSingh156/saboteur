import { describe, expect, test } from "vitest";
import { parseHost } from "../../src";

describe("parseHost", () => {
  const tests = [
    { input: ":8080", out: { hostname: "", port: "8080" } },
    { input: "", out: { hostname: "", port: undefined } },
  ];

  for (const t of tests) {
    test(`parses host string "${t.input}"`, () => {
      expect(parseHost(t.input)).toStrictEqual(t.out);
    });
  }
});
