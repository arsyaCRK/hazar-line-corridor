import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { MotionConfig } from 'framer-motion';
import { ChapterRail } from './components/corridor/ChapterRail';
import { CorridorChapters } from './components/corridor/CorridorChapters';
import { CorridorFallbackSvg } from './components/corridor/CorridorFallbackSvg';
import { CorridorHeader } from './components/corridor/CorridorHeader';
import { CORRIDOR_ACTS } from './data/corridorActs';
import { LanguageProvider, useLanguage } from './i18n/LanguageContext';
import { isWebGLAvailable, useReducedMotion } from './lib/webgl';
import type { CalculatorPreset, GlobeLayer } from './types/domain';

const CorridorWorldCanvas = lazy(
  () => import('./components/corridor/CorridorWorldCanvas'),
);

// Matches `section[id] { scroll-margin-top: 72px }` so scrollIntoView lands on each act's sweet spot.
const SCROLL_MARGIN_TOP = 72;

// Target camera progress when each act aligns with the viewport:
// Act 0 starts at 0.00 (hero orbit), Acts 1..4 land at the midpoint of their camera ranges,
// and the bottom of the document lands cleanly at 1.00.
const ACT_STOP_PROGRESS: readonly number[] = [
  0.0,
  (CORRIDOR_ACTS[1].range[0] + CORRIDOR_ACTS[1].range[1]) / 2, // 0.31
  (CORRIDOR_ACTS[2].range[0] + CORRIDOR_ACTS[2].range[1]) / 2, // 0.53
  (CORRIDOR_ACTS[3].range[0] + CORRIDOR_ACTS[3].range[1]) / 2, // 0.74
  (CORRIDOR_ACTS[4].range[0] + CORRIDOR_ACTS[4].range[1]) / 2, // 0.92
  1.0,
];

function resolveActIndex(progress: number): number {
  for (let i = 0; i < CORRIDOR_ACTS.length; i++) {
    const [, end] = CORRIDOR_ACTS[i].range;
    if (progress < end || i === CORRIDOR_ACTS.length - 1) {
      return i;
    }
  }
  return CORRIDOR_ACTS.length - 1;
}

function measureScrollStops(): number[] {
  const maxScroll = Math.max(
    1,
    document.documentElement.scrollHeight - window.innerHeight,
  );
  const stops: number[] = [0];

  for (let i = 1; i < CORRIDOR_ACTS.length; i++) {
    const el = document.getElementById(CORRIDOR_ACTS[i].anchorId);
    const prev = stops[i - 1];
    if (el) {
      const rawTop = el.offsetTop - SCROLL_MARGIN_TOP;
      stops.push(Math.min(maxScroll, Math.max(prev + 1, rawTop)));
    } else {
      stops.push(
        Math.min(
          maxScroll,
          Math.max(prev + 1, maxScroll * CORRIDOR_ACTS[i].range[0]),
        ),
      );
    }
  }

  const lastStop = stops[stops.length - 1];
  stops.push(Math.max(lastStop + 1, maxScroll));
  return stops;
}

function mapScrollYToProgress(scrollY: number, stops: readonly number[]): number {
  if (scrollY <= 0) return 0;
  const lastIndex = stops.length - 1;
  if (scrollY >= stops[lastIndex]) return 1;

  for (let i = 0; i < lastIndex; i++) {
    const yStart = stops[i];
    const yEnd = stops[i + 1];
    if (scrollY <= yEnd) {
      const span = Math.max(1, yEnd - yStart);
      const t = Math.max(0, Math.min(1, (scrollY - yStart) / span));
      const pStart = ACT_STOP_PROGRESS[i];
      const pEnd = ACT_STOP_PROGRESS[i + 1];
      return pStart + (pEnd - pStart) * t;
    }
  }

  return 1;
}

