import { describe, expect, test } from "vitest";
import { parseQuery } from "../../src";

describe("parseQuery", () => {
  test("ignores a constructor key", () => {
    const parsed = parseQuery("constructor=polluted&foo=bar");
    expect(Object.hasOwn(parsed, "constructor")).toBe(false);
    expect("constructor" in parsed).toBe(false);
    expect(parsed).toEqual({ foo: "bar" });
  });

  test("ignores a lone constructor key", () => {
    const parsed = parseQuery("constructor=polluted");
    expect(Object.keys(parsed)).toEqual([]);
    expect(parsed).toEqual({});
  });

  test("ignores repeated constructor keys among other parameters", () => {
    const parsed = parseQuery("foo=bar&constructor=one&baz=qux&constructor=two");
    expect(Object.keys(parsed).sort()).toEqual(["baz", "foo"]);
    expect(parsed).toEqual({ foo: "bar", baz: "qux" });
  });

  test("ignores an encoded constructor key", () => {
    const parsed = parseQuery("%63onstructor=polluted&foo=bar");
    expect(Object.hasOwn(parsed, "constructor")).toBe(false);
    expect(parsed).toEqual({ foo: "bar" });
  });

  test("ignores a __proto__ key", () => {
    const parsed = parseQuery("__proto__=polluted&foo=bar");
    expect(Object.hasOwn(parsed, "__proto__")).toBe(false);
    expect(parsed).toEqual({ foo: "bar" });
  });

  test("keeps ordinary and repeated keys", () => {
    const parsed = parseQuery("foo=bar&tags=web&tags=dev");
    expect(parsed).toEqual({ foo: "bar", tags: ["web", "dev"] });
  });
});
