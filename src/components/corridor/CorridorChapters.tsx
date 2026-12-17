import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Anchor,
  ArrowRight,
  ChevronDown,
  Clock,
  Container,
  Mail,
  MapPin,
  Phone,
  Truck,
} from 'lucide-react';
import { DOMESTIC_HUBS, HUB_MAP } from '../../data/hubs';
import { CORRIDOR_TRANSLATIONS } from '../../i18n/corridorTranslations';
import { useLanguage } from '../../i18n/LanguageContext';
import { useReducedMotion } from '../../lib/webgl';
import type {
  CalculatorPreset,
  GlobeLayer,
  HubId,
  Lang,
} from '../../types/domain';
import { BrandLogo } from '../ui/BrandLogo';
import { DarkCalculatorPanel } from './DarkCalculatorPanel';

interface CorridorChaptersProps {
  activeGlobeLayer: GlobeLayer;
  onSelectGlobeLayer: (layer: GlobeLayer) => void;
  onSelectPreset: (preset: CalculatorPreset) => void;
  onNavigateToAct: (anchorId: string) => void;
  preset?: CalculatorPreset;
  presetVersion?: number;
}

const GLOBE_LAYERS: readonly GlobeLayer[] = [
  'all',
  'local',
  'international',
  'maritime',
];

const QUICK_MARITIME_DESTINATIONS: readonly HubId[] = [
  'baku',
  'istanbul',
  'dubai',
  'rotterdam',
  'shanghai',
];

const STEP_SHORT_LABELS: Record<
  Lang,
  readonly [string, string, string, string]
> = {
  tk: ['Gapy', 'Port', 'Deňiz', 'Gapy'],
  ru: ['Дверь', 'Порт', 'Море', 'Дверь'],
  en: ['Door', 'Port', 'Sea', 'Door'],
};

const GLASS_CARD_CLASS =
  'pointer-events-auto w-full max-w-[500px] rounded-2xl border border-[rgba(159,179,217,0.22)] bg-[#07122B]/78 p-5 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:p-7';

