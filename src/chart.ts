import { RunEvent } from './runlog.js';

export interface NightSeries {
  label: string;
  points: { hours: number; planted: number; killed: number; proved: number }[];
  totals: { planted: number; killed: number; survived: number; proved: number; prs: number };
}

export function buildSeries(label: string, events: RunEvent[]): NightSeries {
  if (events.length === 0) {
    return {
      label,
      points: [{ hours: 0, planted: 0, killed: 0, proved: 0 }],
      totals: { planted: 0, killed: 0, survived: 0, proved: 0, prs: 0 },
    };
  }

  const firstTs = new Date(events[0].ts).getTime();
  let planted = 0;
  let killed = 0;
  let survived = 0;
  let proved = 0;
  let prs = 0;

  const points: { hours: number; planted: number; killed: number; proved: number }[] = [
    { hours: 0, planted: 0, killed: 0, proved: 0 },
  ];

  for (const event of events) {
    const hours = (new Date(event.ts).getTime() - firstTs) / 3600000;
    
    switch (event.type) {
      case 'mutant_planted':
        planted++;
        break;
      case 'mutant_killed':
        killed++;
        break;
      case 'mutant_survived':
        survived++;
        break;
      case 'test_proved':
        proved++;
        break;
      case 'pr_opened':
        prs++;
        break;
    }

    if (event.type === 'mutant_planted' || event.type === 'mutant_killed' || event.type === 'test_proved') {
      points.push({ hours, planted, killed, proved });
    }
  }

  return {
    label,
    points,
    totals: { planted, killed, survived, proved, prs },
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function renderSvg(nights: NightSeries[]): string {
  const width = 900;
  const height = 420;

  // Find max hours and max proved across all nights
  let maxHours = 0;
  let maxProved = 1;
  for (const night of nights) {
    for (const point of night.points) {
      if (point.hours > maxHours) maxHours = point.hours;
      if (point.proved > maxProved) maxProved = point.proved;
    }
  }
  maxHours = Math.ceil(Math.max(1, maxHours));
  maxProved = Math.ceil(Math.max(1, maxProved));

  // Sort nights by label to determine color (oldest to newest)
  const sortedNights = [...nights].sort((a, b) => a.label.localeCompare(b.label));
  const nightColors = new Map<string, string>();
  for (let i = 0; i < sortedNights.length; i++) {
    nightColors.set(sortedNights[i].label, i === sortedNights.length - 1 ? '#2563eb' : '#9ca3af');
  }

  // Build SVG parts
  const parts: string[] = [];

  // SVG header
  parts.push(`<svg width="${width}" height="${height}" viewBox="0 0 900 420" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, sans-serif">`);

  // White background rect
  parts.push(`  <rect width="${width}" height="${height}" fill="white"/>`);

  // Title
  parts.push(`  <text x="${width / 2}" y="20" text-anchor="middle" font-size="18" fill="#111827">Saboteur learning curve</text>`);

  // Left panel: cumulative proved blind spots
  // Plot area: x 60..520, y 50..340
  const leftX = 60;
  const leftY = 50;
  const chartWidth = 460; // 520 - 60
  const chartHeight = 290; // 340 - 50

  // Grid lines and axes
  const xTicks = maxHours > 0 ? maxHours : 1;
  const yTicks = maxProved;

  // Vertical grid lines
  for (let i = 0; i <= xTicks; i++) {
    const x = leftX + (i / xTicks) * chartWidth;
    parts.push(`  <line x1="${x}" y1="${leftY}" x2="${x}" y2="${leftY + chartHeight}" stroke="#e5e7eb" stroke-width="1"/>`);
    // x-axis labels
    const labelX = x;
    const labelY = leftY + chartHeight + 18; // 340 + 18 = 358
    parts.push(`  <text x="${labelX}" y="${labelY}" text-anchor="middle" font-size="12" fill="#6b7280">${i}</text>`);
  }

  // Horizontal grid lines
  for (let i = 0; i <= yTicks; i++) {
    const y = leftY + chartHeight - (i / yTicks) * chartHeight;
    parts.push(`  <line x1="${leftX}" y1="${y}" x2="${leftX + chartWidth}" y2="${y}" stroke="#e5e7eb" stroke-width="1"/>`);
    // y-axis labels
    const labelX = leftX - 8;
    const labelY = y + 4;
    parts.push(`  <text x="${labelX}" y="${labelY}" text-anchor="end" font-size="12" fill="#6b7280">${i}</text>`);
  }

  // Axes lines
  parts.push(`  <line x1="${leftX}" y1="${leftY}" x2="${leftX}" y2="${leftY + chartHeight}" stroke="#111827" stroke-width="1.5"/>`);
  parts.push(`  <line x1="${leftX}" y1="${leftY + chartHeight}" x2="${leftX + chartWidth}" y2="${leftY + chartHeight}" stroke="#111827" stroke-width="1.5"/>`);

  // Axis labels
  parts.push(`  <text x="${leftX + chartWidth / 2}" y="${leftY + chartHeight + 35}" text-anchor="middle" font-size="12" fill="#111827">Hours since start</text>`);
  parts.push(`  <text x="${leftX - 30}" y="${leftY + chartHeight / 2}" text-anchor="middle" font-size="12" fill="#111827" transform="rotate(-90,${leftX - 30},${leftY + chartHeight / 2})">Proved blind spots</text>`);

  // Plot lines for each night
  const legendItems: { label: string; color: string; proved: number }[] = [];

  for (const night of nights) {
    const color = nightColors.get(night.label) || '#9ca3af';
    legendItems.push({ label: escapeHtml(night.label), color, proved: night.totals.proved });

    // Build path data for step line
    let pathData = '';
    for (let i = 0; i < night.points.length; i++) {
      const point = night.points[i];
      const x = leftX + (point.hours / maxHours) * chartWidth;
      const y = leftY + chartHeight - (point.proved / maxProved) * chartHeight;

      if (i === 0) {
        pathData += `M ${x} ${y}`;
      } else {
        // Step line: horizontal then vertical
        const prevPoint = night.points[i - 1];
        const prevX = leftX + (prevPoint.hours / maxHours) * chartWidth;
        const prevY = leftY + chartHeight - (prevPoint.proved / maxProved) * chartHeight;
        pathData += ` H ${x} V ${y}`;
      }
    }

    parts.push(`  <path d="${pathData}" stroke="${color}" stroke-width="2" fill="none"/>`);
  }

  // Legend: ONE horizontal row under x-axis title (y about 395)
  // x-axis title is at leftY + chartHeight + 35 = 340 + 35 = 375
  // legend at y ~ 395
  const legendY = 395;
  let legendX = leftX; // start at left edge of plot area (60)
  for (const item of legendItems) {
    parts.push(`  <rect x="${legendX}" y="${legendY - 10}" width="12" height="12" fill="${item.color}"/>`);
    parts.push(`  <text x="${legendX + 18}" y="${legendY}" font-size="12" fill="#111827">${item.label} · ${item.proved} proven</text>`);
    // Estimate width: 7px per char at size 12
    const textWidth = (item.label.length + String(item.proved).length + 10) * 7 + 18; // label + " · " + proved + " proven" (10 chars) + square offset
    legendX += textWidth + 24; // gap between entries
  }

  // Right panel: kill rate per run
  const rightPanelX = 580;
  const trackWidth = 220;
  const barHeight = 18;
  const barGap = 8;
  const headingY = 60;

  parts.push(`  <text x="${rightPanelX}" y="${headingY}" font-size="12" fill="#111827" font-weight="600">Kill rate per run</text>`);

  let lastBarY = headingY;
  for (let i = 0; i < nights.length; i++) {
    const night = nights[i];
    const color = nightColors.get(night.label) || '#9ca3af';
    const killRate = night.totals.planted > 0
      ? (night.totals.killed / night.totals.planted) * 100
      : 0;
    const barWidth = (killRate / 100) * trackWidth;
    const labelY = headingY + 20 + i * (barHeight + barGap + 20); // label above bar
    const barY = labelY + 6; // bar below label (baseline 6px above bar top)

    // Run label on its own line ABOVE its bar (left-aligned at x 580)
    parts.push(`  <text x="${rightPanelX}" y="${labelY}" font-size="12" fill="#111827">${escapeHtml(night.label)}</text>`);

    // Bar background track (220 wide, height 18)
    parts.push(`  <rect x="${rightPanelX}" y="${barY}" width="${trackWidth}" height="${barHeight}" fill="#e5e7eb" rx="4"/>`);
    // Bar fill
    if (barWidth > 0) {
      parts.push(`  <rect x="${rightPanelX}" y="${barY}" width="${barWidth}" height="${barHeight}" fill="${color}" rx="4"/>`);
    }
    // Percentage text just right of the track at x 580+220+8 = 808
    const percentX = rightPanelX + trackWidth + 8;
    parts.push(`  <text x="${percentX}" y="${barY + barHeight / 2 + 5}" font-size="12" fill="#111827">${killRate.toFixed(1)}%</text>`);

    lastBarY = barY;
  }

  // Caption under the last bar
  const captionY = lastBarY + barHeight + 20;
  parts.push(`  <text x="${rightPanelX}" y="${captionY}" font-size="12" fill="#6b7280">kill rate = existing tests caught the bug</text>`);

  parts.push('</svg>');

  return parts.join('\n');
}