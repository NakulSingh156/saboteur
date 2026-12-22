# 5 silent ways your code could break were found tonight

### Proved Blind Spots

| File | Bug Sentence | Test Path | PR Link |
|---|---|---|---|
| src/url.ts | The `isAbsolute` getter compares `this.pathname[0] !== "/"` instead of `=== "/",`, so relative paths are treated as absolute and absolute paths without a protocol as relative, corrupting `href` output. | test/saboteur/3ed3a636f1.test.ts | - |
| src/parse.ts | The strict filename regex now requires the last segment to start with a non-dot character, so dotfiles (e.g. `/path/to/.env`) silently return undefined in strict mode instead of being extracted as filenames. | test/saboteur/da7083cc6f.test.ts | - |
| src/punycode.ts | The high-surrogate detection in toASCII's code-point decode loop now excludes the boundary value 56319 (0xDBFF), so a leading surrogate of 0xDBFF is treated as a lone surrogate instead of being paired with a following low surrogate, corrupting the encoding of astral characters in that range. | test/saboteur/a7f7893d91.test.ts | - |
| src/url.ts | In the `$URL.search` getter, the emptiness guard was tightened to `q.length > 1`, so a one-character serialized query (e.g. from a key-only parameter) is dropped entirely from `search`, `fullpath`, and `href` instead of being prefixed with `?`. | test/saboteur/cfbd68be07.test.ts | - |
| src/utils.ts | In `withBase`, the boundary check for an input that already starts with the base no longer treats `?` as a boundary, so inputs like `/admin?redirect=x` with base `/admin` are wrongly prefixed with the base again, producing `/admin/admin?redirect=x`. | test/saboteur/3005ddb804.test.ts | - |

Test-suite strength: 64.5%
Killed: 20, Survived: 11, Parked: 6

Duration: 27050.7s
