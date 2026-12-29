import { useEffect, useState, type RefObject } from 'react';

export type LayoutDensity = 'compact' | 'normal' | 'spacious';

export interface AdaptiveLayoutState {
  isSideBySide: boolean;
  density: LayoutDensity;
  trackSize: number;
}

function computeLayout(width: number, height: number, hasStats: boolean): AdaptiveLayoutState {
  const safeW = Math.max(280, width);
  const safeH = Math.max(300, height);

  // Switch automatically to 2-column side-by-side on landscape devices, tablets, and desktops
  const isSideBySide = safeW >= 540 && (safeW > safeH * 1.04 || safeW >= 940);

  let density: LayoutDensity = 'normal';
  if (isSideBySide) {
    density = safeH < 440 ? 'compact' : safeH < 660 ? 'normal' : 'spacious';
  } else {
    density = safeH < 560 ? 'compact' : safeH < 730 ? 'normal' : 'spacious';
  }

  let trackSize: number;
  if (isSideBySide) {
    const maxW = Math.floor(safeW * 0.48) - 12;
    const maxH = Math.floor(safeH) - 8;
    trackSize = Math.max(180, Math.min(maxW, maxH, 620));
  } else {
    const statsExtra = hasStats ? 28 : 0;
    const baseControlsH =
      density === 'compact' ? 218 : density === 'normal' ? 260 : 308;
    const gapH = density === 'compact' ? 8 : 14;
    const maxH = Math.floor(safeH - baseControlsH - statsExtra - gapH);
    const maxW = Math.floor(safeW) - 4;
    trackSize = Math.max(176, Math.min(maxW, maxH, 560));
  }

  return { isSideBySide, density, trackSize };
}

export function useAdaptiveLayout(
  containerRef: RefObject<HTMLElement | null>,
  hasStats: boolean
): AdaptiveLayoutState {
  const [layout, setLayout] = useState<AdaptiveLayoutState>(() => {
    if (typeof window === 'undefined') {
      return { isSideBySide: false, density: 'normal', trackSize: 340 };
    }
    return computeLayout(window.innerWidth - 24, window.innerHeight - 56, hasStats);
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let rafId = 0;

    const measure = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        const innerW = rect.width - padX;
        const innerH = rect.height - padY;

        if (innerW <= 0 || innerH <= 0) return;

        const next = computeLayout(innerW, innerH, hasStats);
        el.style.setProperty('--track-size', `${next.trackSize}px`);

        setLayout((prev) =>
          prev.isSideBySide === next.isSideBySide &&
          prev.density === next.density &&
          Math.abs(prev.trackSize - next.trackSize) < 2
            ? prev
            : next
        );
      });
    };

    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(el);

    const vv = window.visualViewport;
    window.addEventListener('resize', measure, { passive: true });
    window.addEventListener('orientationchange', measure, { passive: true });
    vv?.addEventListener('resize', measure, { passive: true });

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      vv?.removeEventListener('resize', measure);
    };
  }, [containerRef, hasStats]);

  return layout;
}
