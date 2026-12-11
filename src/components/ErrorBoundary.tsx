import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('StoryFrame UI ErrorBoundary caught error:', error, info);
  }

  private handleRecover = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#0C0C0B] text-[#F5F5F0] flex items-center justify-center p-4 font-narrative">
        <div className="w-full max-w-lg bg-[#141413] border border-red-500/30 rounded-[2px] p-6 space-y-4 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-red-950/50 border border-red-500/40 rounded-[2px] text-red-400 shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div className="space-y-1">
              <h1 className="text-base font-display font-semibold text-white">
                Something went wrong
              </h1>
              <p className="text-xs text-[#A8A8A2] leading-relaxed">
                {this.state.errorMessage}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={this.handleRecover}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white text-black text-xs font-semibold rounded-[2px] hover:bg-[#EAEAE5] transition-colors cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>Return to StoryFrame</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center px-3.5 py-2 bg-[#1C1C1A] text-white border border-white/20 hover:border-white text-xs rounded-[2px] transition-colors cursor-pointer"
            >
              Reload Page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
