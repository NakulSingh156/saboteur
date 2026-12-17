import { describe, it, expect } from 'vitest';
import { checkMutantDiff, checkHunterTest } from '../src/guards.js';

describe('guards', () => {
  it('should validate diff', () => {
    const diff = '--- src/a.ts\n+++ src/a.ts\n@@ -1,1 +1,1 @@\n-a\n+b';
    const check = checkMutantDiff(diff, 'src/');
    expect(check.ok).toBe(true);
  });

  describe('checkHunterTest', () => {
    const srcDir = 'src/';
    
    it('should pass a valid test with URL string literal', () => {
      const code = `import { describe, it, expect } from 'vitest';
import { parseURL } from '${srcDir}url.js';

describe('parseURL', () => {
  it('parses https URL', () => {
    expect(parseURL('https://example.com/a')).toEqual({ protocol: 'https', host: 'example.com', path: '/a' });
  });
});
`;
      const result = checkHunterTest(code, srcDir);
      expect(result.ok).toBe(true);
    });

    it('should reject test containing fetch call', () => {
      const code = `import { describe, it, expect } from 'vitest';

describe('network', () => {
  it('calls fetch', async () => {
    await fetch('https://x');
    expect(true).toBe(true);
  });
});
`;
      const result = checkHunterTest(code, srcDir);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('Network call used');
    });

    it('should reject test importing node:https', () => {
      const code = `import { describe, it, expect } from 'vitest';
import https from 'node:https';

describe('https', () => {
  it('uses https', () => {
    expect(true).toBe(true);
  });
});
`;
      const result = checkHunterTest(code, srcDir);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('Network module imported');
    });

    it('should reject test importing axios', () => {
      const code = `import { describe, it, expect } from 'vitest';
import axios from 'axios';

describe('axios', () => {
  it('uses axios', () => {
    expect(true).toBe(true);
  });
});
`;
      const result = checkHunterTest(code, srcDir);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('Network module imported');
    });

    it('should reject test using XMLHttpRequest', () => {
      const code = `import { describe, it, expect } from 'vitest';

describe('xhr', () => {
  it('uses XMLHttpRequest', () => {
    const xhr = new XMLHttpRequest();
    expect(true).toBe(true);
  });
});
`;
      const result = checkHunterTest(code, srcDir);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('Network call used');
    });

    it('should reject test using WebSocket', () => {
      const code = `import { describe, it, expect } from 'vitest';

describe('ws', () => {
  it('uses WebSocket', () => {
    const ws = new WebSocket('wss://example.com');
    expect(true).toBe(true);
  });
});
`;
      const result = checkHunterTest(code, srcDir);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('Network call used');
    });

    it('should reject test requiring http module', () => {
      const code = `import { describe, it, expect } from 'vitest';
const http = require('http');

describe('http', () => {
  it('uses http', () => {
    expect(true).toBe(true);
  });
});
`;
      const result = checkHunterTest(code, srcDir);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('Network module imported');
    });

    it('should reject test requiring node-fetch', () => {
      const code = `import { describe, it, expect } from 'vitest';
const fetch = require('node-fetch');

describe('node-fetch', () => {
  it('uses node-fetch', () => {
    expect(true).toBe(true);
  });
});
`;
      const result = checkHunterTest(code, srcDir);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('Network module imported');
    });
  });
});