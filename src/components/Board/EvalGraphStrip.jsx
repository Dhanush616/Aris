import React, { useMemo } from 'react';

const EvalGraphStrip = React.memo(function EvalGraphStrip({
  points,
  activeNodeId,
  evalText,
  whiteWinPercent,
  scanProgress = null,
  onSelectNode,
}) {
  const { linePath, areaPath, activePt } = useMemo(() => {
    const w = 600;
    const h = 72;
    if (!points || points.length === 0) {
      return {
        linePath: `M 0 36 L ${w} 36`,
        areaPath: '',
        activePt: { x: 0, y: 36 },
      };
    }

    if (points.length === 1) {
      const pct = Math.max(4, Math.min(96, points[0].whiteWinPercent ?? 50));
      const y = h - (pct / 100) * h;
      return {
        linePath: `M 0 ${y.toFixed(1)} L ${w} ${y.toFixed(1)}`,
        areaPath: `M 0 ${y.toFixed(1)} L ${w} ${y.toFixed(1)} L ${w} 36 L 0 36 Z`,
        activePt: { x: w * 0.5, y },
      };
    }

    const stepX = w / (points.length - 1);
    const coords = points.map((pt, idx) => {
      const pct = Math.max(4, Math.min(96, pt.whiteWinPercent ?? 50));
      return {
        id: pt.id,
        x: idx * stepX,
        y: h - (pct / 100) * h,
      };
    });

    // Smooth quadratic/cubic curve through points
    let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const midX = ((prev.x + curr.x) / 2).toFixed(1);
      d += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }

    const last = coords[coords.length - 1];
    const area = `${d} L ${last.x.toFixed(1)} 36 L 0 36 Z`;
    const active = coords.find((c) => c.id === activeNodeId) || last;

    return { linePath: d, areaPath: area, activePt: active };
  }, [points, activeNodeId]);

  const scrub = (e) => {
    if (!points || points.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (points.length - 1));
    if (points[idx]) onSelectNode(points[idx].id);
  };

  return (
    <div
      className="aris-eval-strip"
      onClick={scrub}
      onMouseMove={(e) => {
        if (e.buttons === 1) scrub(e);
      }}
      title="Click or drag to jump to any move"
    >
      <span className="aris-eval-strip-left">Eval</span>
      <span className="aris-eval-strip-right">
        {scanProgress
          ? `Scanning ${scanProgress.done}/${scanProgress.total}`
          : `${evalText} · ${Math.round(whiteWinPercent)}% W`}
      </span>
      <svg viewBox="0 0 600 72" preserveAspectRatio="none" className="aris-eval-strip-svg">
        <line x1="0" y1="36" x2="600" y2="36" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
        {areaPath && <path d={areaPath} fill="rgba(245,245,247,0.12)" />}
        <path
          d={linePath}
          fill="none"
          stroke="#F5F5F7"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        {activePt && (
          <>
            <line
              x1={activePt.x}
              y1="4"
              x2={activePt.x}
              y2="68"
              stroke="#0A84FF"
              strokeWidth="1.5"
            />
            <circle
              cx={activePt.x}
              cy={activePt.y}
              r="3.5"
              fill="#0A84FF"
              stroke="#1C1C1E"
              strokeWidth="1.5"
            />
          </>
        )}
      </svg>
    </div>
  );
});

export default EvalGraphStrip;
