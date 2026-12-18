import { describe, it, expect } from 'vitest';
import { buildSeries, renderSvg, NightSeries } from '../src/chart.js';
import { RunEvent } from '../src/runlog.js';

function makeEvent(type: RunEvent['type'], tsOffsetHours: number, cycle: number, data: Record<string, unknown> = {}): RunEvent {
  const base = new Date('2024-01-15T21:00:00.000Z').getTime();
  return {
    ts: new Date(base + tsOffsetHours * 3600000).toISOString(),
    runId: 'test-run',
    cycle,
    type,
    data,
  };
}

describe('buildSeries', () => {
  it('returns empty series with zero point for no events', () => {
    const result = buildSeries('Night 1', []);
    expect(result.label).toBe('Night 1');
    expect(result.points).toEqual([{ hours: 0, planted: 0, killed: 0, proved: 0 }]);
    expect(result.totals).toEqual({ planted: 0, killed: 0, survived: 0, proved: 0, prs: 0 });
  });

  it('counts hours correctly from first event', () => {
    const events = [
      makeEvent('mutant_planted', 0, 1),
      makeEvent('mutant_killed', 1, 1),
      makeEvent('test_proved', 2, 1),
    ];
    const result = buildSeries('Night 1', events);
    expect(result.points[0]).toEqual({ hours: 0, planted: 0, killed: 0, proved: 0 });
    expect(result.points[1].hours).toBeCloseTo(0, 5);
    expect(result.points[2].hours).toBeCloseTo(1, 5);
    expect(result.points[3].hours).toBeCloseTo(2, 5);
  });

  it('increments cumulative counts on relevant events', () => {
    const events = [
      makeEvent('mutant_planted', 0, 1),
      makeEvent('mutant_planted', 0.5, 2),
      makeEvent('mutant_killed', 1, 2),
      makeEvent('mutant_survived', 1.5, 3),
      makeEvent('test_proved', 2, 3),
      makeEvent('pr_opened', 2.5, 3),
    ];
    const result = buildSeries('Night 1', events);
    expect(result.totals.planted).toBe(2);
    expect(result.totals.killed).toBe(1);
    expect(result.totals.survived).toBe(1);
    expect(result.totals.proved).toBe(1);
    expect(result.totals.prs).toBe(1);
    
    // Points at each planted/killed/proved event
    expect(result.points.length).toBe(5); // initial + 4 events
    expect(result.points[1]).toEqual({ hours: 0, planted: 1, killed: 0, proved: 0 });
    expect(result.points[2]).toEqual({ hours: 0.5, planted: 2, killed: 0, proved: 0 });
    expect(result.points[3]).toEqual({ hours: 1, planted: 2, killed: 1, proved: 0 });
    expect(result.points[4]).toEqual({ hours: 2, planted: 2, killed: 1, proved: 1 });
  });

  it('ignores non-relevant event types for points', () => {
    const events = [
      makeEvent('mutant_planted', 0, 1),
      makeEvent('run_started', 0.1, 1),
      makeEvent('cycle_started', 0.2, 1),
      makeEvent('mutant_killed', 1, 1),
    ];
    const result = buildSeries('Night 1', events);
    // Only initial + mutant_planted + mutant_killed = 3 points
    expect(result.points.length).toBe(3);
  });
});

describe('renderSvg', () => {
  const baseNight: NightSeries = {
    label: 'Night 1 (2024-01-15)',
    points: [
      { hours: 0, planted: 0, killed: 0, proved: 0 },
      { hours: 1, planted: 1, killed: 0, proved: 0 },
      { hours: 2, planted: 2, killed: 1, proved: 0 },
      { hours: 3, planted: 2, killed: 1, proved: 1 },
    ],
    totals: { planted: 2, killed: 1, survived: 1, proved: 1, prs: 0 },
  };

  it('contains a white background rect', () => {
    const svg = renderSvg([baseNight]);
    expect(svg).toContain('<rect width="900" height="420" fill="white"/>');
  });

  it('contains title text', () => {
    const svg = renderSvg([baseNight]);
    expect(svg).toContain('Saboteur learning curve');
  });

  it('contains one path per night', () => {
    const svg = renderSvg([baseNight]);
    const pathCount = (svg.match(/<path/g) || []).length;
    expect(pathCount).toBe(1);
  });

  it('contains paths for multiple nights', () => {
    const night2: NightSeries = {
      ...baseNight,
      label: 'Night 2 (2024-01-16)',
      points: [
        { hours: 0, planted: 0, killed: 0, proved: 0 },
        { hours: 1, planted: 1, killed: 1, proved: 0 },
      ],
      totals: { planted: 1, killed: 1, survived: 0, proved: 0, prs: 0 },
    };
    const svg = renderSvg([baseNight, night2]);
    const pathCount = (svg.match(/<path/g) || []).length;
    expect(pathCount).toBe(2);
  });

  it('contains legend labels', () => {
    const svg = renderSvg([baseNight]);
    expect(svg).toContain('Night 1 (2024-01-15)');
  });

  it('contains kill rate percentage', () => {
    const svg = renderSvg([baseNight]);
    expect(svg).toContain('50.0%'); // 1 killed / 2 planted = 50%
  });

  it('contains kill rate caption', () => {
    const svg = renderSvg([baseNight]);
    expect(svg).toContain('kill rate = existing tests caught the bug');
  });

  it('escapes < in label', () => {
    const night: NightSeries = {
      ...baseNight,
      label: 'Night <1>',
    };
    const svg = renderSvg([night]);
    expect(svg).toContain('Night &lt;1&gt;');
    expect(svg).not.toContain('Night <1>');
  });

  it('handles zero planted without NaN', () => {
    const night: NightSeries = {
      label: 'Night 1',
      points: [{ hours: 0, planted: 0, killed: 0, proved: 0 }],
      totals: { planted: 0, killed: 0, survived: 0, proved: 0, prs: 0 },
    };
    const svg = renderSvg([night]);
    expect(svg).toContain('0.0%');
    expect(svg).not.toContain('NaN');
  });

  it('uses different colors for older vs newest night', () => {
    const night1: NightSeries = {
      ...baseNight,
      label: 'Night 1 (2024-01-15)',
    };
    const night2: NightSeries = {
      ...baseNight,
      label: 'Night 2 (2024-01-16)',
    };
    const svg = renderSvg([night1, night2]);
    // Older night should have #9ca3af, newest should have #2563eb
    expect(svg).toContain('#9ca3af');
    expect(svg).toContain('#2563eb');
  });

  it('has correct dimensions', () => {
    const svg = renderSvg([baseNight]);
    expect(svg).toContain('width="900"');
    expect(svg).toContain('height="420"');
  });
});