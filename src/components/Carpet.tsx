import type { ReactNode } from "react";
import { medallion } from "../lib/motifs.ts";

const { size, cells } = medallion();

/** Halının ortasındaki göl motifi. */
export function Medallion({ className }: { className?: string }) {
  return (
    <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" aria-hidden="true" className={className}>
      {cells.map(({ x, y, color }) => <rect key={`${x},${y}`} x={x} y={y} width="1.02" height="1.02" fill={color} />)}
    </svg>
  );
}

/** Sayfa başlığı: halı zemini ve altında bordür. */
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header>
      <div className="carpet-field flex min-h-16 items-center justify-between gap-4 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 text-ivory">
        <h1 className="text-xl font-bold tracking-tight">{title}</h1>
        {children}
      </div>
      <div className="carpet-border" />
    </header>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-6 px-6 py-14 text-center text-muted">
      <Medallion className="size-36" />
      <p>{children}</p>
    </div>
  );
}
