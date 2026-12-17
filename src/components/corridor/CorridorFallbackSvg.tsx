import type { GlobeLayer, Lang, TransportMode } from '../../types/domain';
// Import from the three-free data module so the fallback never pulls `three`.
import { CORRIDOR_ACTS } from '../../data/corridorActs';
import { CORRIDOR_TRANSLATIONS } from '../../i18n/corridorTranslations';

/* ========================================================================== */
/*  CorridorFallbackSvg — branded 2D tactical schematic of the five corridor    */
/*  acts, shown when WebGL is unavailable / the context is lost / while the     */
/*  3D chunk loads. Cross-fades between Orbit · Highway · Terminal · Sea ·      */
/*  Command scenes based on `activeActIndex`.                                   */
/* ========================================================================== */

export interface CorridorFallbackSvgProps {
  activeActIndex: number;
  activeGlobeLayer: GlobeLayer;
  lang: Lang;
  className?: string;
}

const W = 1200;
const H = 800;
const NAVY = '#060E24';
const NAVY_2 = '#0A1633';
const SLATE = '#172E64';
const LINE = '#1E3A7A';
const BLUE = '#6BA3FF';
const CORAL = '#FF6340';
const MUTED = '#9FB3D9';
const WHITE = '#F8FAFC';

/** Scenes are drawn around the right-hand side on desktop (cards sit left/right). */
const SCENE_CX = 760;
const SCENE_CY = 390;

const sceneStyle = (visible: boolean) => ({
  opacity: visible ? 1 : 0,
  transition: 'opacity 600ms ease',
});

/* -------------------------------------------------------------------------- */
/*  Act 0 — Orbit                                                              */
/* -------------------------------------------------------------------------- */

const ORBIT_ARCS: { mode: TransportMode; d: string; sea?: boolean }[] = [
  { mode: 'local', d: 'M 812 402 Q 850 380 880 418' },
  { mode: 'local', d: 'M 880 418 Q 910 400 935 430' },
  { mode: 'local', d: 'M 880 418 Q 900 380 918 372' },
  { mode: 'international', d: 'M 812 402 Q 720 300 610 330' },
  { mode: 'international', d: 'M 880 418 Q 960 320 1010 350' },
  { mode: 'international', d: 'M 812 402 Q 790 470 770 500' },
  { mode: 'maritime', d: 'M 812 402 Q 770 370 742 380', sea: true },
  { mode: 'maritime', d: 'M 742 380 Q 650 250 520 290', sea: true },
  { mode: 'maritime', d: 'M 812 402 Q 860 540 905 600', sea: true },
];

function OrbitScene({ layer }: { layer: GlobeLayer }) {
  const r = 250;
  return (
    <g>
      <defs>
        <radialGradient id="cfs-globe" cx="45%" cy="40%" r="65%">
          <stop offset="0%" stopColor="#13285A" />
          <stop offset="70%" stopColor="#0C1B3D" />
          <stop offset="100%" stopColor={LINE} />
        </radialGradient>
        <radialGradient id="cfs-atmo" cx="50%" cy="50%" r="50%">
          <stop offset="78%" stopColor="#2B5BC4" stopOpacity="0" />
          <stop offset="92%" stopColor="#2B5BC4" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#2B5BC4" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={SCENE_CX} cy={SCENE_CY} r={r * 1.18} fill="url(#cfs-atmo)" />
      <circle cx={SCENE_CX} cy={SCENE_CY} r={r} fill="url(#cfs-globe)" stroke={LINE} strokeWidth={1.5} />
      {[-60, -30, 0, 30, 60].map((lat) => {
        const y = SCENE_CY - Math.sin((lat * Math.PI) / 180) * r;
        const rx = Math.cos((lat * Math.PI) / 180) * r;
        return <ellipse key={lat} cx={SCENE_CX} cy={y} rx={rx} ry={rx * 0.12} fill="none" stroke={LINE} strokeOpacity={0.6} />;
      })}
      {[0.25, 0.55, 0.85].map((k) => (
        <ellipse key={k} cx={SCENE_CX} cy={SCENE_CY} rx={r * k} ry={r} fill="none" stroke={LINE} strokeOpacity={0.5} />
      ))}
      {/* Caspian hot zone */}
      <ellipse cx={790} cy={385} rx={34} ry={58} fill={CORAL} fillOpacity={0.08} stroke={CORAL} strokeOpacity={0.35} />
      {ORBIT_ARCS.map((arc, i) => {
        const active = layer === 'all' || layer === arc.mode;
        return (
          <path
            key={i}
            d={arc.d}
            fill="none"
            stroke={arc.sea ? CORAL : BLUE}
            strokeWidth={active ? 2.2 : 1.2}
            strokeOpacity={active ? 0.95 : 0.12}
            strokeLinecap="round"
            strokeDasharray={arc.sea ? '6 5' : undefined}
            style={{ transition: 'stroke-opacity 400ms ease' }}
          />
        );
      })}
      {/* Türkmenbaşy / Aşgabat primary nodes */}
      {[
        [812, 402],
        [880, 418],
      ].map(([x, y]) => (
        <g key={`${x}`}>
          <circle cx={x} cy={y} r={14} fill="none" stroke={CORAL} strokeOpacity={0.5} className="cfs-pulse" />
          <circle cx={x} cy={y} r={5} fill={CORAL} />
        </g>
      ))}
    </g>
  );
}

