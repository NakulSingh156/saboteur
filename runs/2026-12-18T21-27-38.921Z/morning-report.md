# 8 silent ways your code could break were found tonight

### Proved Blind Spots

| File | Bug Sentence | Test Path | PR Link |
|---|---|---|---|
| src/encoding.ts | In `encodeQueryValue`, the step that un-escapes `%60` back to a literal backtick was mistakenly replaced with the pipe un-escape (`ENC_PIPE_RE` → `\|`), so query values now emit `%7C` for `\|` and keep backticks percent-encoded instead of restoring `\|` and `` ` ``. | test/saboteur/7b060a7199.test.ts | https://github.com/NakulSingh156/ufo/pull/3 |
| src/parse.ts | In `parseURL`, the protocol-capture regex requires at least 3 protocol characters (`{3,}`) instead of 2, so two-letter protocols like `sc://host/path` or `ab://…` are no longer recognized and get parsed with an empty protocol/host/path instead of being split correctly. | test/saboteur/26dbe08613.test.ts | https://github.com/NakulSingh156/ufo/pull/4 |
| src/parse.ts | The special-protocol regex in `parseURL` drops the trailing colon from the `vbscript` alternative, so `vbscript:alert(1)` is parsed with `protocol: "vbscript"` and a pathname starting with a stray colon instead of `protocol: "vbscript:"`. | test/saboteur/9a993e1523.test.ts | https://github.com/NakulSingh156/ufo/pull/5 |
| src/url.ts | In `isAbsolute`, the condition changed from checking if the pathname starts with a slash to checking if the pathname has any length, causing relative paths (like `foo/bar`) to be incorrectly classified as absolute URLs. | test/saboteur/cedf837bf1.test.ts | https://github.com/NakulSingh156/ufo/pull/6 |
| src/url.ts | The `encodedAuth` getter dropped the `encodeURIComponent` step on username and password, so decoded credentials containing special characters (like `@` or `:`) are emitted raw into `href`, corrupting the URL's authority section. | test/saboteur/2e184659ee.test.ts | https://github.com/NakulSingh156/ufo/pull/7 |
| src/utils.ts | In `withFragment`, the early-return guard was narrowed from `!hash \|\| hash === "#"` to `hash === "#"`, so falsy inputs other than `"#"` (such as `undefined`/`null` from untyped callers) are no longer returned unchanged and instead flow into the encoding step. | test/saboteur/1300cb6a36.test.ts | https://github.com/NakulSingh156/ufo/pull/8 |
| src/utils.ts | In `resolveURL`, when the merged query stringifies to an empty string the search is left as the original `url.search` instead of being cleared to `""`, so a URL resolve that should drop the query keeps the stale base query. | test/saboteur/1f72494023.test.ts | https://github.com/NakulSingh156/ufo/pull/9 |
| src/utils.ts | In `normalizeURL`, the hash fragment is decoded with `decodePath` instead of `decode`, so percent-encoded slashes (`%2F`) in fragments become literal `/` and can be misinterpreted as path separators when the URL is re-parsed. | test/saboteur/cecb0cc057.test.ts | https://github.com/NakulSingh156/ufo/pull/10 |

Test-suite strength: 71.1%
Killed: 32, Survived: 13, Parked: 5

Total spend: $0.1615

Duration: 26894.0s
