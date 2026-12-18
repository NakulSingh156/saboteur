# 2 silent ways your code could break were found tonight

### Proved Blind Spots

| File | Bug Sentence | Test Path | PR Link |
|---|---|---|---|
| src/punycode.ts | The high-surrogate detection in toASCII's code-point decode loop now excludes the boundary value 56319 (0xDBFF), so a leading surrogate of 0xDBFF is treated as a lone surrogate instead of being paired with a following low surrogate, corrupting the encoding of astral characters in that range. | test/saboteur/a7f7893d91.test.ts | https://github.com/NakulSingh156/ufo/pull/1 |
| src/url.ts | In the $URL.search getter, the emptiness guard was tightened to q.length > 1, so a one-character serialized query is dropped entirely from search, fullpath, and href instead of being prefixed with ?. | test/saboteur/cfbd68be07.test.ts | https://github.com/NakulSingh156/ufo/pull/2 |

Test-suite strength: 57.1%
Killed: 4, Survived: 3, Parked: 1

Total spend: $0.0511

Duration: 7794.7s