/* -------------------------------------------------------------------------- */
/*  Act 1 — Highway                                                            */
/* -------------------------------------------------------------------------- */

function HighwayScene() {
  const vpX = 720;
  const vpY = 300;
  return (
    <g>
      <polygon points={`${vpX - 8},${vpY} ${vpX + 8},${vpY} 1160,800 280,800`} fill="#13265A" fillOpacity={0.75} />
      <line x1={vpX - 8} y1={vpY} x2={280} y2={800} stroke={BLUE} strokeOpacity={0.5} strokeWidth={2} />
      <line x1={vpX + 8} y1={vpY} x2={1160} y2={800} stroke={BLUE} strokeOpacity={0.5} strokeWidth={2} />
      {[0.12, 0.24, 0.4, 0.6, 0.86].map((t) => {
        const y = vpY + (800 - vpY) * t;
        const len = 6 + 50 * t;
        return <line key={t} x1={vpX} y1={y} x2={vpX} y2={y + len} stroke={CORAL} strokeWidth={1 + 4 * t} strokeOpacity={0.85} />;
      })}
      {/* gantry arches receding to the vanishing point */}
      {[0.08, 0.18, 0.34, 0.58].map((t) => {
        const y = vpY + (800 - vpY) * t;
        const half = 8 + (440 - 8) * t + 40 * t;
        const h = 30 + 330 * t;
        return (
          <g key={t} stroke={SLATE} strokeWidth={2 + 6 * t} fill="none">
            <polyline points={`${vpX - half},${y} ${vpX - half},${y - h} ${vpX + half},${y - h} ${vpX + half},${y}`} />
            <circle cx={vpX - half} cy={y - h - 6} r={2 + 5 * t} fill={CORAL} stroke="none" className="cfs-blink" />
            <circle cx={vpX + half} cy={y - h - 6} r={2 + 5 * t} fill={CORAL} stroke="none" className="cfs-blink" />
          </g>
        );
      })}
      {/* truck silhouette */}
      <g transform="translate(560 520)">
        <rect x={0} y={0} width={250} height={96} rx={6} fill="#E8EEF7" />
        <rect x={0} y={34} width={250} height={8} fill={CORAL} />
        <path d="M 258 22 L 312 22 L 334 58 L 334 104 L 258 104 Z" fill={SLATE} />
        <path d="M 280 30 L 310 30 L 324 56 L 280 56 Z" fill={NAVY_2} />
        <rect x={0} y={96} width={334} height={10} fill={NAVY_2} />
        {[40, 80, 216, 300].map((x) => (
          <circle key={x} cx={x} cy={112} r={14} fill="#080F24" stroke="#5B73A1" strokeWidth={3} />
        ))}
        <rect x={332} y={74} width={6} height={10} fill={CORAL} />
      </g>
    </g>
  );
}

/* -------------------------------------------------------------------------- */
/*  Act 2 — Terminal                                                           */
/* -------------------------------------------------------------------------- */

