import { CheckCircle2 } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { OperationsDashboard, OperationsItem } from '../../services/api';

const ageText = (days: number | null | undefined): string | undefined => {
  if (days == null) return undefined;
  if (days === 0) return 'today';
  return `${days} ${days === 1 ? 'day' : 'days'} old`;
};

interface ChiefOperationsDashboardProps {
  data: OperationsDashboard;
  /** Keys "Your work" lists above this, which are not said twice. */
  listed?: ReadonlySet<string>;
}

export default function ChiefOperationsDashboard({ data, listed }: ChiefOperationsDashboardProps) {
  const navigate = useNavigate();

  const rows = (items: OperationsItem[]) => (
    <ul className="mt-3 space-y-2">
      {items.map((item) => (
        <li key={item.key}>
          <button
            type="button"
            className="bg-theme-surface-secondary flex min-h-11 w-full items-center justify-between rounded-lg px-3 py-2 text-left"
            onClick={() => void navigate(item.href)}
          >
            <span>
              <span className="text-theme-text-primary block text-sm font-medium">{item.label}</span>
              <span className="text-theme-text-muted block text-xs">
                {item.count === 0
                  ? 'None'
                  : [item.most_urgent, ageText(item.oldest_age_days)].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="text-theme-text-primary text-lg font-bold tabular-nums">{item.count}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    // items-start, not the grid default of stretch: these panels hold lists of
    // different lengths, so a stretched one-item card grows to match a
    // five-item neighbour and renders as a mostly empty box.
    <div className="grid items-start gap-4 lg:grid-cols-2" aria-label="Chief operations summary">
      {data.sections.map((section) => {
        // Only what is waiting takes a row; the checks that found nothing fold
        // into one line, so a zero never competes with a real count.
        const open = section.items.filter((item) => item.count > 0);
        const waiting = open.filter((item) => !listed?.has(item.key));
        const clear = section.items.filter((item) => item.count === 0);
        // Everything it has to say is in "Your work".
        if (open.length > 0 && waiting.length === 0 && clear.length === 0) return null;
        return (
          <section key={section.key} className="card p-4" aria-labelledby={`operations-${section.key}`}>
            <h3 id={`operations-${section.key}`} className="text-theme-text-primary font-semibold">
              {section.title}
            </h3>
            {section.items.length === 0 ? (
              <p className="text-theme-text-muted mt-3 text-sm">
                {section.key === 'critical_exceptions' ? 'No critical exceptions' : 'Nothing to report'}
              </p>
            ) : (
              <>
                {waiting.length > 0 && rows(waiting)}
                {clear.length > 0 && (
                  // A native disclosure keeps every check one click away.
                  <details className="mt-3">
                    <summary className="text-theme-text-secondary flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                      <CheckCircle2 className="h-4 w-4 text-green-700 dark:text-green-400" aria-hidden="true" />
                      {open.length > 0
                        ? `${clear.length} other ${clear.length === 1 ? 'check' : 'checks'} clear`
                        : `All clear · ${clear.length} ${clear.length === 1 ? 'check' : 'checks'}`}
                    </summary>
                    {rows(clear)}
                  </details>
                )}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
