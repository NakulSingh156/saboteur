import { describe, expect, test } from "vitest";
import { parseAuth } from "../../src";

describe("parseAuth", () => {
  test("returns the username and password of a credential", () => {
    expect(parseAuth("user:pass")).toEqual({
      username: "user",
      password: "pass",
    });
  });

  test("takes the password as the part between the first two colons", () => {
    expect(parseAuth("admin:secret:extra")).toEqual({
      username: "admin",
      password: "secret",
    });
  });

  test("keeps an empty password when no value is present", () => {
    expect(parseAuth("user::pass")).toEqual({
      username: "user",
      password: "",
    });
  });

  test("decodes percent-encoded username and password", () => {
    expect(parseAuth("user%40host:pa%20ss")).toEqual({
      username: "user@host",
      password: "pa ss",
    });
  });
});
