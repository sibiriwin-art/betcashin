import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'Une erreur inattendue est survenue.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-[#080C16] p-6 text-[#F4F1EA]">
          <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#0F1626] p-6 text-center shadow-2xl">
            <AlertTriangle className="mx-auto h-10 w-10 text-amber-400" aria-hidden="true" />
            <h1 className="mt-3 font-display text-xl font-bold text-[#E2B857]">
              Incident technique
            </h1>
            <p className="mt-2 text-sm text-[#F4F1EA]/75 leading-relaxed">
              L’application a rencontré une erreur d’affichage. Rechargez la page pour reprendre votre session.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#E2B857] px-5 py-2.5 text-sm font-semibold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Recharger</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
