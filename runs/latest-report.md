# 9 silent ways your code could break were found tonight

### Proved Blind Spots

| File | Bug Sentence | Test Path | PR Link |
|---|---|---|---|
| src/parse.ts | The `parseURL` function now always sets the `[protocolRelative]` symbol property to `false` for URLs that have a protocol, even if it was originally protocol-relative, potentially causing issues when re-serializing or processing protocol-relative URLs. | test/saboteur/fc53de1b43.test.ts | https://github.com/NakulSingh156/ufo/pull/19 |
| src/query.ts | The `parseQuery` function now incorrectly parses empty query parameters (such as `&&` or leading/trailing `&`) as empty keys in the resulting object. | test/saboteur/8e5b69eb7e.test.ts | https://github.com/NakulSingh156/ufo/pull/20 |
| src/encoding.ts | The `decode` function now replaces `+` characters with spaces across all decoded strings, inadvertently converting literal plus signs in paths, hashes, or encoded query parts into spaces. | test/saboteur/02136a6215.test.ts | https://github.com/NakulSingh156/ufo/pull/21 |
| src/url.ts | The `port` getter now incorrectly returns "0" instead of an empty string when the port is missing, potentially causing issues with URL construction or validation that expects a falsy port value. | test/saboteur/c03dad7405.test.ts | https://github.com/NakulSingh156/ufo/pull/22 |
| src/utils.ts | The `isRelative` function checks whether the input string includes `./` or `../` anywhere rather than checking if it starts with them, incorrectly classifying paths like `foo/bar/./baz` as relative. | test/saboteur/ae13c05c88.test.ts | https://github.com/NakulSingh156/ufo/pull/23 |
| src/parse.ts | The `parseAuth` function splits the input string using a regex with a capturing group `/:(.*)/`, which causes `split` to include the captured password separator/rest in the resulting array as an extra element, leaving `password` undefined or incorrectly parsed when multiple colons are present. | test/saboteur/374ba0ddef.test.ts | https://github.com/NakulSingh156/ufo/pull/24 |
| src/url.ts | The `href` getter incorrectly checks whether `this.hasProtocol && this.isAbsolute` instead of `this.hasProtocol \|\| this.isAbsolute`, causing absolute URLs without a protocol (or protocol-relative/root-relative without protocol) to incorrectly omit their origin/host. | test/saboteur/7cd3ac18cd.test.ts | https://github.com/NakulSingh156/ufo/pull/25 |
| src/parse.ts | The `parseHost` function now uses `[^/:]+` instead of `[^/:]*` for the hostname match, causing it to fail and return an empty hostname when parsing a host string that has no characters before a colon or port (or when the input is empty). | test/saboteur/a397e456e7.test.ts | https://github.com/NakulSingh156/ufo/pull/26 |
| src/parse.ts | The `parseHost` function now requires at least one character in the hostname before a colon or port by changing `[^/:]*` to `[^/:]+`, causing host parsing to fail and return an empty hostname when parsing a host string that has no characters before a colon or port (such as `:8080`). | test/saboteur/dc6312b412.test.ts | https://github.com/NakulSingh156/ufo/pull/27 |

Test-suite strength: 31.6%
Killed: 6, Survived: 13, Parked: 4

### Top Survival Rates

| File | Survival Rate | Planted | Survived |
|---|---|---|---|
| src/punycode.ts | 66.7% | 15 | 10 |
| src/url.ts | 64.3% | 14 | 9 |
| src/parse.ts | 48.6% | 37 | 18 |
| src/query.ts | 31.6% | 19 | 6 |
| src/utils.ts | 24.0% | 25 | 6 |

Total spend: $1.3054

Duration: 27696.9s
