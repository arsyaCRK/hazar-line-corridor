import type { MutableRefObject } from 'react';
import type { GlobeLayer, Lang } from './domain';

export type CorridorActId = 'orbit' | 'highway' | 'terminal' | 'sea' | 'command';

export interface CorridorActMeta {
  id: CorridorActId;
  index: number;
  code: string;
  anchorId: string;
  range: [number, number];
  worldOrigin: [number, number, number];
}

export interface CameraSample {
  position: [number, number, number];
  lookAt: [number, number, number];
  fov: number;
  activeActIndex: number;
  actProgress: number;
}

export interface ActVisibility {
  visible: boolean;
  opacity: number;
}

export interface CorridorWorldCanvasProps {
  scrollProgressRef: MutableRefObject<number>;
  activeActIndex: number;
  activeGlobeLayer: GlobeLayer;
  lang: Lang;
  className?: string;
}

export interface CorridorActTranslation {
  eyebrow: string;
  title: string;
  subtitle: string;
  description: string;
  telemetryLabel: string;
  ctaLabel: string;
}

export interface CorridorHeaderTranslation {
  brandSub: string;
  actLabel: string;
  ctaCalculator: string;
  navAriaLabel: string;
  openMenu: string;
  closeMenu: string;
}

export interface CorridorTranslationSchema {
  header: CorridorHeaderTranslation;
  acts: Record<CorridorActId, CorridorActTranslation>;
  scrollCue: string;
  railAriaLabel: string;
  fallbackNote: string;
  calculatorDarkTitle: string;
  calculatorDarkSubtitle: string;
}
