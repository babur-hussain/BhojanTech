import React from 'react';

interface PageHeaderProps {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  badge?: React.ReactNode;
}

/** Shared Apple-style top page header with crisp typography and right-aligned pill actions. */
export default function PageHeader({ title, subtitle, actions, badge }: PageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-2xl md:text-[28px] font-bold tracking-tight text-[#1D1D1F] leading-tight">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && (
          <div className="text-gray-500 text-[13px] mt-1 font-semibold flex items-center gap-1.5">
            {subtitle}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex items-center gap-2.5 flex-wrap shrink-0">{actions}</div>
      )}
    </div>
  );
}
