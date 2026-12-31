/**
 * Error Boundary Component
 *
 * Catches React errors and prevents the entire app from crashing.
 * Displays a user-friendly error message with the option to reload.
 */

import { Component, ErrorInfo, ReactNode } from 'react';
import { errorTracker } from '../services/errorTracking';
import { sanitizePath } from '../services/errorReporting';
import { isChunkLoadError } from '../utils/chunkLoadError';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  isChunkError: boolean;
  copied: boolean;
  /** Where and when the crash happened — see `componentDidCatch`. */
  occurredAtUrl: string | null;
  occurredAt: string | null;
}

/** Enough of the component stack to name the failing component and its parents. */
export const MAX_COMPONENT_STACK_LENGTH = 2000;

function sanitizeDiagnosticUrl(href: string): string {
  const url = new URL(href, window.location.origin);
  return `${url.origin}${sanitizePath(url.pathname)}`;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      isChunkError: false,
      copied: false,
      occurredAtUrl: null,
      occurredAt: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error, isChunkError: isChunkLoadError(error) };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    // Log the error to console (or send to error tracking service)
    console.error('ErrorBoundary caught an error:', error, errorInfo);

    // Stamp the location and time here, not where the report is rendered. The
    // fallback UI stays mounted while the member keeps navigating, so reading
    // `window.location` at copy time names whatever page they wandered to
    // afterwards and sends whoever debugs it to the wrong screen.
    this.setState({
      error,
      errorInfo,
      occurredAtUrl: sanitizeDiagnosticUrl(window.location.href),
      occurredAt: new Date().toISOString(),
    });

    // A chunk-load failure is reported under its own type: it means members
    // are running a build whose assets no longer exist (a deployment landed
    // mid-session), which an administrator resolves very differently from an
    // ordinary render crash.
    errorTracker.logError(error, {
      errorType: isChunkLoadError(error) ? 'CHUNK_LOAD_ERROR' : 'REACT_ERROR_BOUNDARY',
      // The nearest frames come first and are the ones that locate the crash;
      // a deep tree's full stack alone overruns the report's 4 KB context.
      additionalContext: { componentStack: (errorInfo.componentStack ?? '').slice(0, MAX_COMPONENT_STACK_LENGTH) },
    });
  }

  override componentDidMount(): void {
    window.addEventListener('popstate', this.handlePopState);
  }

  override componentWillUnmount(): void {
    window.removeEventListener('popstate', this.handlePopState);
  }

  // The fallback replaces the router's tree, so the browser's Back changed the
  // address and left the error on screen over a page that works.
  handlePopState = (): void => {
    if (this.state.hasError) this.handleRetry();
  };

  handleReload = (): void => {
    window.location.reload();
  };

  handleGoHome = (): void => {
    window.location.href = '/dashboard';
  };

  handleRetry = (): void => {
    // Try to recover by resetting the error state (#65)
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
      isChunkError: false,
      occurredAtUrl: null,
      occurredAt: null,
    });
  };

  handleCopyError = async (): Promise<void> => {
    const errorText = [
      `Error: ${this.state.error?.toString()}`,
      `\nComponent Stack: ${this.state.errorInfo?.componentStack}`,
      `\nURL: ${this.state.occurredAtUrl ?? sanitizeDiagnosticUrl(window.location.href)}`,
      `\nTime: ${this.state.occurredAt ?? new Date().toISOString()}`,
    ].join('');

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(errorText);
      } else {
        // Fallback for non-HTTPS contexts
        const textarea = document.createElement('textarea');
        textarea.value = errorText;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      this.setState({ copied: true });
      setTimeout(() => this.setState({ copied: false }), 2000);
    } catch {
      // clipboard not available
    }
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      // This fallback owns `#main-content`, unlike the app's other pre-layout
      // states. An error boundary *replaces* the tree it caught — `AppLayout`
      // and its landmark are unmounted, not hidden — so there is exactly one
      // main here, and the skip link would otherwise point at nothing on a
      // screen whose entire purpose is the reload and navigation controls
      // below. (A Suspense fallback cannot do this: React keeps the children
      // it stands in for in the DOM at `display: none`, so the id would
      // resolve to a hidden element. See docs/KNOWN_LIMITATIONS.md.)
      //
      // `tabIndex={-1}` for the same reason AppLayout's main carries it:
      // following the hash only scrolls, so a target that cannot receive focus
      // leaves focus on the link. That matters more here than anywhere else —
      // AppLayout is unmounted, so its skip link and the click handler that
      // moves focus are gone, and `index.html`'s static anchor is all that is
      // left to reach the reload and navigation controls below.
      return (
        <main
          id="main-content"
          tabIndex={-1}
          className="from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br p-4"
        >
          <div className="card w-full max-w-2xl p-8">
            <div className="text-center">
              {/* Error Icon */}
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-100 dark:bg-red-500/20">
                <svg
                  className="h-8 w-8 text-red-600 dark:text-red-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              </div>

              {/* Error Message */}
              <h1 className="text-theme-text-primary mb-2 text-2xl font-bold">
                {this.state.isChunkError ? 'New Version Available' : 'Oops! Something went wrong'}
              </h1>
              <p className="text-theme-text-secondary mb-6">
                {this.state.isChunkError
                  ? 'The application has been updated. Please reload the page to get the latest version.'
                  : "We're sorry, but something unexpected happened. Please try reloading the page or return to the dashboard."}
              </p>

              {/* Error Details (Development Only) */}
              {import.meta.env.DEV && this.state.error && (
                <details className="mb-6 text-left">
                  <summary className="mb-2 cursor-pointer text-sm text-red-700 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300">
                    Show error details (Development)
                  </summary>
                  <div className="bg-theme-input-bg max-h-64 overflow-auto rounded-lg p-4">
                    <pre className="text-xs whitespace-pre-wrap text-red-700 dark:text-red-300">
                      <strong>Error:</strong> {this.state.error.toString()}
                      {'\n\n'}
                      <strong>Component Stack:</strong>
                      {this.state.errorInfo?.componentStack}
                    </pre>
                  </div>
                </details>
              )}

              {/* Action Buttons (#65 — improved recovery) */}
              <div className="flex flex-col justify-center gap-3 sm:flex-row">
                {!this.state.isChunkError && (
                  <button
                    onClick={this.handleRetry}
                    className="btn-primary inline-flex items-center justify-center rounded-md px-6 py-3 text-base font-medium"
                  >
                    <svg
                      aria-hidden="true"
                      className="mr-2 h-5 w-5"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                      />
                    </svg>
                    Try Again
                  </button>
                )}
                <button
                  onClick={this.handleReload}
                  className={
                    this.state.isChunkError
                      ? 'btn-primary inline-flex items-center justify-center rounded-md px-6 py-3 text-base font-medium'
                      : 'btn-secondary inline-flex items-center justify-center px-6 py-3 text-base font-medium focus:ring-offset-2 focus:ring-offset-(--ring-offset-bg)'
                  }
                >
                  Reload Page
                </button>
                <button
                  onClick={this.handleGoHome}
                  className="btn-secondary inline-flex items-center justify-center px-6 py-3 text-base font-medium focus:ring-offset-2 focus:ring-offset-(--ring-offset-bg)"
                >
                  Go to Dashboard
                </button>
              </div>

              {/* Copy error & report (#65) */}
              <div className="mt-4 flex flex-col items-center gap-2">
                <button
                  onClick={() => void this.handleCopyError()}
                  className="text-theme-text-muted hover:text-theme-text-primary text-sm transition-colors"
                >
                  {this.state.copied ? 'Copied to clipboard!' : 'Copy error details to clipboard'}
                </button>
              </div>
            </div>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
