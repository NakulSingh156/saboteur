import { describe, expect, test } from "vitest";
import { parseURL } from "../../src";

describe("parseURL protocol parsing", () => {
  test("two-letter protocol with host and path", () => {
    expect(structuredClone(parseURL("sc://host/path"))).toEqual({
      protocol: "sc:",
      auth: "",
      host: "host",
      pathname: "/path",
      search: "",
      hash: "",
    });
  });

  test("two-letter protocol with auth, host and path", () => {
    expect(structuredClone(parseURL("ab://user@host/path"))).toEqual({
      protocol: "ab:",
      auth: "user",
      host: "host",
      pathname: "/path",
      search: "",
      hash: "",
    });
  });

  test("two-letter protocol with query and hash", () => {
    expect(structuredClone(parseURL("xy://example.com/foo?bar=baz#qux"))).toEqual({
      protocol: "xy:",
      auth: "",
      host: "example.com",
      pathname: "/foo",
      search: "?bar=baz",
      hash: "#qux",
    });
  });

  test("two-letter protocol with port", () => {
    expect(structuredClone(parseURL("pq://host:8080/path"))).toEqual({
      protocol: "pq:",
      auth: "",
      host: "host:8080",
      pathname: "/path",
      search: "",
      hash: "",
    });
  });
});