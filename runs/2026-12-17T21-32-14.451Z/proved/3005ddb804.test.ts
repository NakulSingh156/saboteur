import { describe, expect, test } from "vitest";
import { withBase } from "../../src";

describe("withBase - boundary checks", () => {
  test("does not add base when input already starts with base followed by ?", () => {
    // /admin?redirect=x with base /admin should not become /admin/admin?redirect=x
    expect(withBase("/admin?redirect=x", "/admin")).toBe("/admin?redirect=x");
  });

  test("does not add base when input already starts with base followed by /", () => {
    expect(withBase("/admin/dashboard", "/admin")).toBe("/admin/dashboard");
  });

  test("does not add base when input equals base", () => {
    expect(withBase("/admin", "/admin")).toBe("/admin");
  });

  test("adds base when input does not start with base", () => {
    expect(withBase("/foo/bar", "/admin")).toBe("/admin/foo/bar");
  });

  test("does not add base when input starts with base but next char is not boundary", () => {
    // /admin-dashboard should not be treated as having base /admin
    expect(withBase("/admin-dashboard", "/admin")).toBe("/admin/admin-dashboard");
  });

  test("handles base with trailing slash", () => {
    expect(withBase("/admin?redirect=x", "/admin/")).toBe("/admin?redirect=x");
  });
});
