# HAZAR LINE — Variant B: Continuous 3D Scrollytelling Corridor

- **Date:** 2026-12-17
- **Branch:** `corridor`
- **Target Repo:** `arsyaCRK/hazar-line-corridor`
- **Brand Palette (Madar):** Deep Navy `#060E24` / `#0A1633`, Slate Marine `#172E64`, Signal Coral `#FF6340` (WCAG AA `#0A1633` text on `#FF6340` CTAs; `#F8FAFC` / `#9FB3D9` on dark frosted glass).
- **Default Locale:** Turkmen (`tk`, strict `Ş`/`ş` = `U+015E`/`U+015F`, zero Romanian `Ș`/`ș`), with full parity in `ru` and `en`.

---

## 1. Architecture Overview

Variant B replaces multi-canvas sections with a **single fixed full-viewport `<Canvas>`** (`position: fixed; inset: 0`) that renders a continuous 3D logistics corridor along the `-z` axis. Narrative glass cards, telemetry HUD, and the dark-themed freight calculator scroll in the foreground over this live 3D world.

### Reused Verified Modules
- **Domain & Routes:** `src/types/domain.ts`, `src/data/hubs.ts`, `src/data/routes.ts`, `src/lib/calculator.ts`, `src/lib/geo.ts`
- **Localization:** `src/i18n/translations.ts`, `src/i18n/LanguageContext.tsx`, extended by `src/i18n/corridorTranslations.ts`
- **3D Procedural Assets:** `FreightTruck`, `IsoContainer`, `ContainerShip`, and the Caspian route globe meshes

---

## 2. Five-Act Camera Rail (`src/lib/corridorCamera.ts`)

Camera position and `lookAt` are sampled along two `THREE.CatmullRomCurve3` centripetal splines (21 evenly-spaced keyframes from `progress = 0` to `1`), ensuring continuous motion with step deltas strictly `< 1.5` world units per `0.01` progress increment.

| Act | ID | Code | Progress Range | World Origin | 3D Subject | Desktop Framing |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | `orbit` | `01` | `0.00 – 0.20` | `[0, 0, 0]` | Caspian 3D Globe | Card left; `lookAt.x < 0` frames globe on right (`[0, 0.8, 6.8]` → `[0.3, -1.5, 4.3]`) |
| 1 | `highway` | `02` | `0.20 – 0.42` | `[0, -4, -18]` | `FreightTruck` | Card right; low left-to-right flyby, `lookAt.x > 0` frames truck on left |
| 2 | `terminal` | `03` | `0.42 – 0.64` | `[0, -2, -38]` | `IsoContainer` (40ft) | Card left; ~150° azimuthal orbit, `lookAt.x < 0` frames container on right |
| 3 | `sea` | `04` | `0.64 – 0.84` | `[0, -5, -60]` | `ContainerShip` | Card right; water-level sweep, `lookAt.x > 0` frames vessel on left |
| 4 | `command` | `05` | `0.84 – 1.00` | `[0, -1, -80]` | Tactical Grid | High calm panoramic overlook behind the dark Command Bridge calculator |

### Input Clamping
`sampleCorridorCamera(progress, isMobile)` clamps `NaN` → `0`, `< 0` → `0`, and `> 1` → `1` so edge scroll overshoots (iOS rubber-banding) never produce `NaN` camera transforms.

---

## 3. Performance & Render Isolation

1. **Zero React Re-Renders on Scroll:**
   - The scroll driver writes normalized `0..1` scroll progress directly into `scrollProgressRef: MutableRefObject<number>`.
   - Inside R3F `useFrame`, the camera rig reads `scrollProgressRef.current` directly and interpolates the camera without triggering React state updates.
   - React state (`activeActIndex`) updates only when the scroll crosses one of the 4 act boundaries (`0.20`, `0.42`, `0.64`, `0.84`).
2. **Visibility Culling (`getActVisibility`):**
   - Each act is visible (`visible: true`) only when `progress` falls inside `[range[0] - 0.10, range[1] + 0.10]` (with epsilon `1e-6` on exact edges).
   - Outside that window `visible: false, opacity: 0`, guaranteeing **at most 2 of 5 acts** are rendered simultaneously at any scroll position.

---

## 4. Responsive Mobile Layout

- On mobile viewports (`isMobile === true`), narrative cards anchor in the lower half of the screen as frosted dark glass sheets, leaving a clear **upper 3D window**.
- `sampleCorridorCamera(progress, true)` widens `fov` from `42` to `50`, reduces horizontal card-avoidance offset, and shifts `lookAt.y` down by `0.55` units so each 3D model sits cleanly in the upper viewport window above the card.

---

## 5. Accessibility, Reduced Motion & 2D Fallback

- **`prefers-reduced-motion: reduce`:** Disables continuous camera flythrough and subtle idle bobbing; switches to static per-act framing or the 2D tactical SVG corridor schematic.
- **WebGL Unavailable / Context Loss:** Gracefully falls back to a dark-navy 2D SVG tactical schematic displaying the active act and route telemetry (`corridorTranslations.fallbackNote`), while keeping the route calculator, inquiry form, and language switcher 100% functional.
- **Navigation & Semantics:** Keyboard-accessible act rail (`aria-label` from `railAriaLabel`), anchor links (`#act-orbit` .. `#act-command`), and WCAG AA contrast across all interactive controls.
