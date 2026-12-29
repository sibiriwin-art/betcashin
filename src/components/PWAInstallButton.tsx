import React, { useState } from 'react';
import { Download, Share, PlusSquare, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#E2B857] px-3.5 py-2 text-xs font-semibold text-[#080C16] transition-transform duration-150 hover:bg-[#ECC86E] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F4F1EA] whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        <span>Installer</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E2B857]/40 bg-[#0F1626] px-3.5 py-2 text-xs font-semibold text-[#F4F1EA] transition-colors duration-150 hover:border-[#E2B857] hover:bg-[#151F33] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E2B857] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
          <span>Installer</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
          >
            <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#0F1626] p-6 text-left shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <h2 id="ios-install-title" className="font-display text-lg font-bold text-[#E2B857]">
                  Installer sur iPhone / iPad
                </h2>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Fermer"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-[#F4F1EA]/70 hover:bg-white/10 hover:text-[#F4F1EA] cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <ol className="mt-4 space-y-3 text-sm text-[#F4F1EA]/85 leading-relaxed">
                <li className="flex items-center gap-3">
                  <Share className="h-5 w-5 shrink-0 text-[#E2B857]" aria-hidden="true" />
                  <span>
                    1. Touchez le bouton <strong className="text-[#F4F1EA]">Partager</strong> dans la barre Safari.
                  </span>
                </li>
                <li className="flex items-center gap-3">
                  <PlusSquare className="h-5 w-5 shrink-0 text-[#E2B857]" aria-hidden="true" />
                  <span>
                    2. Faites défiler et touchez <strong className="text-[#F4F1EA]">Sur l’écran d’accueil</strong>.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-6 w-full min-h-[44px] rounded-xl bg-[#E2B857] py-2.5 text-sm font-semibold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
              >
                Compris
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