function CorridorShell() {
  const { lang } = useLanguage();
  const reducedMotion = useReducedMotion();

  const [activeActIndex, setActiveActIndex] = useState(0);
  const [activeGlobeLayer, setActiveGlobeLayer] = useState<GlobeLayer>('all');
  const [webglSupported] = useState<boolean>(() => isWebGLAvailable());
  const [presetState, setPresetState] = useState<{
    preset?: CalculatorPreset;
    version: number;
  }>({ version: 0 });

  const scrollProgressRef = useRef<number>(0);
  const lastActIndexRef = useRef<number>(0);
  const progressBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let scrollStops = measureScrollStops();

    const updateScroll = () => {
      const progress = mapScrollYToProgress(window.scrollY, scrollStops);

      scrollProgressRef.current = progress;

      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${progress})`;
      }

      const nextActIndex = resolveActIndex(progress);
      if (nextActIndex !== lastActIndexRef.current) {
        lastActIndexRef.current = nextActIndex;
        setActiveActIndex(nextActIndex);
      }
    };

    const handleMeasureAndUpdate = () => {
      scrollStops = measureScrollStops();
      updateScroll();
    };

    handleMeasureAndUpdate();
    window.addEventListener('scroll', updateScroll, { passive: true });
    window.addEventListener('resize', handleMeasureAndUpdate, { passive: true });

    const mainEl = document.getElementById('main-content');
    let resizeObserver: ResizeObserver | null = null;
    if (mainEl && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleMeasureAndUpdate);
      resizeObserver.observe(mainEl);
    }

    return () => {
      window.removeEventListener('scroll', updateScroll);
      window.removeEventListener('resize', handleMeasureAndUpdate);
      resizeObserver?.disconnect();
    };
  }, []);

  const handleSelectPreset = useCallback((preset: CalculatorPreset) => {
    setPresetState((prev) => ({
      preset,
      version: prev.version + 1,
    }));
  }, []);

  const handleNavigateToAct = useCallback(
    (anchorId: string) => {
      const target = document.getElementById(anchorId);
      if (!target) return;
      target.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
      target.focus({ preventScroll: true });
    },
    [reducedMotion],
  );

  const fallbackElement = (
    <CorridorFallbackSvg
      activeActIndex={activeActIndex}
      activeGlobeLayer={activeGlobeLayer}
      lang={lang}
      className="h-full w-full"
    />
  );

  return (
    <div className="relative min-h-screen bg-[#060E24] text-[#F8FAFC] antialiased">
      {/* Single Fixed Full-Viewport 3D Corridor Background */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-0 overflow-hidden bg-[#060E24]"
      >
        {webglSupported ? (
          <Suspense fallback={fallbackElement}>
            <CorridorWorldCanvas
              scrollProgressRef={scrollProgressRef}
              activeActIndex={activeActIndex}
              activeGlobeLayer={activeGlobeLayer}
              lang={lang}
              className="h-full w-full"
            />
          </Suspense>
        ) : (
          fallbackElement
        )}
      </div>

      {/* Fixed Glass HUD Header */}
      <CorridorHeader
        activeActIndex={activeActIndex}
        progressBarRef={progressBarRef}
        onNavigateToAct={handleNavigateToAct}
      />

      {/* Right-Edge Chapter Navigation Rail (Desktop lg+) */}
      <ChapterRail
        activeActIndex={activeActIndex}
        onNavigateToAct={handleNavigateToAct}
      />

      {/* 5 Scrollytelling Narrative Acts + Dark Calculator Command Bridge */}
      <CorridorChapters
        activeGlobeLayer={activeGlobeLayer}
        onSelectGlobeLayer={setActiveGlobeLayer}
        onSelectPreset={handleSelectPreset}
        onNavigateToAct={handleNavigateToAct}
        preset={presetState.preset}
        presetVersion={presetState.version}
      />
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <LanguageProvider>
        <CorridorShell />
      </LanguageProvider>
    </MotionConfig>
  );
}