function TerminalScene() {
  const x0 = 470;
  const x1 = 1060;
  const top = 170;
  const base = 620;
  return (
    <g>
      {/* apron grid */}
      {Array.from({ length: 9 }, (_, i) => (
        <line key={i} x1={380 + i * 90} y1={base} x2={300 + i * 110} y2={790} stroke={LINE} strokeOpacity={0.5} />
      ))}
      <line x1={320} y1={base + 40} x2={1180} y2={base + 40} stroke={CORAL} strokeOpacity={0.6} strokeWidth={2} />
      {/* gantry frame */}
      <g fill="#0E1F47" stroke={LINE} strokeWidth={1.5}>
        <rect x={x0} y={top} width={22} height={base - top} />
        <rect x={x1 - 22} y={top} width={22} height={base - top} />
        <rect x={x0 - 20} y={top - 30} width={x1 - x0 + 40} height={34} />
      </g>
      <rect x={x0 - 10} y={top + 6} width={x1 - x0 + 20} height={4} fill={CORAL} />
      <line x1={x0 + 24} y1={top + 40} x2={x0 + 24} y2={base - 20} stroke={BLUE} strokeWidth={2} strokeOpacity={0.8} />
      <line x1={x1 - 24} y1={top + 40} x2={x1 - 24} y2={base - 20} stroke={BLUE} strokeWidth={2} strokeOpacity={0.8} />
      <circle cx={x0 + 11} cy={top - 40} r={5} fill={CORAL} className="cfs-blink" />
      <circle cx={x1 - 11} cy={top - 40} r={5} fill={CORAL} className="cfs-blink" />
      {/* trolley, cables, spreader */}
      <rect x={720} y={top + 4} width={90} height={26} fill={SLATE} />
      <line x1={735} y1={top + 30} x2={600} y2={370} stroke={MUTED} strokeWidth={1.5} />
      <line x1={795} y1={top + 30} x2={930} y2={370} stroke={MUTED} strokeWidth={1.5} />
      <rect x={585} y={366} width={360} height={8} fill="#0E1F47" stroke={CORAL} strokeWidth={1} />
      {/* 40ft container */}
      <g>
        <rect x={590} y={388} width={350} height={132} rx={3} fill="#E8EEF7" />
        {Array.from({ length: 26 }, (_, i) => (
          <line key={i} x1={600 + i * 13} y1={392} x2={600 + i * 13} y2={516} stroke="#C9D5EA" strokeWidth={2} />
        ))}
        <rect x={590} y={388} width={350} height={132} rx={3} fill="none" stroke={SLATE} strokeWidth={4} />
        <text x={620} y={470} fill={SLATE} fontSize={34} fontWeight={800} fontFamily="Manrope, system-ui, sans-serif">
          HAZAR LINE
        </text>
      </g>
      <rect x={560} y={530} width={410} height={12} fill={SLATE} />
      {/* laser scan ring */}
      <ellipse cx={765} cy={455} rx={34} ry={110} fill={CORAL} fillOpacity={0.06} stroke={CORAL} strokeWidth={2.5} strokeDasharray="10 6" className="cfs-scan" />
    </g>
  );
}

/* -------------------------------------------------------------------------- */
/*  Act 3 — Sea                                                                */
/* -------------------------------------------------------------------------- */

function SeaScene() {
  const waterY = 520;
  const buoys: [number, number, string][] = [
    [380, 560, CORAL],
    [520, 610, CORAL],
    [700, 690, CORAL],
    [980, 560, BLUE],
    [1080, 610, BLUE],
    [1160, 680, BLUE],
  ];
  return (
    <g>
      <rect x={0} y={waterY} width={W} height={H - waterY} fill="#0B1C44" />
      {Array.from({ length: 7 }, (_, i) => {
        const y = waterY + 18 + i * i * 7;
        return (
          <path
            key={i}
            d={`M 0 ${y} Q 150 ${y - 6} 300 ${y} T 600 ${y} T 900 ${y} T 1200 ${y}`}
            fill="none"
            stroke={LINE}
            strokeOpacity={0.7 - i * 0.07}
          />
        );
      })}
      {/* hull + stacks */}
      <g transform="translate(470 360)">
        <path d="M 0 150 L 560 150 L 600 112 L -10 112 Z" fill={SLATE} />
        <path d="M 0 150 L 560 150 L 548 168 L 14 168 Z" fill={CORAL} />
        {Array.from({ length: 10 }, (_, c) =>
          Array.from({ length: 3 }, (_, r) => (
            <rect
              key={`${c}-${r}`}
              x={110 + c * 40}
              y={112 - (r + 1) * 22}
              width={38}
              height={20}
              fill={['#E8EEF7', '#3B66B8', CORAL, '#9FB3D9'][(c + r * 3) % 4]}
              stroke={NAVY_2}
              strokeWidth={1}
            />
          )),
        )}
        <rect x={20} y={40} width={64} height={72} fill="#E8EEF7" />
        <rect x={26} y={50} width={52} height={10} fill={NAVY_2} />
        <rect x={50} y={10} width={6} height={30} fill={MUTED} />
      </g>
      <line x1={470} y1={528} x2={1080} y2={528} stroke={WHITE} strokeOpacity={0.15} />
      {buoys.map(([x, y, c], i) => (
        <g key={i}>
          <ellipse cx={x} cy={y + 8} rx={26} ry={6} fill="none" stroke={c} strokeOpacity={0.5} className="cfs-pulse" />
          <rect x={x - 5} y={y - 22} width={10} height={28} rx={3} fill="#0E1F47" />
          <ellipse cx={x} cy={y} rx={10} ry={3} fill="none" stroke={c} strokeWidth={2.5} />
          <circle cx={x} cy={y - 26} r={4} fill={c} className="cfs-blink" />
        </g>
      ))}
    </g>
  );
}

