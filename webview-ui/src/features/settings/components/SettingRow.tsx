import type { ReactNode } from "react";

interface Props {
  label: string;
  description?: string;
  children: ReactNode;
  htmlFor?: string;
  badge?: ReactNode;
}

export function SettingRow({ label, description, children, htmlFor, badge }: Props) {
  return (
    <div className="flex items-start justify-between gap-6 py-4 border-b border-caBorder/50 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <label
            htmlFor={htmlFor}
            className="text-sm font-medium text-white cursor-pointer"
          >
            {label}
          </label>
          {badge}
        </div>
        {description && (
          <p className="mt-0.5 text-xs text-slate-400 leading-relaxed">{description}</p>
        )}
      </div>
      <div className="shrink-0 flex items-center">{children}</div>
    </div>
  );
}
