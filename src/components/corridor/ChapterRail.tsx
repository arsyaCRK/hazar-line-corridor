import { motion } from 'framer-motion';
import { CORRIDOR_TRANSLATIONS } from '../../i18n/corridorTranslations';
import { useLanguage } from '../../i18n/LanguageContext';
import { CORRIDOR_ACTS } from '../../data/corridorActs';
import { useReducedMotion } from '../../lib/webgl';

interface ChapterRailProps {
  activeActIndex: number;
  onNavigateToAct: (anchorId: string) => void;
}

export function ChapterRail({
  activeActIndex,
  onNavigateToAct,
}: ChapterRailProps) {
  const { lang } = useLanguage();
  const reducedMotion = useReducedMotion();
  const ct = CORRIDOR_TRANSLATIONS[lang];

  return (
    <nav
      aria-label={ct.railAriaLabel}
      className="fixed right-4 top-1/2 z-30 hidden -translate-y-1/2 lg:flex xl:right-7"
    >
      <div className="relative">
        {/* Subtle vertical guide track (kept outside <ol> for valid HTML) */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-3 right-[15px] top-3 w-px bg-[rgba(159,179,217,0.2)]"
        />

        <ol className="relative flex flex-col items-end gap-4">

        {CORRIDOR_ACTS.map((act) => {
          const isActive = act.index === activeActIndex;
          const actCopy = ct.acts[act.id];
          const afterSlash = actCopy.eyebrow.includes('/')
            ? actCopy.eyebrow.split('/').slice(1).join('/').trim()
            : actCopy.eyebrow;
          const stageLabel = afterSlash.split('·')[0].trim();

          return (
            <li key={act.id} className="relative flex items-center">
              <button
                type="button"
                onClick={() => onNavigateToAct(act.anchorId)}
                aria-current={isActive ? 'step' : undefined}
                aria-label={`${act.code} — ${actCopy.title}`}
                className="group relative flex cursor-pointer items-center gap-3 rounded-full py-1 pl-2 pr-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FF6340]"
              >
                {/* Hover / focus tooltip label (never overlaps cards at rest) */}
                <span
                  className={`pointer-events-none whitespace-nowrap rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.08em] backdrop-blur-md transition-all duration-200 ${
                    isActive
                      ? 'translate-x-1 border-[#FF6340]/55 bg-[#07122B]/95 text-[#F8FAFC] opacity-0 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100'
                      : 'translate-x-1 border-[rgba(159,179,217,0.22)] bg-[#07122B]/90 text-[#9FB3D9] opacity-0 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100'
                  }`}
                >
                  <span className="tabular-nums text-[#FF6340]">{act.code}</span>
                  <span className="mx-1.5 text-[#9FB3D9]/50">·</span>
                  <span>{stageLabel}</span>
                </span>

                {/* Interactive chapter dot */}
                <span className="relative flex h-6 w-6 shrink-0 items-center justify-center">
                  {isActive && (
                    <motion.span
                      layoutId={reducedMotion ? undefined : 'corridor-rail-ring'}
                      transition={
                        reducedMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 380, damping: 30 }
                      }
                      className="absolute inset-0 rounded-full border border-[#FF6340] bg-[#FF6340]/15 shadow-[0_0_12px_rgba(255,99,64,0.45)]"
                    />
                  )}
                  <span
                    className={`relative z-10 rounded-full transition-all ${
                      isActive
                        ? 'h-2.5 w-2.5 bg-[#FF6340]'
                        : 'h-2 w-2 bg-[#9FB3D9]/55 group-hover:scale-125 group-hover:bg-[#F8FAFC]'
                    }`}
                  />
                </span>
              </button>
            </li>
          );
        })}
        </ol>
      </div>
    </nav>
  );
}
