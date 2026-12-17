import { describe, it, expect, vi } from 'vitest';
import { Sonar } from '../src/sonar.js';

describe('Sonar', () => {
  it('should include Bearer token and map files', async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        issues: [
          { component: 'my-project:src/a.ts', line: 10, rule: 'r1', message: 'm1', severity: 'MAJOR' },
        ],
      }),
    });

    const sonar = new Sonar({ url: 'https://sonar.io', token: 'my-token', fetchFn: fakeFetch as any });
    const issues = await sonar.issuesByFile('my-project');

    expect(fakeFetch).toHaveBeenCalledWith(
      expect.stringContaining('api/issues/search'),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer my-token',
        }),
      })
    );
    expect(issues['src/a.ts']).toHaveLength(1);
    expect(issues['src/a.ts'][0].component).toBe('my-project:src/a.ts');
  });

  it('should map hotspots correctly', async () => {
    const fakeFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        hotspots: [
          {
            component: 'my-project:src/a.ts',
            line: 10,
            ruleKey: 'rule1',
            message: 'msg',
            vulnerabilityProbability: 'high',
          },
        ],
      }),
    });

    const sonar = new Sonar({ url: 'https://sonar.io', fetchFn: fakeFetch as any });
    const hotspots = await sonar.hotspotsByFile('my-project');

    expect(hotspots['src/a.ts']).toHaveLength(1);
    expect(hotspots['src/a.ts'][0].component).toBe('my-project:src/a.ts');
    expect(hotspots['src/a.ts'][0].ruleKey).toBe('rule1');
  });
  it('should return empty on HTTP 500', async () => {
    const fakeFetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    const sonar = new Sonar({ url: 'https://sonar.io', fetchFn: fakeFetch as any });
    
    const issues = await sonar.issuesByFile('p');
    expect(issues).toEqual({});
    
    const gate = await sonar.qualityGate('p');
    expect(gate.status).toBe('NONE');
  });

  it('should return empty on fetch throw', async () => {
    const fakeFetch = vi.fn().mockRejectedValue(new Error('network error'));
    const sonar = new Sonar({ url: 'https://sonar.io', fetchFn: fakeFetch as any });
    
    const issues = await sonar.issuesByFile('p');
    expect(issues).toEqual({});
    
    const gate = await sonar.qualityGate('p');
    expect(gate.status).toBe('NONE');
  });
});
