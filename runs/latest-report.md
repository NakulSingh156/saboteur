# 1 silent ways your code could break were found tonight

### Proved Blind Spots

| File | Bug Sentence | Test Path | PR Link |
|---|---|---|---|
| src/encoding.ts | `encodeHost` now lowercases the hostname (`toASCII(name.toLowerCase())`) before punycode conversion, silently altering the casing of hosts passed to it. | test/saboteur/672aea168b.test.ts | https://github.com/NakulSingh156/ufo/pull/11 |

Test-suite strength: 50.0%
Killed: 3, Survived: 3, Parked: 2

Duration: 28595.6s
