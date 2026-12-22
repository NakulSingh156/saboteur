import { describe, expect, test } from "vitest";
import { parseQuery } from "../../src";

describe("parseQuery", () => {
  test("parses empty query parameters correctly", () => {
    expect(parseQuery("&&")).toEqual({});
    expect(parseQuery("&foo=bar&")).toEqual({ foo: "bar" });
    expect(parseQuery("?&&")).toEqual({});
  });
});
