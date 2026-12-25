import React from 'react';
import { AlertTriangle, HardDrive, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryFallbackProps {
  error: Error;
  sectionName?: string;
  reset: () => void;
}

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  sectionName?: string;
  resetKey?: string | number;
  fallback?:
    | React.ReactNode
    | ((props: ErrorBoundaryFallbackProps) => React.ReactNode);
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
  onReset?: () => void;
  onReturnToSafeView?: () => void;
  returnLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    if (this.props.onError) {
      this.props.onError(error, errorInfo);
    } else {
      console.error(
        `[ErrorBoundary${this.props.sectionName ? `: ${this.props.sectionName}` : ''}]`,
        error,
        errorInfo
      );
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, error: null });
    }
  }

  handleReset = (): void => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const activeError = this.state.error ?? new Error('Unexpected application error.');
    const {
      fallback,
      sectionName,
      onReturnToSafeView,
      returnLabel = 'Return to My Drive',
    } = this.props;

    if (typeof fallback === 'function') {
      return fallback({
        error: activeError,
        sectionName,
        reset: this.handleReset,
      });
    }

    if (fallback !== undefined) {
      return fallback;
    }

    return (
      <div
        role="alert"
        className="flex h-full w-full items-center justify-center bg-[#F8FAFC] p-6 dark:bg-slate-950"
      >
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {sectionName
                  ? `Something went wrong in ${sectionName}`
                  : 'Something went wrong'}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                An unexpected error interrupted this view. The rest of your workspace and upload queue remain unaffected.
              </p>
            </div>
          </div>

          {activeError.message && (
            <div className="mt-4 rounded-lg border border-red-100 bg-red-50/70 px-3 py-2 font-mono text-[11px] text-red-800 break-words dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {activeError.message}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Try Again
            </button>

            {onReturnToSafeView && (
              <button
                type="button"
                onClick={() => {
                  this.handleReset();
                  onReturnToSafeView();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <HardDrive className="h-3.5 w-3.5" />
                {returnLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
