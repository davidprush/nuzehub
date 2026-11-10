import { APP_NAME } from "@/lib/brand";

export function BrandLockup({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <svg viewBox="0 0 64 64" width={28} height={28} aria-hidden="true" className="nh-mark size-7 shrink-0">
        <rect className="nh-plate" width="64" height="64" rx="16" />
        <g className="nh-globe" fill="none" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="32" cy="32" r="18" />
          <ellipse cx="32" cy="32" rx="7.5" ry="18" />
          <path d="M14 32h36M17.2 22.5h29.6M17.2 41.5h29.6" />
        </g>
      </svg>
      <span className="text-base font-semibold leading-none tracking-tight">{APP_NAME}</span>
    </span>
  );
}
