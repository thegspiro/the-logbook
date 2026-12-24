interface DashboardSectionUnavailableProps {
  title: string;
  message: string;
  onRetry: () => void;
}

/**
 * Stands where a department section would be when its request failed. An empty
 * space there reads as "this department has nothing to show", which is a claim
 * a failed request cannot support.
 */
export default function DashboardSectionUnavailable({ title, message, onRetry }: DashboardSectionUnavailableProps) {
  return (
    <div className="card border-red-500/30 p-5" role="alert">
      <div className="split-row gap-3 sm:items-center">
        <div className="split-row-main">
          <p className="text-theme-text-primary font-semibold">{title}</p>
          <p className="text-theme-text-muted mt-1 text-sm">{message}</p>
        </div>
        <button type="button" onClick={onRetry} className="split-row-aside btn-primary min-h-[44px] px-4">
          Try again
        </button>
      </div>
    </div>
  );
}