/* -------------------------------------------------------------------------- */
/*  Act 4 — Command grid                                                       */
/* -------------------------------------------------------------------------- */

function CommandScene() {
  const cx = W / 2;
  const cy = 430;
  return (
    <g>
      <defs>
        <radialGradient id="cfs-sweep" cx="0%" cy="0%" r="100%">
          <stop offset="0%" stopColor={CORAL} stopOpacity="0.35" />
          <stop offset="100%" stopColor={CORAL} stopOpacity="0" />
        </radialGradient>
      </defs>
      {[90, 180, 270, 360].map((r) => (
        <ellipse key={r} cx={cx} cy={cy} rx={r * 1.4} ry={r * 0.6} fill="none" stroke={LINE} strokeOpacity={0.8} />
      ))}
      <line x1={cx - 560} y1={cy} x2={cx + 560} y2={cy} stroke={LINE} />
      <line x1={cx} y1={cy - 240} x2={cx} y2={cy + 240} stroke={LINE} />
      <g className="cfs-sweep" style={{ transformOrigin: `${cx}px ${cy}px`, transformBox: 'view-box' }}>
        <path d={`M ${cx} ${cy} L ${cx + 500} ${cy - 60} A 500 220 0 0 1 ${cx + 470} ${cy + 90} Z`} fill="url(#cfs-sweep)" opacity={0.6} />
      </g>
      {/* stylised Caspian */}
      <path
        d={`M ${cx - 70} ${cy - 210} C ${cx + 20} ${cy - 220} ${cx + 30} ${cy - 160} ${cx + 10} ${cy - 110}
           C ${cx - 10} ${cy - 60} ${cx + 30} ${cy - 10} ${cx + 30} ${cy + 60}
           C ${cx + 30} ${cy + 120} ${cx - 40} ${cy + 140} ${cx - 90} ${cy + 120}
           C ${cx - 120} ${cy + 80} ${cx - 100} ${cy} ${cx - 120} ${cy - 60}
           C ${cx - 140} ${cy - 120} ${cx - 140} ${cy - 190} ${cx - 70} ${cy - 210} Z`}
        fill="#1E3A7A"
        fillOpacity={0.3}
        stroke={BLUE}
        strokeOpacity={0.7}
      />
      <path d={`M ${cx + 34} ${cy + 20} Q ${cx + 120} ${cy - 10} ${cx + 200} ${cy + 50}`} fill="none" stroke={BLUE} strokeWidth={2} />
      <path d={`M ${cx + 34} ${cy + 20} Q ${cx - 60} ${cy - 30} ${cx - 125} ${cy + 10}`} fill="none" stroke={CORAL} strokeWidth={2} strokeDasharray="6 5" />
      <path d={`M ${cx + 200} ${cy + 50} Q ${cx + 320} ${cy - 40} ${cx + 420} ${cy - 30}`} fill="none" stroke={BLUE} strokeWidth={1.5} strokeOpacity={0.7} />
      {[
        [cx + 34, cy + 20, true],
        [cx + 200, cy + 50, true],
        [cx - 125, cy + 10, false],
        [cx + 420, cy - 30, false],
        [cx - 40, cy - 190, false],
      ].map(([x, y, primary], i) => (
        <g key={i}>
          {primary ? <circle cx={x as number} cy={y as number} r={16} fill="none" stroke={CORAL} className="cfs-pulse" /> : null}
          <circle cx={x as number} cy={y as number} r={primary ? 6 : 4} fill={primary ? CORAL : '#D6E6FF'} />
        </g>
      ))}
    </g>
  );
}

