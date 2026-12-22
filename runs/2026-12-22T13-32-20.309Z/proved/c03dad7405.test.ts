import { describe, expect, test } from "vitest";
import { $URL } from "../../src";

describe("$URL port behavior", () => {
  test("port should be empty string when no port is specified", () => {
    const url = new $URL("https://example.com/path");
    expect(url.port).toBe("");
  });

  test("port should return the correct port when specified", () => {
    const url = new $URL("https://example.com:8080/path");
    expect(url.port).toBe("8080");
  });
});
