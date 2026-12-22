import { describe, expect, test } from "vitest";
import { parseHost } from "../../src";

describe("parseHost", () => {
  test("parses host with empty hostname and port", () => {
    expect(parseHost(":8080")).toStrictEqual({ hostname: "", port: "8080" });
  });
});
