import { describe, expect, test } from "vitest";
import { parseFilename } from "../../src";

describe("saboteur da7083cc6f - strict filename regex should allow dotfiles with extensions", () => {
  test("extracts dotfile with extension in strict mode", () => {
    // Dotfiles with extensions (e.g., .env.production, .file.ext) should be extracted
    // in strict mode. The buggy regex /\/([^/.][^/]+\.[^/]+)$/ requires the first
    // character to not be a dot, which would incorrectly return undefined for these.
    expect(parseFilename("/path/to/.env.production", { strict: true })).toBe(".env.production");
    expect(parseFilename("/path/to/.file.ext", { strict: true })).toBe(".file.ext");
    expect(parseFilename("http://example.com/path/to/.config.local", { strict: true })).toBe(".config.local");
  });

  test("still rejects dotfiles without extensions in strict mode", () => {
    // Dotfiles without an extension (just a leading dot) should still return undefined
    // in strict mode, as they don't match the "has an extension" pattern.
    expect(parseFilename("/path/to/.hidden-file", { strict: true })).toBeUndefined();
    expect(parseFilename("/path/to/.env", { strict: true })).toBeUndefined();
    expect(parseFilename("/path/to/.gitignore", { strict: true })).toBeUndefined();
  });
});