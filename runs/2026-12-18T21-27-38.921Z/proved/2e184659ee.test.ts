import { describe, expect, test } from "vitest";
import { $URL } from "../../src";

describe("$URL encodedAuth", () => {
  test("encodes at-sign in username", () => {
    const url = new $URL("https://user%40name:pass@example.com");
    expect(url.username).toBe("user@name");
    expect(url.encodedAuth).toBe("user%40name:pass");
    expect(url.href).toBe("https://user%40name:pass@example.com");
  });

  test("encodes at-sign in password", () => {
    const url = new $URL("https://user:pass%40word@example.com");
    expect(url.username).toBe("user");
    expect(url.password).toBe("pass@word");
    expect(url.encodedAuth).toBe("user:pass%40word");
    expect(url.href).toBe("https://user:pass%40word@example.com");
  });

  test("encodes at-sign in both username and password", () => {
    const url = new $URL("https://user%40name:pass%40word@example.com");
    expect(url.username).toBe("user@name");
    expect(url.password).toBe("pass@word");
    expect(url.encodedAuth).toBe("user%40name:pass%40word");
    expect(url.href).toBe("https://user%40name:pass%40word@example.com");
  });

  test("handles username only with at-sign", () => {
    const url = new $URL("https://user%40name@example.com");
    expect(url.username).toBe("user@name");
    expect(url.password).toBe("");
    expect(url.encodedAuth).toBe("user%40name");
    expect(url.href).toBe("https://user%40name@example.com");
  });
});
