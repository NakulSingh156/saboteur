import { describe, expect, test } from "vitest";
import { $URL } from "../../src";

describe("URL href handling", () => {
  test("href getter correctly formats absolute URL", () => {
    const url = new $URL("https://example.com/path");
    expect(url.href).toEqual("https://example.com/path");
  });

  test("href getter for absolute URL without protocol correctly excludes origin", () => {
    const url = new $URL("https://example.com/path");
    url.protocol = "";
    expect(url.hasProtocol).toBeFalsy();
    expect(url.isAbsolute).toBeTruthy();
    expect(url.href).toEqual("/path");
  });
});