export function CorridorChapters({
  activeGlobeLayer,
  onSelectGlobeLayer,
  onSelectPreset,
  onNavigateToAct,
  preset,
  presetVersion = 0,
}: CorridorChaptersProps) {
  const { lang, t } = useLanguage();
  const reducedMotion = useReducedMotion();
  const ct = CORRIDOR_TRANSLATIONS[lang];

  const [activeWorkflowStep, setActiveWorkflowStep] = useState(0);

  const globeLayerLabel = (layer: GlobeLayer) => {
    if (layer === 'all') return t.modes.all;
    if (layer === 'local') return t.modes.localShort;
    if (layer === 'international') return t.modes.internationalShort;
    return t.modes.maritimeShort;
  };

  const handlePresetAndScroll = (nextPreset: CalculatorPreset) => {
    onSelectPreset(nextPreset);
    onNavigateToAct('act-command');
  };

  const currentStep =
    t.workflow.steps[activeWorkflowStep] ?? t.workflow.steps[0];
  const turkmenbashyName = HUB_MAP.turkmenbashy.name[lang];

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="pointer-events-none relative z-10 text-[#F8FAFC]"
    >
      {/* ACT 1 — ORBIT (Left Card on Desktop, Lower Sheet on Mobile) */}
      <section
        id="act-orbit"
        tabIndex={-1}
        className="flex min-h-[115svh] items-end pb-10 pt-[44svh] focus:outline-none lg:items-center lg:py-28"
      >
        <div className="mx-auto w-full max-w-[1380px] px-4 sm:px-6 lg:px-10 lg:pr-24 xl:pr-32">
          <div className={GLASS_CARD_CLASS}>
            <p className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#FF6340]">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-[#FF6340]"
              />
              <span>{t.hero.eyebrow}</span>
            </p>

            <h1 className="mt-3.5 font-display text-[clamp(1.85rem,3.4vw,3.1rem)] font-extrabold leading-[1.06] tracking-[-0.025em] text-[#F8FAFC]">
              {t.hero.title}
            </h1>

            <p className="mt-4 text-sm leading-relaxed text-[#9FB3D9] sm:text-[15px]">
              {ct.acts.orbit.description}
            </p>

            {/* Primary & Secondary CTAs */}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigateToAct('act-command')}
                className="group inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#FF6340] px-5 py-3 text-sm font-bold text-[#0A1633] shadow-sm transition-all hover:bg-[#E8502E] active:scale-[0.98]"
              >
                <span>{t.hero.ctaPrimary}</span>
                <ArrowRight
                  className="h-4 w-4 transition-transform group-hover:translate-x-1"
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                onClick={() => onNavigateToAct('act-highway')}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[rgba(159,179,217,0.32)] bg-[#0A1633]/65 px-5 py-3 text-sm font-semibold text-[#F8FAFC] transition-colors hover:border-[rgba(159,179,217,0.6)] hover:bg-[#132550]/80"
              >
                <span>{t.hero.ctaSecondary}</span>
              </button>
            </div>

            {/* Compact Globe Layer Switcher */}
            <div className="mt-6 border-t border-[rgba(159,179,217,0.16)] pt-5">
              <span className="block font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9FB3D9]">
                {t.hero.layerLabel}
              </span>
              <div
                role="group"
                aria-label={t.hero.layerLabel}
                className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-xl border border-[rgba(159,179,217,0.2)] bg-[#060E24]/75 p-1 sm:grid-cols-4"
              >
                {GLOBE_LAYERS.map((layer) => {
                  const isActive = activeGlobeLayer === layer;
                  return (
                    <button
                      key={layer}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => onSelectGlobeLayer(layer)}
                      className={`relative z-10 cursor-pointer rounded-lg px-2.5 py-2 font-mono text-[11px] font-semibold transition-colors ${
                        isActive
                          ? 'text-[#0A1633]'
                          : 'text-[#9FB3D9] hover:text-[#F8FAFC]'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId={
                            reducedMotion ? undefined : 'corridor-globe-layer'
                          }
                          transition={
                            reducedMotion
                              ? { duration: 0 }
                              : { type: 'spring', stiffness: 420, damping: 32 }
                          }
                          className="absolute inset-0 -z-10 rounded-lg bg-[#FF6340]"
                        />
                      )}
                      {globeLayerLabel(layer)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scroll Cue */}
            <div className="mt-5 flex items-center gap-2 font-mono text-[11px] text-[#9FB3D9]">
              <ChevronDown
                aria-hidden="true"
                className={`h-4 w-4 text-[#FF6340] ${
                  reducedMotion ? '' : 'animate-bounce'
                }`}
              />
              <span>{ct.scrollCue}</span>
            </div>
          </div>
        </div>
      </section>

      {/* ACT 2 — HIGHWAY / LOCAL (Right Card on Desktop, Lower Sheet on Mobile) */}
      <section
        id="act-highway"
        tabIndex={-1}
        className="flex min-h-[115svh] items-end pb-10 pt-[44svh] focus:outline-none lg:items-center lg:py-28"
      >
        <div className="mx-auto w-full max-w-[1380px] px-4 sm:px-6 lg:px-10 lg:pr-24 xl:pr-32">
          <div className={`${GLASS_CARD_CLASS} lg:ml-auto`}>
            <p className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#FF6340]">
              <Truck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{ct.acts.highway.eyebrow}</span>
            </p>

            <h2 className="mt-3 font-display text-[clamp(1.5rem,2.6vw,2.25rem)] font-bold leading-[1.12] tracking-[-0.02em] text-[#F8FAFC]">
              {ct.acts.highway.title}
            </h2>

            <p className="mt-3 text-sm leading-relaxed text-[#9FB3D9]">
              {ct.acts.highway.description}
            </p>

            {/* 3 Metrics (tabular-nums) */}
            <div className="mt-5 grid grid-cols-3 gap-2.5 border-y border-[rgba(159,179,217,0.16)] py-4">
              {t.directions.items.local.metrics.map((metric) => (
                <div key={metric.label}>
                  <span className="block font-mono text-base font-bold tabular-nums text-[#F8FAFC] sm:text-lg">
                    {metric.value}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-tight text-[#9FB3D9]">
                    {metric.label}
                  </span>
                </div>
              ))}
            </div>

            {/* Domestic Turkmenistan Hub Chips */}
            <div className="mt-4 flex flex-wrap gap-1.5">
              {DOMESTIC_HUBS.map((hub) => (
                <span
                  key={hub.id}
                  className="inline-flex items-center gap-1 rounded-lg border border-[rgba(159,179,217,0.2)] bg-[#0A1633]/80 px-2.5 py-1 font-mono text-[11px] font-medium text-[#F8FAFC]"
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      hub.isPrimary ? 'bg-[#FF6340]' : 'bg-[#6BA3FF]'
                    }`}
                  />
                  {hub.name[lang]}
                </span>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                handlePresetAndScroll({ preferredMode: 'local' })
              }
              className="group mt-6 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#FF6340] px-5 py-3 text-sm font-bold text-[#0A1633] transition-all hover:bg-[#E8502E] active:scale-[0.98] sm:w-auto"
            >
              <span>{ct.acts.highway.ctaLabel}</span>
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-1"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </section>

      {/* ACT 3 — TERMINAL & INTL (Left Card on Desktop, Lower Sheet on Mobile) */}
      <section
        id="act-terminal"
        tabIndex={-1}
        className="flex min-h-[115svh] items-end pb-10 pt-[44svh] focus:outline-none lg:items-center lg:py-28"
      >
        <div className="mx-auto w-full max-w-[1380px] px-4 sm:px-6 lg:px-10 lg:pr-24 xl:pr-32">
          <div className={GLASS_CARD_CLASS}>
            <p className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#FF6340]">
              <Container className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{ct.acts.terminal.eyebrow}</span>
            </p>

            <h2 className="mt-3 font-display text-[clamp(1.5rem,2.6vw,2.25rem)] font-bold leading-[1.12] tracking-[-0.02em] text-[#F8FAFC]">
              {ct.acts.terminal.title}
            </h2>

            {/* Technical ISO Container Spec Badges */}
            <div className="mt-3.5 flex flex-wrap gap-1.5">
              {['40ft HC', '45G1', '32,500 KG'].map((badge) => (
                <span
                  key={badge}
                  className="rounded-md border border-[#FF6340]/35 bg-[#132550]/85 px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums tracking-[0.06em] text-[#F8FAFC]"
                >
                  {badge}
                </span>
              ))}
            </div>

            <p className="mt-3.5 text-sm leading-relaxed text-[#9FB3D9]">
              {ct.acts.terminal.description}
            </p>

            {/* Compact 4-Step Interactive Chain: Door -> Port -> Sea -> Door */}
            <div className="mt-5 rounded-xl border border-[rgba(159,179,217,0.18)] bg-[#060E24]/75 p-3.5">
              <div
                role="group"
                aria-label={t.a11y.workflowStepsLabel}
                className="grid grid-cols-4 gap-1.5"
              >
                {t.workflow.steps.map((step, idx) => {
                  const isSelected = activeWorkflowStep === idx;
                  return (
                    <button
                      key={step.code}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setActiveWorkflowStep(idx)}
                      className={`cursor-pointer rounded-lg border px-2 py-2 text-center font-mono text-[11px] font-semibold transition-all ${
                        isSelected
                          ? 'border-[#FF6340] bg-[#FF6340] font-bold text-[#0A1633]'
                          : 'border-[rgba(159,179,217,0.18)] bg-[#0A1633]/80 text-[#9FB3D9] hover:border-[rgba(159,179,217,0.45)] hover:text-[#F8FAFC]'
                      }`}
                    >
                      <span className="block text-[10px] opacity-80">
                        {step.code}
                      </span>
                      <span className="block">
                        {STEP_SHORT_LABELS[lang][idx]}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 border-t border-[rgba(159,179,217,0.14)] pt-3">
                <p className="font-display text-sm font-bold text-[#F8FAFC]">
                  {currentStep.title}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9FB3D9]">
                  {currentStep.description}
                </p>
                <p className="mt-2 font-mono text-[11px] font-semibold text-[#FF6340]">
                  {currentStep.highlight}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                handlePresetAndScroll({ preferredMode: 'international' })
              }
              className="group mt-5 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#FF6340] px-5 py-3 text-sm font-bold text-[#0A1633] transition-all hover:bg-[#E8502E] active:scale-[0.98] sm:w-auto"
            >
              <span>{ct.acts.terminal.ctaLabel}</span>
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-1"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </section>

      {/* ACT 4 — SEA / MARITIME (Right Card on Desktop, Lower Sheet on Mobile) */}
      <section
        id="act-sea"
        tabIndex={-1}
        className="flex min-h-[115svh] items-end pb-10 pt-[44svh] focus:outline-none lg:items-center lg:py-28"
      >
        <div className="mx-auto w-full max-w-[1380px] px-4 sm:px-6 lg:px-10 lg:pr-24 xl:pr-32">
          <div className={`${GLASS_CARD_CLASS} lg:ml-auto`}>
            <p className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#FF6340]">
              <Anchor className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{ct.acts.sea.eyebrow}</span>
            </p>

            <h2 className="mt-3 font-display text-[clamp(1.5rem,2.6vw,2.25rem)] font-bold leading-[1.12] tracking-[-0.02em] text-[#F8FAFC]">
              {ct.acts.sea.title}
            </h2>

            <p className="mt-3 text-sm leading-relaxed text-[#9FB3D9]">
              {ct.acts.sea.description}
            </p>

            {/* 4 Compact Maritime KPIs */}
            <div className="mt-5 grid grid-cols-2 gap-3 border-y border-[rgba(159,179,217,0.16)] py-4">
              {t.corridors.kpis.map((kpi) => (
                <div
                  key={kpi.value}
                  className="rounded-xl border border-[rgba(159,179,217,0.14)] bg-[#060E24]/65 p-3"
                >
                  <span className="block font-mono text-xl font-bold tabular-nums text-[#FF6340]">
                    {kpi.value}
                  </span>
                  <span className="mt-1 block text-[11px] leading-snug text-[#9FB3D9]">
                    {kpi.label}
                  </span>
                </div>
              ))}
            </div>

            {/* Interactive Quick Maritime Corridors */}
            <div className="mt-5">
              <span className="block font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9FB3D9]">
                {turkmenbashyName} →
              </span>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {QUICK_MARITIME_DESTINATIONS.map((destId) => {
                  const destName = HUB_MAP[destId].name[lang];
                  return (
                    <button
                      key={destId}
                      type="button"
                      onClick={() =>
                        handlePresetAndScroll({
                          originId: 'turkmenbashy',
                          destinationId: destId,
                          preferredMode: 'maritime',
                        })
                      }
                      className="group inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[rgba(159,179,217,0.26)] bg-[#0A1633]/85 px-3 py-2 text-xs font-semibold text-[#F8FAFC] transition-all hover:border-[#FF6340] hover:bg-[#132550]"
                    >
                      <span>{destName}</span>
                      <ArrowRight
                        className="h-3.5 w-3.5 text-[#FF6340] transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ACT 5 — COMMAND BRIDGE CALCULATOR & INTEGRATED FOOTER */}
      <section
        id="act-command"
        tabIndex={-1}
        className="flex min-h-[115svh] items-center pb-14 pt-24 focus:outline-none lg:py-28"
      >
        <div className="mx-auto w-full max-w-[1160px] px-4 sm:px-6 lg:px-8 lg:pr-20 xl:pr-24">
          <div className="pointer-events-auto rounded-2xl border border-[rgba(159,179,217,0.22)] bg-[#07122B]/84 p-5 shadow-[0_24px_80px_rgba(0,0,0,0.52)] backdrop-blur-xl sm:p-8 lg:p-10">
            {/* Command Bridge Header */}
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-[#FF6340]">
                {ct.acts.command.eyebrow}
              </p>
              <h2 className="mt-2.5 font-display text-[clamp(1.65rem,3vw,2.6rem)] font-bold leading-[1.1] tracking-[-0.025em] text-[#F8FAFC]">
                {ct.calculatorDarkTitle}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#9FB3D9] sm:text-base">
                {ct.calculatorDarkSubtitle}
              </p>
            </div>

            {/* Dark Freight Calculator */}
            <div className="mt-7">
              <DarkCalculatorPanel
                preset={preset}
                presetVersion={presetVersion}
              />
            </div>

            {/* Integrated Dark Footer */}
            <footer
              id="contacts"
              className="mt-10 border-t border-[rgba(159,179,217,0.18)] pt-8"
            >
              <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-12">
                {/* Brand */}
                <div className="lg:col-span-4">
                  <BrandLogo size="sm" />
                  <p className="mt-3 max-w-xs text-xs leading-relaxed text-[#9FB3D9]">
                    {t.footer.descriptor}
                  </p>
                </div>

                {/* Offices */}
                <div className="space-y-3 text-xs lg:col-span-4">
                  <div className="flex items-start gap-2.5">
                    <MapPin
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6BA3FF]"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold text-[#F8FAFC]">
                        {t.footer.hqLabel}
                      </p>
                      <p className="mt-0.5 text-[#9FB3D9]">
                        {t.footer.hqAddress}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <MapPin
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF6340]"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold text-[#F8FAFC]">
                        {t.footer.portLabel}
                      </p>
                      <p className="mt-0.5 text-[#9FB3D9]">
                        {t.footer.portAddress}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Contacts */}
                <div className="space-y-2.5 text-xs lg:col-span-4">
                  <div className="flex items-center gap-2.5">
                    <Phone
                      className="h-3.5 w-3.5 shrink-0 text-[#6BA3FF]"
                      aria-hidden="true"
                    />
                    <a
                      href="tel:+99312004820"
                      className="font-mono tabular-nums text-[#F8FAFC] transition-colors hover:text-[#FF6340]"
                    >
                      +993 12 00-48-20
                    </a>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Mail
                      className="h-3.5 w-3.5 shrink-0 text-[#6BA3FF]"
                      aria-hidden="true"
                    />
                    <a
                      href="mailto:dispatch@hazarline.tm"
                      className="font-mono text-[#F8FAFC] transition-colors hover:text-[#FF6340]"
                    >
                      dispatch@hazarline.tm
                    </a>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Clock
                      className="h-3.5 w-3.5 shrink-0 text-[#FF6340]"
                      aria-hidden="true"
                    />
                    <span className="font-mono text-[#9FB3D9]">
                      {t.footer.dispatchHoursValue}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-7 flex flex-col items-start justify-between gap-2 border-t border-[rgba(159,179,217,0.14)] pt-5 text-[11px] text-[#9FB3D9] sm:flex-row sm:items-center">
                <p className="font-mono">{t.footer.copyright}</p>
                <p className="text-[#9FB3D9]/80">{t.footer.demoNotice}</p>
              </div>
            </footer>
          </div>
        </div>
      </section>
    </main>
  );
}
