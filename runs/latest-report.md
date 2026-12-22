# 7 silent ways your code could break were found tonight

### Proved Blind Spots

| File | Bug Sentence | Test Path | PR Link |
|---|---|---|---|
| src/url.ts | The `password` getter incorrectly defaults to `"password"` instead of an empty string. | test/saboteur/c450abe6a1.test.ts | https://github.com/NakulSingh156/ufo/pull/12 |
| src/parse.ts | The `parseAuth` function incorrectly defaults the password to `"password"` instead of an empty string when the password part is missing. | test/saboteur/4005f508bc.test.ts | https://github.com/NakulSingh156/ufo/pull/13 |
| src/encoding.ts | The `encodeHost` function now lowercases the hostname before punycode conversion, silently altering the casing of hosts passed to it. | test/saboteur/392d9f68f9.test.ts | https://github.com/NakulSingh156/ufo/pull/14 |
| src/url.ts | The `searchParams` getter now incorrectly stringifies non-string query values as `"undefined"` instead of their JSON representation, leading to data loss in query strings. | test/saboteur/07b2887330.test.ts | https://github.com/NakulSingh156/ufo/pull/15 |
| src/parse.ts | The parseAuth function incorrectly defaults the password to "password" instead of an empty string when the password part is missing. | test/saboteur/0a593ce9ff.test.ts | https://github.com/NakulSingh156/ufo/pull/16 |
| src/query.ts | `parseQuery` no longer skips `constructor` keys, so a query string containing `constructor=...` now populates a `constructor` property on the parsed object instead of being ignored. | test/saboteur/b72deaaa6f.test.ts | https://github.com/NakulSingh156/ufo/pull/17 |
| src/punycode.ts | The basic-codepoint filter in the punycode encoder uses `o <= 128` instead of `o < 128`, so the code point U+0080 is passed through as a literal basic character instead of being encoded into the Punycode label, producing invalid encodings for domains containing it. | test/saboteur/14ae9f1f72.test.ts | https://github.com/NakulSingh156/ufo/pull/18 |

Test-suite strength: 63.0%
Killed: 17, Survived: 10, Parked: 3

Total spend: $0.4544

Duration: 27255.1s
