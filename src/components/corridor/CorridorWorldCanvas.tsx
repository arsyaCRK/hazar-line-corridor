import { useEffect, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { CorridorWorldCanvasProps } from '../../types/corridor';
import { sampleCorridorCamera } from '../../lib/corridorCamera';
import { useReducedMotion } from '../../lib/webgl';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { SafeCanvas } from '../three/SafeCanvas';
import { CorridorAtmosphere } from './CorridorAtmosphere';
import { CorridorFallbackSvg } from './CorridorFallbackSvg';
import { OrbitGlobeAct } from './acts/OrbitGlobeAct';
import { HighwayAct } from './acts/HighwayAct';
import { TerminalPortalAct } from './acts/TerminalPortalAct';
import { SeaAct } from './acts/SeaAct';
import { CommandGridAct } from './acts/CommandGridAct';
import { CORRIDOR_BG, damp } from './corridorWorldShared';

/* ========================================================================== */
/*  CorridorWorldCanvas — the single fixed full-viewport WebGL world of         */
/*  HAZAR LINE Variant B. Default export for React.lazy.                        */
/*                                                                              */
/*  · zero React re-renders on scroll: the rig reads scrollProgressRef in       */
/*    useFrame, damps it (λ≈6) and drives camera position / lookAt / fov        */
/*  · reduced motion → frameloop "demand", instant snapping, scroll-driven      */
/*    invalidation quantised to 0.005 progress steps                            */
/*  · mobile → dpr [1,1.25], fewer particles, no pointer parallax / capture     */
/* ========================================================================== */

const PROGRESS_LAMBDA = 6;
const PARALLAX = 0.18;
const PARALLAX_LAMBDA = 3.5;
const INVALIDATE_STEP = 0.005;

interface PointerState {
  x: number;
  y: number;
}

/* -------------------------------------------------------------------------- */
/*  Camera rig                                                                 */
/* -------------------------------------------------------------------------- */

interface CameraRigProps {
  scrollProgressRef: MutableRefObject<number>;
  smoothProgressRef: MutableRefObject<number>;
  pointerRef: MutableRefObject<PointerState>;
  isMobile: boolean;
  reducedMotion: boolean;
}

function CameraRig({ scrollProgressRef, smoothProgressRef, pointerRef, isMobile, reducedMotion }: CameraRigProps) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const parallax = useRef({ x: 0, y: 0 });
  const initialised = useRef(false);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const raw = scrollProgressRef.current;
    const target = Number.isFinite(raw) ? THREE.MathUtils.clamp(raw, 0, 1) : 0;

    if (reducedMotion || !initialised.current) {
      smoothProgressRef.current = target;
      initialised.current = true;
    } else {
      const next = damp(smoothProgressRef.current, target, PROGRESS_LAMBDA, dt);
      smoothProgressRef.current = Math.abs(next - target) < 1e-5 ? target : next;
    }

    const sample = sampleCorridorCamera(smoothProgressRef.current, isMobile);

    // subtle desktop mouse parallax
    const allowParallax = !isMobile && !reducedMotion;
    const px = allowParallax ? pointerRef.current.x * PARALLAX : 0;
    const py = allowParallax ? -pointerRef.current.y * PARALLAX : 0;
    if (reducedMotion) {
      parallax.current.x = 0;
      parallax.current.y = 0;
    } else {
      parallax.current.x = damp(parallax.current.x, px, PARALLAX_LAMBDA, dt);
      parallax.current.y = damp(parallax.current.y, py, PARALLAX_LAMBDA, dt);
    }

    camera.position.set(
      sample.position[0] + parallax.current.x,
      sample.position[1] + parallax.current.y,
      sample.position[2],
    );
    camera.lookAt(sample.lookAt[0], sample.lookAt[1], sample.lookAt[2]);

    if (Math.abs(camera.fov - sample.fov) > 0.05) {
      camera.fov = sample.fov;
      camera.updateProjectionMatrix();
    }
  }, -1);

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Reduced-motion scroll invalidation (frameloop = "demand")                  */
/* -------------------------------------------------------------------------- */

