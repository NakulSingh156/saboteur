import { describe, it, expect, vi } from 'vitest';
import { publish } from '../../src/agents/publisher.js';

describe('publisher', () => {
  it('skips when publish is off', async () => {
    const deps = {
      exec: vi.fn(),
      git: { getRemoteUrl: vi.fn() },
      cfg: { publish: false }
    };
    const result = await publish(deps as any, '', {} as any, '', {} as any, '');
    expect(result.skipped).toBe("PUBLISH not set");
  });
});
