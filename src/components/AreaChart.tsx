import React, { useMemo, useState } from 'react';

export interface ChartSeries {
  label: string;
  data: number[];
  color?: string;
}

interface AreaChartProps {
  series: ChartSeries[];
  height?: number;
  max?: number;
  unit?: string;
  showGrid?: boolean;
  compact?: boolean;
}

function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

export const AreaChart: React.FC<AreaChartProps> = ({
  series,
  height = 140,
  max,
  unit = '%',
  showGrid = true,
  compact = false,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const uid = React.useId().replace(/:/g, '');

  const width = 600;
  const padX = compact ? 2 : 6;
  const padY = compact ? 4 : 10;

  const computed = useMemo(() => {
    const maxLen = Math.max(2, ...series.map((s) => s.data.length));
    const allVals = series.flatMap((s) => s.data);
    const dynamicMax = max ?? Math.max(10, ...allVals, 1) * 1.15;

    const mapped = series.map((s, si) => {
      const color = s.color ?? (si === 0 ? 'var(--accent)' : '#10b981');
      const data = s.data.length >= 2 ? s.data : [0, ...(s.data.length === 1 ? s.data : [0])];
      const pts = data.map((v, i) => ({
        x: padX + (i / Math.max(1, data.length - 1)) * (width - padX * 2),
        y: height - padY - (Math.max(0, Math.min(dynamicMax, v)) / dynamicMax) * (height - padY * 2),
        v,
      }));
      const linePath = buildSmoothPath(pts);
      const areaPath =
        pts.length > 1
          ? `${linePath} L ${pts[pts.length - 1].x.toFixed(2)} ${(height - padY).toFixed(2)} L ${pts[0].x.toFixed(2)} ${(height - padY).toFixed(2)} Z`
          : '';
      return { label: s.label, color, pts, linePath, areaPath };
    });

    return { maxLen, dynamicMax, mapped };
  }, [series, height, max, padX, padY]);

  const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ptsLen = computed.mapped[0]?.pts.length ?? 0;
    if (ptsLen < 2) return;
    setHoverIdx(Math.round(relX * (ptsLen - 1)));
  };

  return (
    <div className="relative w-full" style={{ height }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full h-full overflow-visible"
        onMouseMove={handleMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          {computed.mapped.map((s, idx) => (
            <linearGradient key={idx} id={`grad-${uid}-${idx}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity="0.34" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0.02" />
            </linearGradient>
          ))}
        </defs>

        {showGrid &&
          [0.25, 0.5, 0.75].map((ratio) => {
            const y = padY + ratio * (height - padY * 2);
            return (
              <line
                key={ratio}
                x1={padX}
                x2={width - padX}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray="4 4"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}

        {computed.mapped.map((s, idx) => (
          <g key={idx}>
            {s.areaPath && <path d={s.areaPath} fill={`url(#grad-${uid}-${idx})`} />}
            <path
              d={s.linePath}
              fill="none"
              stroke={s.color}
              strokeWidth={compact ? 1.8 : 2.1}
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
            />
          </g>
        ))}

        {hoverIdx !== null && computed.mapped[0]?.pts[hoverIdx] && (
          <line
            x1={computed.mapped[0].pts[hoverIdx].x}
            x2={computed.mapped[0].pts[hoverIdx].x}
            y1={padY}
            y2={height - padY}
            stroke="var(--text-secondary)"
            strokeOpacity="0.45"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      {hoverIdx !== null && computed.mapped[0]?.pts[hoverIdx] && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-md px-2 py-1 text-[11px] shadow-lg"
          style={{
            left: `${Math.min(72, Math.max(2, (hoverIdx / Math.max(1, computed.mapped[0].pts.length - 1)) * 100 - 10))}%`,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        >
          {computed.mapped.map((s, i) => (
            <div key={i} className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
              <span style={{ color: 'var(--text-secondary)' }}>{s.label}:</span>
              <span className="font-mono font-semibold">
                {(s.pts[hoverIdx]?.v ?? 0).toFixed(1)}
                {unit}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