function DemandScrollInvalidator({
  scrollProgressRef,
  enabled,
}: {
  scrollProgressRef: MutableRefObject<number>;
  enabled: boolean;
}) {
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let raf = 0;
    let last = Number.NaN;
    const tick = () => {
      raf = 0;
      const v = scrollProgressRef.current;
      const q = Math.round((Number.isFinite(v) ? v : 0) / INVALIDATE_STEP) * INVALIDATE_STEP;
      if (q !== last) {
        last = q;
        invalidate();
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onResize = () => invalidate();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    tick();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [enabled, scrollProgressRef, invalidate]);

  return null;
}

/* -------------------------------------------------------------------------- */
/*  One-shot shader pre-compilation (avoids hitches when acts first appear)    */
/* -------------------------------------------------------------------------- */

function ShaderPrecompiler() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const hidden: THREE.Object3D[] = [];
      scene.traverse((obj) => {
        if (!obj.visible) {
          hidden.push(obj);
          obj.visible = true;
        }
      });
      try {
        gl.compile(scene, camera);
      } catch {
        /* non-fatal: programs will compile lazily */
      }
      hidden.forEach((obj) => {
        obj.visible = false;
      });
      invalidate();
    });
    return () => cancelAnimationFrame(id);
  }, [gl, scene, camera, invalidate]);

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Canvas root                                                                */
/* -------------------------------------------------------------------------- */

export default function CorridorWorldCanvas({
  scrollProgressRef,
  activeActIndex,
  activeGlobeLayer,
  lang,
  className,
}: CorridorWorldCanvasProps) {
  const reducedMotion = useReducedMotion();
  const narrow = useMediaQuery('(max-width: 767px)');
  const coarse = useMediaQuery('(pointer: coarse)');
  const isMobile = narrow || coarse;

  const smoothProgressRef = useRef(0);
  const pointerRef = useRef<PointerState>({ x: 0, y: 0 });

  // Desktop-only mouse parallax: the canvas sits behind the UI, so listen on window.
  useEffect(() => {
    if (isMobile || reducedMotion || typeof window === 'undefined') {
      pointerRef.current.x = 0;
      pointerRef.current.y = 0;
      return;
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      pointerRef.current.x = THREE.MathUtils.clamp((e.clientX / w) * 2 - 1, -1, 1);
      pointerRef.current.y = THREE.MathUtils.clamp((e.clientY / h) * 2 - 1, -1, 1);
    };
    const onLeave = () => {
      pointerRef.current.x = 0;
      pointerRef.current.y = 0;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [isMobile, reducedMotion]);

  const initial = sampleCorridorCamera(scrollProgressRef.current, isMobile);
  const fallback = (
    <CorridorFallbackSvg activeActIndex={activeActIndex} activeGlobeLayer={activeGlobeLayer} lang={lang} />
  );

  return (
    <div
      aria-hidden="true"
      className={className ?? 'pointer-events-none fixed inset-0 z-0'}
      style={{ touchAction: 'pan-y', background: CORRIDOR_BG }}
    >
      <SafeCanvas
        active
        reducedMotion={reducedMotion}
        isMobile={isMobile}
        invalidateKey={`${activeActIndex}-${activeGlobeLayer}-${lang}-${isMobile ? 'm' : 'd'}`}
        fallback={fallback}
        camera={{ position: initial.position, fov: initial.fov }}
      >
        <CameraRig
          scrollProgressRef={scrollProgressRef}
          smoothProgressRef={smoothProgressRef}
          pointerRef={pointerRef}
          isMobile={isMobile}
          reducedMotion={reducedMotion}
        />
        <DemandScrollInvalidator scrollProgressRef={scrollProgressRef} enabled={reducedMotion} />

        <CorridorAtmosphere isMobile={isMobile} reducedMotion={reducedMotion} />

        <OrbitGlobeAct
          progressRef={smoothProgressRef}
          isMobile={isMobile}
          reducedMotion={reducedMotion}
          activeGlobeLayer={activeGlobeLayer}
        />
        <HighwayAct progressRef={smoothProgressRef} isMobile={isMobile} reducedMotion={reducedMotion} />
        <TerminalPortalAct progressRef={smoothProgressRef} isMobile={isMobile} reducedMotion={reducedMotion} />
        <SeaAct progressRef={smoothProgressRef} isMobile={isMobile} reducedMotion={reducedMotion} />
        <CommandGridAct progressRef={smoothProgressRef} isMobile={isMobile} reducedMotion={reducedMotion} />

        <ShaderPrecompiler />
      </SafeCanvas>
    </div>
  );
}
