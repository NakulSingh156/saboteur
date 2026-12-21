import { describe, expect, test } from "vitest";
import { $URL } from "../../src";

describe("URL authentication", () => {
  test("password getter returns empty string when no password is set", () => {
    const url = new $URL("https://john@example.com");
    expect(url.password).toEqual("");
  });

  test("password getter returns correct password when it is set", () => {
    const url = new $URL("https://john:doe@example.com");
    expect(url.password).toEqual("doe");
  });
});
