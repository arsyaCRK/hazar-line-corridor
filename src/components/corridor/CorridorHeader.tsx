import type { RefObject } from 'react';
import { Calculator } from 'lucide-react';
import { CORRIDOR_TRANSLATIONS } from '../../i18n/corridorTranslations';
import { useLanguage } from '../../i18n/LanguageContext';
import { CORRIDOR_ACTS } from '../../data/corridorActs';
import { useReducedMotion } from '../../lib/webgl';
import { BrandLogo } from '../ui/BrandLogo';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';

interface CorridorHeaderProps {
  activeActIndex: number;
  progressBarRef: RefObject<HTMLDivElement>;
  onNavigateToAct: (anchorId: string) => void;
}

export function CorridorHeader({
  activeActIndex,
  progressBarRef,
  onNavigateToAct,
}: CorridorHeaderProps) {
  const { lang, t } = useLanguage();
  const reducedMotion = useReducedMotion();
  const ct = CORRIDOR_TRANSLATIONS[lang];

  const act = CORRIDOR_ACTS[activeActIndex] ?? CORRIDOR_ACTS[0];
  const actCopy = ct.acts[act.id];

  const afterSlash = actCopy.eyebrow.includes('/')
    ? actCopy.eyebrow.split('/').slice(1).join('/').trim()
    : actCopy.eyebrow;
  const stageShortName = afterSlash.split('·')[0].trim();

  const handleScrollTop = () => {
    window.scrollTo({
      top: 0,
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  };

  return (
    <header className="fixed inset-x-0 top-0 z-40 h-[64px] border-b border-[rgba(159,179,217,0.16)] bg-[#060E24]/80 backdrop-blur-md">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-[#FF6340] focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-[#0A1633]"
      >
        {t.a11y.skipToContent}
      </a>

      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-6 lg:px-8">
        {/* Left: Brand Logo */}
        <button
          type="button"
          onClick={handleScrollTop}
          aria-label="HAZAR LINE"
          className="inline-flex shrink-0 cursor-pointer items-center rounded-lg py-1 text-left transition-opacity hover:opacity-90"
        >
          <BrandLogo size="sm" />
        </button>

        {/* Center: Live Telemetry Badge (md+) */}
        <div
          className="hidden items-center gap-2.5 rounded-full border border-[rgba(159,179,217,0.2)] bg-[#0A1633]/80 px-3.5 py-1.5 font-mono text-[11px] font-semibold tracking-[0.08em] text-[#F8FAFC] md:inline-flex"
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-[#FF6340] shadow-[0_0_8px_#FF6340]"
          />
          <span className="tabular-nums text-[#FF6340]">
            {act.code} / 05
          </span>
          <span aria-hidden="true" className="text-[#9FB3D9]/50">
            ·
          </span>
          <span className="max-w-[220px] truncate uppercase text-[#F8FAFC]">
            {stageShortName}
          </span>
        </div>

        {/* Right: Language Switcher + Calculator CTA */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <LanguageSwitcher idPrefix="corridor-header" />

          <button
            type="button"
            onClick={() => onNavigateToAct('act-command')}
            aria-label={ct.header.ctaCalculator}
            className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#FF6340] px-2.5 py-2 text-xs font-bold text-[#0A1633] shadow-sm transition-all hover:bg-[#E8502E] active:scale-[0.98] sm:px-3.5 sm:py-2"
          >
            <Calculator className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{ct.header.ctaCalculator}</span>
          </button>
        </div>
      </div>

      {/* Bottom 2px Coral Flight Progress Bar (ref-driven, zero re-renders) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[rgba(159,179,217,0.12)]"
      >
        <div
          ref={progressBarRef}
          className="h-full w-full origin-left bg-[#FF6340] will-change-transform"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>
    </header>
  );
}
