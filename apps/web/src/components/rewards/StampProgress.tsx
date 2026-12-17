import React from 'react';
import type { StampPreviewItem } from './useRewardBilling';

export function StampProgress({ stampsPreview }: { stampsPreview: StampPreviewItem[] }) {
  if (!stampsPreview || stampsPreview.length === 0) return null;

  return (
    <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl px-3 py-2 space-y-1">
      {stampsPreview.map((sp) => (
        <div key={sp.programId} className="flex items-center justify-between text-xs text-indigo-900">
          <span>
            {sp.artwork?.emoji || '☕'}{' '}
            {sp.stampsToAdd > 0
              ? `This bill adds +${sp.stampsToAdd} stamp${sp.stampsToAdd > 1 ? 's' : ''} to ${sp.name}`
              : sp.name}
          </span>
          <span className="font-bold">
            {sp.currentStamps}/{sp.stampsRequired}
            {sp.willComplete ? ' (Completes!)' : ''}
          </span>
        </div>
      ))}
    </div>
  );
}
