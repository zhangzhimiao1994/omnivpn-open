/**
 * 轻量零依赖实时上下行速率 SVG 波形图（高帧率、低内存，适配桌面与移动端）
 */
import React from 'react';
import { formatBytes } from '../bridge/client';

export interface TrafficPoint {
  up: number;
  down: number;
}

interface Props {
  points: TrafficPoint[];
}

export const TrafficChart: React.FC<Props> = ({ points }) => {
  const width = 560;
  const height = 140;
  const padded = points.length >= 2 ? points : [{ up: 0, down: 0 }, { up: 0, down: 0 }];
  const maxVal = Math.max(1024, ...padded.map((p) => Math.max(p.up, p.down)));

  const buildPath = (key: 'up' | 'down', closeArea = false) => {
    const stepX = width / Math.max(1, padded.length - 1);
    const coords = padded.map((p, i) => {
      const x = i * stepX;
      const y = height - 10 - (p[key] / maxVal) * (height - 24);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    if (closeArea) {
      return `M0,${height} L${coords.join(' L')} L${width},${height} Z`;
    }
    return `M${coords.join(' L')}`;
  };

  const latest = padded[padded.length - 1];

  return (
    <div className="w-full">
      <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
            下行：<strong className="text-slate-100">{formatBytes(latest.down)}/s</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
            上行：<strong className="text-slate-100">{formatBytes(latest.up)}/s</strong>
          </span>
        </div>
        <span>峰值刻度：{formatBytes(maxVal)}/s</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-36 overflow-visible">
        <defs>
          <linearGradient id="downGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="upGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#34d399" stopOpacity="0.3" />
            <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line
            key={ratio}
            x1={0}
            y1={height * ratio}
            x2={width}
            y2={height * ratio}
            stroke="rgba(148,163,184,0.12)"
            strokeDasharray="4 4"
          />
        ))}
        <path d={buildPath('down', true)} fill="url(#downGrad)" />
        <path d={buildPath('down')} fill="none" stroke="#22d3ee" strokeWidth="2.2" strokeLinecap="round" />
        <path d={buildPath('up', true)} fill="url(#upGrad)" />
        <path d={buildPath('up')} fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </div>
  );
};