/* -------------------------------------------------------------------------- */
/*  Root                                                                       */
/* -------------------------------------------------------------------------- */

export function CorridorFallbackSvg({ activeActIndex, activeGlobeLayer, lang, className }: CorridorFallbackSvgProps) {
  const t = CORRIDOR_TRANSLATIONS[lang] ?? CORRIDOR_TRANSLATIONS.tk;
  const idx = Math.max(0, Math.min(CORRIDOR_ACTS.length - 1, Math.round(activeActIndex) || 0));
  const act = CORRIDOR_ACTS[idx];
  const copy = t.acts[act.id];

  return (
    <div className={className ?? 'absolute inset-0 h-full w-full'} style={{ background: NAVY }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        role="img"
        aria-label={`${act.code} · ${copy.title}`}
      >
        <style>{`
          @media (prefers-reduced-motion: no-preference) {
            .cfs-pulse { animation: cfs-pulse 2.4s ease-out infinite; transform-box: fill-box; transform-origin: center; }
            .cfs-blink { animation: cfs-blink 1.6s ease-in-out infinite; }
            .cfs-scan { animation: cfs-scan 4s ease-in-out infinite alternate; }
            .cfs-sweep { animation: cfs-spin 9s linear infinite; }
          }
          @keyframes cfs-pulse { 0% { transform: scale(0.6); opacity: 1; } 100% { transform: scale(1.8); opacity: 0; } }
          @keyframes cfs-blink { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
          @keyframes cfs-scan { from { transform: translateX(-150px); } to { transform: translateX(150px); } }
          @keyframes cfs-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        `}</style>
        <defs>
          <pattern id="cfs-grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke={SLATE} strokeOpacity={0.45} strokeWidth={1} />
          </pattern>
          <radialGradient id="cfs-vignette" cx="60%" cy="45%" r="75%">
            <stop offset="0%" stopColor={NAVY_2} stopOpacity="0" />
            <stop offset="100%" stopColor={NAVY} stopOpacity="0.95" />
          </radialGradient>
        </defs>
        <rect width={W} height={H} fill={NAVY} />
        <rect width={W} height={H} fill="url(#cfs-grid)" />

        <g style={sceneStyle(idx === 0)}>
          <OrbitScene layer={activeGlobeLayer} />
        </g>
        <g style={sceneStyle(idx === 1)}>
          <HighwayScene />
        </g>
        <g style={sceneStyle(idx === 2)}>
          <TerminalScene />
        </g>
        <g style={sceneStyle(idx === 3)}>
          <SeaScene />
        </g>
        <g style={sceneStyle(idx === 4)}>
          <CommandScene />
        </g>

        <rect width={W} height={H} fill="url(#cfs-vignette)" pointerEvents="none" />

        {/* act progress ticks */}
        {/* kept below the fixed 64px header (y ≥ 108 in viewBox even under `slice`) */}
        <g transform={`translate(${W / 2 - 111} 112)`}>
          {CORRIDOR_ACTS.map((a, i) => (
            <g key={a.id} transform={`translate(${i * 46} 0)`}>
              <rect width={38} height={3} fill={i === idx ? CORAL : LINE} />
              <text y={22} fill={i === idx ? WHITE : MUTED} fontSize={12} fontFamily="'JetBrains Mono', ui-monospace, monospace">
                {a.code}
              </text>
            </g>
          ))}
        </g>
        <text
          x={W / 2}
          y={152}
          textAnchor="middle"
          fill={MUTED}
          fillOpacity={0.75}
          fontSize={12}
          fontFamily="'JetBrains Mono', ui-monospace, monospace"
        >
          {copy.eyebrow.length > 44 ? `${copy.eyebrow.slice(0, 43)}…` : copy.eyebrow}
        </text>
      </svg>
    </div>
  );
}

export default CorridorFallbackSvg;
