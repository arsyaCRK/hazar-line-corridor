import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Container,
  Info,
  Package,
  RotateCcw,
  Send,
} from 'lucide-react';
import { DESTINATION_HUBS, DOMESTIC_HUBS, HUB_MAP } from '../../data/hubs';
import { useLanguage } from '../../i18n/LanguageContext';
import { calculateRoute, getAvailableModes } from '../../lib/calculator';
import type {
  CalculatorPreset,
  CargoType,
  HubId,
  TransportMode,
} from '../../types/domain';

interface DarkCalculatorPanelProps {
  preset?: CalculatorPreset;
  presetVersion?: number;
}

const MODE_OPTIONS: ReadonlyArray<TransportMode | 'auto'> = [
  'auto',
  'local',
  'international',
  'maritime',
];

const CARGO_OPTIONS: readonly CargoType[] = [
  'general',
  'container',
  'reefer',
  'oversized',
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_CHARS_RE = /^[+\d\s().-]+$/;

function isValidContact(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  if (EMAIL_RE.test(value)) return true;
  if (PHONE_CHARS_RE.test(value)) {
    const digits = value.match(/\d/g);
    return (digits?.length ?? 0) >= 7;
  }
  return false;
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US')}`;
}

function generateRequestId(): string {
  const year = new Date().getFullYear();
  const num = 1000 + Math.floor(Math.random() * 9000);
  return `HL-${year}-${num}`;
}

export function DarkCalculatorPanel({
  preset,
  presetVersion = 0,
}: DarkCalculatorPanelProps) {
  const { lang, t } = useLanguage();

  const [originId, setOriginId] = useState<HubId>('ashgabat');
  const [destinationId, setDestinationId] = useState<HubId>('istanbul');
  const [preferredMode, setPreferredMode] = useState<TransportMode | 'auto'>(
    'auto',
  );
  const [cargoType, setCargoType] = useState<CargoType>('container');
  const [weightTons, setWeightTons] = useState<number>(15);
  const [weightInput, setWeightInput] = useState<string>('15');

  // Inquiry form state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [contact, setContact] = useState('');
  const [comment, setComment] = useState('');
  const [errors, setErrors] = useState<{ name?: string; contact?: string }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedRequest, setSubmittedRequest] = useState<{
    id: string;
    routeSummary: string;
  } | null>(null);

  const submitTimerRef = useRef<number | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const contactInputRef = useRef<HTMLInputElement | null>(null);
  const successHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const openInquiryBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    return () => {
      if (submitTimerRef.current !== null) {
        window.clearTimeout(submitTimerRef.current);
      }
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  // Apply external presets from corridor acts
  useEffect(() => {
    if (!preset || presetVersion === 0) return;

    const nextOrigin: HubId = preset.originId ?? originId;
    let nextDest: HubId = preset.destinationId ?? destinationId;

    if (nextDest === nextOrigin) {
      const firstValid = DESTINATION_HUBS.find((h) => h.id !== nextOrigin);
      if (firstValid) nextDest = firstValid.id;
    }

    if (preset.preferredMode && preset.preferredMode !== 'auto') {
      const modesForPair = getAvailableModes(nextOrigin, nextDest);
      if (!modesForPair.includes(preset.preferredMode)) {
        if (preset.preferredMode === 'local') {
          nextDest =
            nextOrigin === 'turkmenbashy' ? 'ashgabat' : 'turkmenbashy';
        } else if (preset.preferredMode === 'international') {
          nextDest = 'tashkent';
        } else if (preset.preferredMode === 'maritime') {
          nextDest = 'istanbul';
        }
      }
    }

    setOriginId(nextOrigin);
    setDestinationId(nextDest);
    if (preset.preferredMode) {
      setPreferredMode(preset.preferredMode);
    }
    setSubmittedRequest(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetVersion]);

  const validDestinations = useMemo(
    () => DESTINATION_HUBS.filter((hub) => hub.id !== originId),
    [originId],
  );

  const availableModes = useMemo(
    () => getAvailableModes(originId, destinationId),
    [originId, destinationId],
  );

  const result = useMemo(
    () =>
      calculateRoute({
        originId,
        destinationId,
        preferredMode,
        cargoType,
        weightTons,
      }),
    [originId, destinationId, preferredMode, cargoType, weightTons],
  );

  const routeChainNames = useMemo(() => {
    const chainIds: HubId[] = [
      result.originId,
      ...result.viaHubIds,
      result.destinationId,
    ];
    return chainIds.map((id) => HUB_MAP[id].name[lang]);
  }, [result, lang]);

  const handleOriginChange = (nextOrigin: HubId) => {
    setOriginId(nextOrigin);
    let effectiveDest = destinationId;
    if (nextOrigin === destinationId) {
      const fallback = DESTINATION_HUBS.find((h) => h.id !== nextOrigin);
      if (fallback) {
        effectiveDest = fallback.id;
        setDestinationId(fallback.id);
      }
    }
    const nextModes = getAvailableModes(nextOrigin, effectiveDest);
    if (preferredMode !== 'auto' && !nextModes.includes(preferredMode)) {
      setPreferredMode('auto');
    }
    setSubmittedRequest(null);
  };

  const handleDestinationChange = (nextDest: HubId) => {
    setDestinationId(nextDest);
    const nextModes = getAvailableModes(originId, nextDest);
    if (preferredMode !== 'auto' && !nextModes.includes(preferredMode)) {
      setPreferredMode('auto');
    }
    setSubmittedRequest(null);
  };

  const handleWeightTextChange = (raw: string) => {
    setWeightInput(raw);
    const parsed = Number.parseFloat(raw.replace(',', '.'));
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(100, Math.max(0.5, parsed));
      setWeightTons(clamped);
    }
  };

  const handleWeightBlur = () => {
    const parsed = Number.parseFloat(weightInput.replace(',', '.'));
    const clamped = Number.isFinite(parsed)
      ? Math.round(Math.min(100, Math.max(0.5, parsed)) * 2) / 2
      : 0.5;
    setWeightTons(clamped);
    setWeightInput(String(clamped));
  };

  const handleWeightSliderChange = (value: number) => {
    setWeightTons(value);
    setWeightInput(String(value));
  };

  const handleOpenInquiry = () => {
    setIsFormOpen(true);
    setSubmittedRequest(null);
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 50);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const nextErrors: { name?: string; contact?: string } = {};

    if (name.trim().length < 2) {
      nextErrors.name = t.form.errors.nameRequired;
    }
    if (!isValidContact(contact)) {
      nextErrors.contact = t.form.errors.contactInvalid;
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      if (nextErrors.name) {
        nameInputRef.current?.focus();
      } else if (nextErrors.contact) {
        contactInputRef.current?.focus();
      }
      return;
    }

    setIsSubmitting(true);
    const routeSummary = `${routeChainNames.join(' → ')} · ${t.modes[result.resolvedMode]} · ${weightTons} ${t.calculator.weightUnit} · ${formatUsd(result.priceUsdMin)} – ${formatUsd(result.priceUsdMax)}`;

    submitTimerRef.current = window.setTimeout(() => {
      setIsSubmitting(false);
      setSubmittedRequest({
        id: generateRequestId(),
        routeSummary,
      });
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
      focusTimerRef.current = window.setTimeout(() => {
        successHeadingRef.current?.focus();
      }, 30);
    }, 350);
  };

  const handleReset = () => {
    setSubmittedRequest(null);
    setIsFormOpen(false);
    setName('');
    setCompany('');
    setContact('');
    setComment('');
    setErrors({});
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = window.setTimeout(() => {
      openInquiryBtnRef.current?.focus();
    }, 30);
  };

  const modeButtonLabel = (mode: TransportMode | 'auto') => {
    if (mode === 'auto') return t.modes.auto;
    if (mode === 'local') return t.modes.localShort;
    if (mode === 'international') return t.modes.internationalShort;
    return t.modes.maritimeShort;
  };

  const hasUnavailableModes = availableModes.length < 3;

  return (
    <div className="text-[#F8FAFC]">
      {/* Main Calculator Grid */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left Panel: Parameters Form */}
        <div className="rounded-2xl border border-[rgba(159,179,217,0.2)] bg-[#0A1633]/85 p-5 sm:p-7 lg:col-span-7">
          {/* Origin & Destination */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="corridor-calc-origin"
                className="block font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]"
              >
                {t.calculator.originLabel}
              </label>
              <select
                id="corridor-calc-origin"
                value={originId}
                onChange={(e) => handleOriginChange(e.target.value as HubId)}
                style={{ colorScheme: 'dark' }}
                className="mt-2 w-full cursor-pointer rounded-xl border border-[rgba(159,179,217,0.28)] bg-[#132550] px-4 py-3 text-sm font-semibold text-[#F8FAFC] transition-colors hover:border-[rgba(159,179,217,0.5)]"
              >
                {DOMESTIC_HUBS.map((hub) => (
                  <option
                    key={hub.id}
                    value={hub.id}
                    className="bg-[#0A1633] text-[#F8FAFC]"
                  >
                    {hub.name[lang]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="corridor-calc-destination"
                className="block font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]"
              >
                {t.calculator.destinationLabel}
              </label>
              <select
                id="corridor-calc-destination"
                value={destinationId}
                onChange={(e) =>
                  handleDestinationChange(e.target.value as HubId)
                }
                style={{ colorScheme: 'dark' }}
                className="mt-2 w-full cursor-pointer rounded-xl border border-[rgba(159,179,217,0.28)] bg-[#132550] px-4 py-3 text-sm font-semibold text-[#F8FAFC] transition-colors hover:border-[rgba(159,179,217,0.5)]"
              >
                {validDestinations.map((hub) => (
                  <option
                    key={hub.id}
                    value={hub.id}
                    className="bg-[#0A1633] text-[#F8FAFC]"
                  >
                    {hub.name[lang]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Mode Selector */}
          <div className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]">
                {t.calculator.modeLabel}
              </span>
              {preferredMode === 'auto' && (
                <span className="font-mono text-[11px] text-[#FF8A70]">
                  {t.calculator.modeAutoHint}
                </span>
              )}
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MODE_OPTIONS.map((mode) => {
                const isDisabled =
                  mode !== 'auto' && !availableModes.includes(mode);
                const isSelected = preferredMode === mode;

                return (
                  <button
                    key={mode}
                    type="button"
                    disabled={isDisabled}
                    aria-pressed={isSelected}
                    onClick={() => setPreferredMode(mode)}
                    className={`rounded-xl border px-3 py-2.5 text-center font-mono text-xs font-semibold transition-all ${
                      isDisabled
                        ? 'cursor-not-allowed border-[rgba(159,179,217,0.12)] bg-[#060E24]/50 text-[#9FB3D9]/35 line-through'
                        : isSelected
                          ? 'cursor-pointer border-[#FF6340] bg-[#FF6340] font-bold text-[#0A1633] shadow-sm'
                          : 'cursor-pointer border-[rgba(159,179,217,0.24)] bg-[#132550]/70 text-[#F8FAFC] hover:border-[#9FB3D9]/55 hover:bg-[#172E64]'
                    }`}
                  >
                    {modeButtonLabel(mode)}
                  </button>
                );
              })}
            </div>

            {hasUnavailableModes && (
              <p className="mt-2.5 flex items-start gap-1.5 text-xs text-[#9FB3D9]">
                <Info
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF6340]"
                  aria-hidden="true"
                />
                <span>{t.calculator.modeUnavailableHint}</span>
              </p>
            )}
          </div>

          {/* Cargo Type Selector */}
          <div className="mt-6">
            <span className="block font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]">
              {t.calculator.cargoTypeLabel}
            </span>
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CARGO_OPTIONS.map((type) => {
                const isSelected = cargoType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setCargoType(type)}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-sm font-semibold transition-all ${
                      isSelected
                        ? 'border-[#FF6340] bg-[#FF6340]/15 text-[#F8FAFC]'
                        : 'border-[rgba(159,179,217,0.2)] bg-[#132550]/55 text-[#9FB3D9] hover:border-[rgba(159,179,217,0.45)] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <Package
                      aria-hidden="true"
                      className={`h-4 w-4 shrink-0 ${
                        isSelected ? 'text-[#FF6340]' : 'text-[#9FB3D9]/70'
                      }`}
                    />
                    <span>{t.cargoTypes[type]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Weight Input + Range Slider */}
          <div className="mt-6">
            <div className="flex items-center justify-between gap-4">
              <label
                htmlFor="corridor-calc-weight"
                className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]"
              >
                {t.calculator.weightLabel}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="corridor-calc-weight"
                  type="number"
                  min={0.5}
                  max={100}
                  step={0.5}
                  value={weightInput}
                  onChange={(e) => handleWeightTextChange(e.target.value)}
                  onBlur={handleWeightBlur}
                  style={{ colorScheme: 'dark' }}
                  className="w-24 rounded-lg border border-[rgba(159,179,217,0.28)] bg-[#132550] px-3 py-1.5 text-right font-mono text-sm font-bold tabular-nums text-[#F8FAFC]"
                />
                <span className="font-mono text-xs font-semibold text-[#9FB3D9]">
                  {t.calculator.weightUnit}
                </span>
              </div>
            </div>

            <input
              type="range"
              aria-label={t.calculator.weightLabel}
              min={0.5}
              max={100}
              step={0.5}
              value={weightTons}
              onChange={(e) =>
                handleWeightSliderChange(Number.parseFloat(e.target.value))
              }
              style={{ colorScheme: 'dark' }}
              className="mt-3.5 h-2 w-full cursor-pointer rounded-lg bg-[#1E3A7A] accent-[#FF6340]"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[11px] tabular-nums text-[#9FB3D9]">
              <span>0.5 {t.calculator.weightUnit}</span>
              <span>25 {t.calculator.weightUnit}</span>
              <span>50 {t.calculator.weightUnit}</span>
              <span>100 {t.calculator.weightUnit}</span>
            </div>
          </div>
        </div>

        {/* Right Panel: Live Estimate Result */}
        <div className="rounded-2xl border border-[rgba(159,179,217,0.24)] bg-[#060E24]/90 p-5 sm:p-7 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(159,179,217,0.16)] pb-4">
            <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-[#FF6340]">
              {t.calculator.resultTitle}
            </h3>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(159,179,217,0.24)] bg-[#132550] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#F8FAFC]">
              <Container className="h-3.5 w-3.5 text-[#FF6340]" aria-hidden="true" />
              {result.equipmentSuggestion}
            </span>
          </div>

          {/* Route Chain */}
          <div className="mt-5">
            <span className="block font-mono text-[10px] uppercase tracking-[0.12em] text-[#9FB3D9]">
              {t.calculator.routeChainLabel}
            </span>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {routeChainNames.map((hubName, idx) => (
                <span
                  key={`${hubName}-${idx}`}
                  className="inline-flex items-center gap-1.5"
                >
                  <span
                    className={`rounded-md px-2.5 py-1 font-display text-xs font-bold ${
                      idx === 0 || idx === routeChainNames.length - 1
                        ? 'bg-[#1E3A7A] text-[#F8FAFC]'
                        : 'border border-[rgba(159,179,217,0.22)] bg-[#132550]/70 text-[#9FB3D9]'
                    }`}
                  >
                    {hubName}
                  </span>
                  {idx < routeChainNames.length - 1 && (
                    <ArrowRight
                      className="h-3.5 w-3.5 shrink-0 text-[#FF6340]"
                      aria-hidden="true"
                    />
                  )}
                </span>
              ))}
            </div>
          </div>

          {/* Specs Grid */}
          <div className="mt-5 grid grid-cols-2 gap-4 border-y border-[rgba(159,179,217,0.16)] py-4">
            <div>
              <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-[#9FB3D9]">
                {t.calculator.resolvedModeLabel}
              </span>
              <span className="mt-1 block font-display text-sm font-bold text-[#F8FAFC]">
                {t.modes[result.resolvedMode]}
              </span>
            </div>

            <div>
              <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-[#9FB3D9]">
                {t.calculator.equipmentLabel}
              </span>
              <span className="mt-1 block font-mono text-sm font-semibold text-[#F8FAFC]">
                {result.equipmentSuggestion}
              </span>
            </div>

            <div>
              <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-[#9FB3D9]">
                {t.calculator.distanceLabel}
              </span>
              <span className="mt-1 block font-mono text-base font-bold tabular-nums text-[#F8FAFC]">
                {result.distanceKm.toLocaleString('en-US')}{' '}
                {t.calculator.distanceUnit}
              </span>
            </div>

            <div>
              <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-[#9FB3D9]">
                {t.calculator.transitLabel}
              </span>
              <span className="mt-1 block font-mono text-base font-bold tabular-nums text-[#FF6340]">
                {result.transitDaysMin}–{result.transitDaysMax}{' '}
                {t.calculator.daysUnit}
              </span>
            </div>
          </div>

          {/* Estimated Freight Price */}
          <div className="mt-5">
            <span className="block font-mono text-[11px] uppercase tracking-[0.1em] text-[#9FB3D9]">
              {t.calculator.estimateLabel}
            </span>
            <p className="mt-1.5 font-display text-[clamp(1.85rem,3vw,2.6rem)] font-extrabold leading-none tracking-[-0.02em] tabular-nums text-[#F8FAFC]">
              {formatUsd(result.priceUsdMin)} – {formatUsd(result.priceUsdMax)}
            </p>
            <p className="mt-3 text-xs leading-relaxed text-[#9FB3D9]">
              {t.calculator.disclaimer}
            </p>
          </div>

          {/* Open Inquiry CTA */}
          {!isFormOpen && !submittedRequest && (
            <button
              ref={openInquiryBtnRef}
              type="button"
              onClick={handleOpenInquiry}
              className="group mt-5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#FF6340] px-6 py-3.5 text-sm font-bold text-[#0A1633] transition-all hover:bg-[#E8502E] active:scale-[0.98]"
            >
              <span>{t.calculator.openInquiryCta}</span>
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-1"
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>

      {/* Expandable Demo Inquiry Form / Success Card */}
      {(isFormOpen || submittedRequest) && (
        <div className="mt-6 rounded-2xl border border-[rgba(159,179,217,0.24)] bg-[#0A1633]/90 p-5 sm:p-7">
          {submittedRequest ? (
            <div role="status" className="mx-auto max-w-2xl py-3 text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#FF6340]/40 bg-[#132550] px-3.5 py-1.5 font-mono text-xs font-semibold uppercase tracking-[0.1em] text-[#FF6340]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {t.form.success.badge}
              </span>

              <h3
                ref={successHeadingRef}
                tabIndex={-1}
                className="mt-4 font-display text-2xl font-bold text-[#F8FAFC] focus:outline-none sm:text-3xl"
              >
                {t.form.success.title}
              </h3>

              <div className="mt-5 grid grid-cols-1 gap-4 rounded-2xl border border-[rgba(159,179,217,0.2)] bg-[#060E24]/80 p-5 text-left sm:grid-cols-2">
                <div>
                  <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#9FB3D9]">
                    {t.form.success.requestIdLabel}
                  </span>
                  <span className="mt-1 block font-mono text-lg font-bold tabular-nums text-[#FF6340]">
                    {submittedRequest.id}
                  </span>
                </div>
                <div>
                  <span className="block font-mono text-[11px] uppercase tracking-[0.08em] text-[#9FB3D9]">
                    {t.form.success.routeSummaryLabel}
                  </span>
                  <span className="mt-1 block text-sm font-semibold text-[#F8FAFC]">
                    {submittedRequest.routeSummary}
                  </span>
                </div>
              </div>

              <p className="mt-4 text-xs text-[#9FB3D9]">
                {t.form.success.demoNotice}
              </p>

              <button
                type="button"
                onClick={handleReset}
                className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#FF6340] px-6 py-3 text-sm font-bold text-[#0A1633] transition-colors hover:bg-[#E8502E]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>{t.form.success.newCalculation}</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate>
              <div className="flex flex-col justify-between gap-2 border-b border-[rgba(159,179,217,0.16)] pb-4 sm:flex-row sm:items-end">
                <div>
                  <h3 className="font-display text-xl font-bold text-[#F8FAFC] sm:text-2xl">
                    {t.form.title}
                  </h3>
                  <p className="mt-1 text-sm text-[#9FB3D9]">
                    {t.form.subtitle}
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-[#FF6340]">
                  {routeChainNames[0]} →{' '}
                  {routeChainNames[routeChainNames.length - 1]} ·{' '}
                  {formatUsd(result.priceUsdMin)}–{formatUsd(result.priceUsdMax)}
                </span>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {/* Name */}
                <div>
                  <label
                    htmlFor="corridor-inquiry-name"
                    className="block font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]"
                  >
                    {t.form.nameLabel} *
                  </label>
                  <input
                    ref={nameInputRef}
                    id="corridor-inquiry-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (errors.name) {
                        setErrors((prev) => ({ ...prev, name: undefined }));
                      }
                    }}
                    placeholder={t.form.namePlaceholder}
                    aria-invalid={Boolean(errors.name)}
                    aria-describedby={
                      errors.name ? 'corridor-inquiry-name-error' : undefined
                    }
                    className={`mt-2 w-full rounded-xl border bg-[#132550] px-4 py-3 text-sm text-[#F8FAFC] placeholder:text-[#9FB3D9]/80 ${
                      errors.name
                        ? 'border-[#FF6340]'
                        : 'border-[rgba(159,179,217,0.28)]'
                    }`}
                  />
                  {errors.name && (
                    <p
                      id="corridor-inquiry-name-error"
                      role="alert"
                      className="mt-1.5 flex items-center gap-1 text-xs font-medium text-[#FF8A70]"
                    >
                      <AlertCircle
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{errors.name}</span>
                    </p>
                  )}
                </div>

                {/* Company */}
                <div>
                  <label
                    htmlFor="corridor-inquiry-company"
                    className="block font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]"
                  >
                    {t.form.companyLabel}
                  </label>
                  <input
                    id="corridor-inquiry-company"
                    type="text"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder={t.form.companyPlaceholder}
                    className="mt-2 w-full rounded-xl border border-[rgba(159,179,217,0.28)] bg-[#132550] px-4 py-3 text-sm text-[#F8FAFC] placeholder:text-[#9FB3D9]/80"
                  />
                </div>

                {/* Phone or Email */}
                <div className="sm:col-span-2 lg:col-span-1">
                  <label
                    htmlFor="corridor-inquiry-contact"
                    className="block font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]"
                  >
                    {t.form.contactLabel} *
                  </label>
                  <input
                    ref={contactInputRef}
                    id="corridor-inquiry-contact"
                    type="text"
                    required
                    value={contact}
                    onChange={(e) => {
                      setContact(e.target.value);
                      if (errors.contact) {
                        setErrors((prev) => ({ ...prev, contact: undefined }));
                      }
                    }}
                    placeholder={t.form.contactPlaceholder}
                    aria-invalid={Boolean(errors.contact)}
                    aria-describedby={
                      errors.contact
                        ? 'corridor-inquiry-contact-error'
                        : undefined
                    }
                    className={`mt-2 w-full rounded-xl border bg-[#132550] px-4 py-3 text-sm text-[#F8FAFC] placeholder:text-[#9FB3D9]/80 ${
                      errors.contact
                        ? 'border-[#FF6340]'
                        : 'border-[rgba(159,179,217,0.28)]'
                    }`}
                  />
                  {errors.contact && (
                    <p
                      id="corridor-inquiry-contact-error"
                      role="alert"
                      className="mt-1.5 flex items-center gap-1 text-xs font-medium text-[#FF8A70]"
                    >
                      <AlertCircle
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{errors.contact}</span>
                    </p>
                  )}
                </div>
              </div>

              {/* Comment */}
              <div className="mt-4">
                <label
                  htmlFor="corridor-inquiry-comment"
                  className="block font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[#9FB3D9]"
                >
                  {t.form.commentLabel}
                </label>
                <textarea
                  id="corridor-inquiry-comment"
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder={t.form.commentPlaceholder}
                  className="mt-2 w-full rounded-xl border border-[rgba(159,179,217,0.28)] bg-[#132550] px-4 py-3 text-sm text-[#F8FAFC] placeholder:text-[#9FB3D9]/80"
                />
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#FF6340] px-7 py-3.5 text-sm font-bold text-[#0A1633] transition-all hover:bg-[#E8502E] active:scale-[0.98] disabled:cursor-wait disabled:opacity-70"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {isSubmitting ? t.form.submitting : t.form.submit}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
