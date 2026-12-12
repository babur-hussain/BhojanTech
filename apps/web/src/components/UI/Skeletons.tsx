import React from 'react';

/** Anatomy-matched Apple KPI + chart skeleton loader for dashboard transitions. */
export function DashboardSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="flex justify-between items-center">
        <div className="space-y-2">
          <div className="h-7 w-48 bg-black/[0.08] rounded-xl" />
          <div className="h-4 w-32 bg-black/[0.05] rounded-lg" />
        </div>
        <div className="flex gap-2">
          <div className="h-9 w-24 bg-black/[0.07] rounded-full" />
          <div className="h-9 w-24 bg-black/[0.07] rounded-full" />
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="apple-card p-5 h-28 flex flex-col items-center justify-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-black/[0.06]" />
            <div className="h-3.5 w-20 bg-black/[0.06] rounded" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="apple-card p-5 space-y-3">
            <div className="flex justify-between">
              <div className="h-3 w-24 bg-black/[0.06] rounded" />
              <div className="w-9 h-9 rounded-xl bg-black/[0.06]" />
            </div>
            <div className="h-8 w-28 bg-black/[0.08] rounded-lg" />
            <div className="h-3.5 w-32 bg-black/[0.05] rounded" />
          </div>
        ))}
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 apple-card p-5 h-64 bg-white" />
        <div className="apple-card p-5 h-64 bg-white" />
      </div>
    </div>
  );
}

/** Table row skeleton rows used while filtering or paginating orders and lists. */
export function TableRowSkeleton({ rows = 6, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y divide-black/[0.05] animate-pulse p-2">
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div key={rIdx} className="flex items-center gap-4 px-4 py-4">
          {Array.from({ length: cols }).map((_, cIdx) => (
            <div
              key={cIdx}
              className={`h-4 rounded-lg bg-black/[0.06] ${
                cIdx === 0 ? 'w-32' : cIdx === cols - 1 ? 'w-20 ml-auto' : 'flex-1 max-w-[140px]'
              }`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Grid card skeleton used for Menu and POS catalog views. */
export function CardGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 animate-pulse">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="apple-card p-3 space-y-3">
          <div className="w-full aspect-[16/10] bg-black/[0.06] rounded-xl" />
          <div className="h-4 w-3/4 bg-black/[0.07] rounded" />
          <div className="h-3.5 w-1/3 bg-black/[0.05] rounded" />
        </div>
      ))}
    </div>
  );
}
