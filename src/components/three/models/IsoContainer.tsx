import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

export interface IsoContainerProps {
  reducedMotion: boolean;
}

/* 40ft High-Cube: 12.19 m × 2.89 m × 2.44 m → 4.0 × 0.96 × 0.82 scene units */
const L = 4.0;
const H = 0.96;
const W = 0.82;
const FRAME = 0.062;

const TEX_W = 1024;
const TEX_H = 512;
/** Face aspect (4.0 / 0.96) vs canvas aspect (2:1) → pre-compress text horizontally. */
const SIDE_X_COMP = (TEX_W / TEX_H) / (L / H);
const END_X_COMP = (TEX_W / TEX_H) / (W / H);
const RIBS = 54;

const DISPLAY_FONT = '"Manrope Variable", "Manrope", system-ui, sans-serif';
const MONO_FONT = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace';

async function loadBrandFonts(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  try {
    await Promise.all([
      // Pass the exact painted strings so every needed unicode-range subset
      // (incl. latin-ext for "Ş" U+015E) is fetched before drawing.
      document.fonts.load(`800 124px ${DISPLAY_FONT}`, 'HAZAR LINE'),
      document.fonts.load(`700 60px ${MONO_FONT}`, 'HLTU 408219 0 45G1'),
      document.fonts.load(
        `600 40px ${MONO_FONT}`,
        'CASPIAN MULTIMODAL · TÜRKMENBAŞY MAX GROSS 32,500 KG TARE 3,940 KG NET 28,560 KG CU.CAP. 76.3 M³',
      ),
    ]);
  } catch {
    /* fall back to system fonts — label still renders */
  }
}

function createCanvas(w = TEX_W, h = TEX_H): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Crisp trapezoidal corrugation height profile in [0, 1]. */
function corrugationProfile(x: number, ribs: number, width: number): number {
  const p = ((x / width) * ribs) % 1;
  // Flat outer crest, steep sloped flanks, flat inner valley
  if (p < 0.22) return 1;
  if (p < 0.34) return 1 - (p - 0.22) / 0.12;
  if (p < 0.66) return 0;
  if (p < 0.78) return (p - 0.66) / 0.12;
  return 1;
}

/**
 * Generate 1024×512 PBR maps (height bumpMap, tangent-space normalMap,
 * roughnessMap, and subtle edge-glint metalnessMap) for corrugated Corten steel.
 */
function paintCorrugationPbrMaps(ribs: number, vertical = true) {
  const bump = createCanvas();
  const normal = createCanvas();
  const rough = createCanvas();
  const metal = createCanvas();

  const bctx = bump.getContext('2d');
  const nctx = normal.getContext('2d');
  const rctx = rough.getContext('2d');
  const mctx = metal.getContext('2d');

  if (bctx && nctx && rctx && mctx) {
    const span = vertical ? TEX_W : TEX_H;
    const heights = new Float32Array(span);
    for (let i = 0; i < span; i++) {
      heights[i] = corrugationProfile(i + 0.5, ribs, span);
    }

    for (let i = 0; i < span; i++) {
      const v = heights[i];
      const prev = heights[Math.max(0, i - 1)];
      const next = heights[Math.min(span - 1, i + 1)];
      const slope = (next - prev) * 2.6;

      // Height bump
      const g = Math.round(30 + v * 215);
      bctx.fillStyle = `rgb(${g},${g},${g})`;

      // Tangent-space normal
      let nx = vertical ? -slope : 0;
      let ny = vertical ? 0 : -slope;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      const nr = Math.round((nx * 0.5 + 0.5) * 255);
      const ng = Math.round((ny * 0.5 + 0.5) * 255);
      const nb = Math.round((nz * 0.5 + 0.5) * 255);
      nctx.fillStyle = `rgb(${nr},${ng},${nb})`;

      // Roughness: polished/satin crests catch light, recessed valleys & sloped flanks are rougher
      const isEdge = Math.abs(slope) > 0.25 && v > 0.72;
      const isFlank = v > 0.03 && v < 0.97;
      const rVal = Math.round(isEdge ? 82 : isFlank ? 185 : v > 0.5 ? 112 : 148);
      rctx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;

      // Metalness: subtle metallic sheen glint right along the rib corners
      const mVal = Math.round(isEdge ? 198 : v > 0.5 ? 128 : 96);
      mctx.fillStyle = `rgb(${mVal},${mVal},${mVal})`;

      if (vertical) {
        bctx.fillRect(i, 0, 1, TEX_H);
        nctx.fillRect(i, 0, 1, TEX_H);
        rctx.fillRect(i, 0, 1, TEX_H);
        mctx.fillRect(i, 0, 1, TEX_H);
      } else {
        bctx.fillRect(0, i, TEX_W, 1);
        nctx.fillRect(0, i, TEX_W, 1);
        rctx.fillRect(0, i, TEX_W, 1);
        mctx.fillRect(0, i, TEX_W, 1);
      }
    }

    // Smooth welded top & bottom header rails
    if (vertical) {
      bctx.fillStyle = 'rgb(242,242,242)';
      bctx.fillRect(0, 0, TEX_W, 18);
      bctx.fillRect(0, TEX_H - 22, TEX_W, 22);
      nctx.fillStyle = 'rgb(128,128,255)';
      nctx.fillRect(0, 0, TEX_W, 18);
      nctx.fillRect(0, TEX_H - 22, TEX_W, 22);
      rctx.fillStyle = 'rgb(104,104,104)';
      rctx.fillRect(0, 0, TEX_W, 18);
      rctx.fillRect(0, TEX_H - 22, TEX_W, 22);
    }
  }
  return { bump, normal, rough, metal };
}

/** Base livery with crisp baked corrugation AO + metallic edge sheen. */
function paintLiveryBase(ctx: CanvasRenderingContext2D, ribs: number) {
  const grad = ctx.createLinearGradient(0, 0, 0, TEX_H);
  grad.addColorStop(0, '#22428B');
  grad.addColorStop(0.45, '#172E64');
  grad.addColorStop(0.88, '#10224D');
  grad.addColorStop(1, '#0B183A');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, TEX_W, TEX_H);

  for (let x = 0; x < TEX_W; x += 1) {
    const v = corrugationProfile(x + 0.5, ribs, TEX_W);
    const phase = ((x / TEX_W) * ribs) % 1;
    const flankL = v < 1 && v > 0 && phase < 0.5;
    const crestEdge = (phase > 0.19 && phase < 0.24) || (phase > 0.76 && phase < 0.81);
    const shade = crestEdge ? 0.14 : v === 1 ? 0.065 : v === 0 ? -0.06 : flankL ? -0.18 : 0.12;
    ctx.fillStyle = shade > 0 ? `rgba(184,212,255,${shade})` : `rgba(4,10,28,${-shade})`;
    ctx.fillRect(x, 0, 1, TEX_H);
  }

  // Subtle horizontal weld seam shadow under top rail & above bottom rail
  ctx.fillStyle = 'rgba(6, 14, 36, 0.35)';
  ctx.fillRect(0, 18, TEX_W, 5);
  ctx.fillRect(0, TEX_H - 26, TEX_W, 5);
}

function paintRoofTexture(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#162C60';
  ctx.fillRect(0, 0, TEX_W, TEX_H);
  const ribs = 36;
  for (let x = 0; x < TEX_W; x += 1) {
    const v = corrugationProfile(x + 0.5, ribs, TEX_W);
    const shade = v > 0.8 ? 0.08 : v < 0.2 ? -0.09 : 0.02;
    ctx.fillStyle = shade > 0 ? `rgba(159,179,217,${shade})` : `rgba(4,10,24,${-shade})`;
    ctx.fillRect(x, 0, 1, TEX_H);
  }
  // Corner reinforcement anti-damage gusset plates
  ctx.fillStyle = '#1E3A7A';
  ctx.fillRect(0, 0, 64, TEX_H);
  ctx.fillRect(TEX_W - 64, 0, 64, TEX_H);
}

function paintSideLabels(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.scale(SIDE_X_COMP, 1);
  const cw = TEX_W / SIDE_X_COMP;

  // Madar coral route stripe + vertical architectural terminal tick
  ctx.fillStyle = '#FF6340';
  ctx.fillRect(cw * 0.055, TEX_H * 0.655, cw * 0.89, 16);
  ctx.fillRect(cw * 0.055 + cw * 0.89 - 115, TEX_H * 0.655 - 42, 16, 58);

  // Subtle silver technical hairline below coral stripe
  ctx.fillStyle = 'rgba(232, 238, 247, 0.28)';
  ctx.fillRect(cw * 0.055, TEX_H * 0.705, cw * 0.89, 3);

  // Brand mark: architectural H-pillars + coral Caspian hub dot
  const mx = cw * 0.068;
  const my = TEX_H * 0.24;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(mx, my, 24, 128);
  ctx.fillRect(mx + 80, my, 24, 128);
  ctx.fillRect(mx, my + 52, 104, 24);
  ctx.fillStyle = '#FF6340';
  ctx.beginPath();
  ctx.arc(mx + 132, my + 18, 16, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.font = `800 124px ${DISPLAY_FONT}`;
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '10px';
  ctx.fillText('HAZAR LINE', mx + 188, my + 66);

  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '4px';
  ctx.font = `600 42px ${MONO_FONT}`;
  ctx.fillStyle = '#9FB3D9';
  ctx.fillText('CASPIAN MULTIMODAL · TÜRKMENBAŞY', mx + 194, my + 178);

  // ISO 6346 owner code + boxed check digit [0]
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '2px';
  ctx.font = `700 58px ${MONO_FONT}`;
  ctx.fillStyle = '#FFFFFF';
  const rx = cw * 0.65;
  ctx.fillText('HLTU 408219', rx, TEX_H * 0.21);
  const wCode = ctx.measureText('HLTU 408219 ').width;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 5;
  ctx.strokeRect(rx + wCode - 6, TEX_H * 0.21 - 36, 56, 72);
  ctx.fillText('0', rx + wCode + 8, TEX_H * 0.21 + 2);

  // ISO size/type code 45G1 + High-Cube 2.9m / 9'6" warning badge
  ctx.font = `700 58px ${MONO_FONT}`;
  ctx.fillStyle = '#FF6340';
  ctx.fillText('45G1', rx, TEX_H * 0.37);

  // High-Cube hazard triangle next to 45G1
  const tx = rx + 215;
  const ty = TEX_H * 0.37;
  ctx.fillStyle = '#FFB44C';
  ctx.beginPath();
  ctx.moveTo(tx, ty - 34);
  ctx.lineTo(tx + 40, ty + 30);
  ctx.lineTo(tx - 40, ty + 30);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#060E24';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#060E24';
  ctx.font = `800 22px ${MONO_FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('2.9m', tx, ty + 14);
  ctx.textAlign = 'left';

  // Crisp CSC weight & capacity stencil table
  ctx.font = `600 30px ${MONO_FONT}`;
  ctx.fillStyle = '#E8EEF7';
  const lx = cw * 0.65;
  ctx.fillText('MAX GROSS  32,500 KG', lx, TEX_H * 0.77);
  ctx.fillText('TARE        3,940 KG', lx, TEX_H * 0.845);
  ctx.fillText('CU.CAP.      76.3 M³', lx, TEX_H * 0.92);

  // Forklift pocket safety chevron stencils above bottom rail
  const pocketXs = [cw * 0.33, cw * 0.67];
  pocketXs.forEach((px) => {
    ctx.fillStyle = '#FF6340';
    ctx.fillRect(px - 44, TEX_H - 42, 88, 12);
    ctx.fillStyle = '#0A1633';
    for (let dx = -38; dx < 38; dx += 20) {
      ctx.fillRect(px + dx, TEX_H - 42, 9, 12);
    }
  });

  ctx.restore();
}

function paintDoorTexture(ctx: CanvasRenderingContext2D, withLabels: boolean) {
  const grad = ctx.createLinearGradient(0, 0, 0, TEX_H);
  grad.addColorStop(0, '#1D3978');
  grad.addColorStop(1, '#122656');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, TEX_W, TEX_H);

  // Horizontal stamped panel pressings on both doors
  for (let i = 0; i < 6; i += 1) {
    const y = 36 + i * 74;
    ctx.fillStyle = 'rgba(184, 212, 255, 0.08)';
    ctx.fillRect(28, y, TEX_W / 2 - 48, 32);
    ctx.fillRect(TEX_W / 2 + 20, y, TEX_W / 2 - 48, 32);
    ctx.fillStyle = 'rgba(4, 10, 26, 0.28)';
    ctx.fillRect(28, y + 32, TEX_W / 2 - 48, 8);
    ctx.fillRect(TEX_W / 2 + 20, y + 32, TEX_W / 2 - 48, 8);
  }

  // Rubber perimeter gasket & vertical central door seam
  ctx.strokeStyle = '#060E24';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, TEX_W - 14, TEX_H - 14);
  ctx.fillStyle = '#060E24';
  ctx.fillRect(TEX_W / 2 - 7, 0, 14, TEX_H);

  // Metallic CSC safety approval data plate on lower-left door
  ctx.fillStyle = '#9FB3D9';
  ctx.fillRect(62, TEX_H * 0.72, 130, 82);
  ctx.strokeStyle = '#0A1633';
  ctx.lineWidth = 3;
  ctx.strokeRect(66, TEX_H * 0.72 + 4, 122, 74);

  if (!withLabels) return;
  ctx.save();
  ctx.scale(END_X_COMP, 1);
  const cw = TEX_W / END_X_COMP;
  ctx.textBaseline = 'middle';

  // Top-right ISO code & 45G1
  ctx.font = `700 40px ${MONO_FONT}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText('HLTU 408219', cw * 0.54, TEX_H * 0.13);
  const wCode = ctx.measureText('HLTU 408219 ').width;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 3;
  ctx.strokeRect(cw * 0.54 + wCode - 4, TEX_H * 0.13 - 24, 38, 48);
  ctx.fillText('0', cw * 0.54 + wCode + 5, TEX_H * 0.13 + 1);

  ctx.fillStyle = '#FF6340';
  ctx.fillText('45G1', cw * 0.54, TEX_H * 0.24);

  // Left door brand mark
  ctx.font = `800 50px ${DISPLAY_FONT}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText('HAZAR', cw * 0.08, TEX_H * 0.14);
  ctx.fillText('LINE', cw * 0.08, TEX_H * 0.25);
  ctx.font = `600 22px ${MONO_FONT}`;
  ctx.fillStyle = '#9FB3D9';
  ctx.fillText('TÜRKMENBAŞY', cw * 0.08, TEX_H * 0.36);

  // Right door weight specs
  ctx.font = `600 24px ${MONO_FONT}`;
  ctx.fillStyle = '#E8EEF7';
  ctx.fillText('MAX GROSS 32,500 KG', cw * 0.54, TEX_H * 0.8);
  ctx.fillText('TARE       3,940 KG', cw * 0.54, TEX_H * 0.88);
  ctx.restore();
}

function toTexture(canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/* -------------------------------------------------------------------------- */
/*  IsoContainer component                                                    */
/* -------------------------------------------------------------------------- */

export function IsoContainer({ reducedMotion }: IsoContainerProps) {
  const floatRef = useRef<THREE.Group>(null);
  const sealHaloRef = useRef<THREE.Mesh>(null);
  const timeRef = useRef(0);
  const invalidate = useThree((s) => s.invalidate);

  const assets = useMemo(() => {
    const sideMaps = paintCorrugationPbrMaps(RIBS, true);
    const endMaps = paintCorrugationPbrMaps(14, true);
    const roofMaps = paintCorrugationPbrMaps(36, true);

    const sideCanvas = createCanvas();
    const doorCanvas = createCanvas();
    const frontCanvas = createCanvas();
    const roofCanvas = createCanvas();

    const sctx = sideCanvas.getContext('2d');
    const dctx = doorCanvas.getContext('2d');
    const fctx = frontCanvas.getContext('2d');
    const rctx = roofCanvas.getContext('2d');
    if (sctx) paintLiveryBase(sctx, RIBS);
    if (dctx) paintDoorTexture(dctx, false);
    if (fctx) paintLiveryBase(fctx, 14);
    if (rctx) paintRoofTexture(rctx);

    // Soft radial contact shadow
    const shadowCanvas = createCanvas(128, 128);
    const shctx = shadowCanvas.getContext('2d');
    if (shctx) {
      const rg = shctx.createRadialGradient(64, 64, 4, 64, 64, 64);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      shctx.fillStyle = rg;
      shctx.fillRect(0, 0, 128, 128);
    }

    // Soft additive halo for smart IoT telemetry seal diode
    const haloCanvas = createCanvas(64, 64);
    const hctx = haloCanvas.getContext('2d');
    if (hctx) {
      const hg = hctx.createRadialGradient(32, 32, 1, 32, 32, 32);
      hg.addColorStop(0, 'rgba(255,255,255,1)');
      hg.addColorStop(0.35, 'rgba(255,255,255,0.45)');
      hg.addColorStop(1, 'rgba(255,255,255,0)');
      hctx.fillStyle = hg;
      hctx.fillRect(0, 0, 64, 64);
    }

    const textures = {
      side: toTexture(sideCanvas, true),
      door: toTexture(doorCanvas, true),
      front: toTexture(frontCanvas, true),
      roof: toTexture(roofCanvas, true),
      sideBump: toTexture(sideMaps.bump, false),
      sideNormal: toTexture(sideMaps.normal, false),
      sideRough: toTexture(sideMaps.rough, false),
      sideMetal: toTexture(sideMaps.metal, false),
      endBump: toTexture(endMaps.bump, false),
      endNormal: toTexture(endMaps.normal, false),
      endRough: toTexture(endMaps.rough, false),
      roofNormal: toTexture(roofMaps.normal, false),
      roofRough: toTexture(roofMaps.rough, false),
      shadow: toTexture(shadowCanvas, false),
      halo: toTexture(haloCanvas, false),
    };

    const sideMat = new THREE.MeshPhysicalMaterial({
      map: textures.side,
      normalMap: textures.sideNormal,
      normalScale: new THREE.Vector2(1.35, 1.35),
      bumpMap: textures.sideBump,
      bumpScale: 0.025,
      roughnessMap: textures.sideRough,
      roughness: 0.78,
      metalnessMap: textures.sideMetal,
      metalness: 0.55,
      clearcoat: 0.25,
      clearcoatRoughness: 0.38,
    });
    const doorMat = new THREE.MeshPhysicalMaterial({
      map: textures.door,
      roughness: 0.48,
      metalness: 0.52,
      clearcoat: 0.28,
      clearcoatRoughness: 0.35,
    });
    const frontMat = new THREE.MeshPhysicalMaterial({
      map: textures.front,
      normalMap: textures.endNormal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      bumpMap: textures.endBump,
      bumpScale: 0.022,
      roughnessMap: textures.endRough,
      roughness: 0.78,
      metalness: 0.45,
      clearcoat: 0.22,
      clearcoatRoughness: 0.4,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      map: textures.roof,
      normalMap: textures.roofNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: textures.roofRough,
      roughness: 0.74,
      metalness: 0.48,
    });
    const floorMat = new THREE.MeshStandardMaterial({ color: '#08122B', roughness: 0.9, metalness: 0.2 });

    const materials = {
      side: sideMat,
      door: doorMat,
      front: frontMat,
      roof: roofMat,
      floor: floorMat,
      frame: new THREE.MeshStandardMaterial({ color: '#0E1F47', metalness: 0.72, roughness: 0.32 }),
      casting: new THREE.MeshStandardMaterial({ color: '#142959', metalness: 0.78, roughness: 0.28 }),
      slotDark: new THREE.MeshStandardMaterial({ color: '#040916', metalness: 0.2, roughness: 0.92 }),
      bar: new THREE.MeshStandardMaterial({ color: '#B4C7E6', metalness: 0.9, roughness: 0.2 }),
      vent: new THREE.MeshStandardMaterial({ color: '#1B3670', metalness: 0.6, roughness: 0.42 }),
      sealBody: new THREE.MeshStandardMaterial({ color: '#0B142B', metalness: 0.75, roughness: 0.25 }),
      sealLed: new THREE.MeshStandardMaterial({
        color: '#FF6340',
        emissive: '#FF6340',
        emissiveIntensity: 2.4,
        toneMapped: false,
      }),
      sealHalo: new THREE.MeshBasicMaterial({
        color: '#FF6340',
        alphaMap: textures.halo,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      podium: new THREE.MeshStandardMaterial({ color: '#0C1A3D', metalness: 0.55, roughness: 0.45 }),
      podiumEdge: new THREE.MeshStandardMaterial({ color: '#26498F', metalness: 0.65, roughness: 0.34 }),
      coral: new THREE.MeshStandardMaterial({
        color: '#FF6340',
        emissive: '#FF6340',
        emissiveIntensity: 1.0,
        toneMapped: false,
      }),
      shadow: new THREE.MeshBasicMaterial({
        color: '#000814',
        alphaMap: textures.shadow,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      }),
    };

    // Box face order: +X (doors), −X (front wall), +Y (roof), −Y (floor), +Z, −Z (sides)
    const bodyMaterials = [doorMat, frontMat, roofMat, floorMat, sideMat, sideMat];

    const geometries = {
      body: new THREE.BoxGeometry(L - FRAME * 0.52, H - FRAME * 0.52, W - FRAME * 0.52),
      box: new THREE.BoxGeometry(1, 1, 1),
      bar: new THREE.CylinderGeometry(0.011, 0.011, H - 0.12, 12),
      antenna: new THREE.CylinderGeometry(0.003, 0.004, 0.065, 8),
      diode: new THREE.SphereGeometry(0.014, 12, 10),
      plane: new THREE.PlaneGeometry(1, 1),
    };

    return {
      canvases: { side: sideCanvas, door: doorCanvas },
      textures,
      materials,
      bodyMaterials,
      geometries,
      colorCoral: new THREE.Color('#FF6340'),
      colorCyan: new THREE.Color('#38BDF8'),
      colorWork: new THREE.Color(),
    };
  }, []);

  // Paint typography strictly after brand fonts (incl. Ş U+015E in TÜRKMENBAŞY) are loaded.
  useEffect(() => {
    let cancelled = false;
    void loadBrandFonts().then(() => {
      if (cancelled) return;
      const sctx = assets.canvases.side.getContext('2d');
      const dctx = assets.canvases.door.getContext('2d');
      if (sctx) {
        paintLiveryBase(sctx, RIBS);
        paintSideLabels(sctx);
        assets.textures.side.needsUpdate = true;
      }
      if (dctx) {
        paintDoorTexture(dctx, true);
        assets.textures.door.needsUpdate = true;
      }
      invalidate();
    });
    return () => {
      cancelled = true;
    };
  }, [assets, invalidate]);

  useEffect(
    () => () => {
      Object.values(assets.textures).forEach((t) => t.dispose());
      Object.values(assets.materials).forEach((m) => m.dispose());
      Object.values(assets.geometries).forEach((g) => g.dispose());
    },
    [assets],
  );

  useFrame((_, delta) => {
    if (!reducedMotion) timeRef.current += Math.min(delta, 0.1);
    const t = timeRef.current;
    const grp = floatRef.current;
    if (grp) {
      if (reducedMotion) {
        grp.position.y = 0;
        grp.rotation.set(0, 0, 0);
      } else {
        grp.position.y = 0.048 * Math.sin(t * 1.1);
        grp.rotation.z = 0.008 * Math.sin(t * 0.85);
        grp.rotation.x = 0.007 * Math.sin(t * 1.05 + 1.2);
      }
    }

    // Smart GPS/IoT seal pulsing coral ↔ cyan telemetry heartbeat
    const { sealLed, sealHalo } = assets.materials;
    if (reducedMotion) {
      sealLed.color.copy(assets.colorCoral);
      sealLed.emissive.copy(assets.colorCoral);
      sealLed.emissiveIntensity = 2.0;
      sealHalo.color.copy(assets.colorCoral);
      sealHalo.opacity = 0.65;
      if (sealHaloRef.current) sealHaloRef.current.scale.setScalar(0.11);
    } else {
      const pulse = 0.5 + 0.5 * Math.sin(t * 3.4);
      const blend = 0.5 + 0.5 * Math.sin(t * 1.15);
      assets.colorWork.copy(assets.colorCoral).lerp(assets.colorCyan, blend);
      sealLed.color.copy(assets.colorWork);
      sealLed.emissive.copy(assets.colorWork);
      sealLed.emissiveIntensity = 1.4 + 2.0 * pulse * pulse;
      sealHalo.color.copy(assets.colorWork);
      sealHalo.opacity = 0.35 + 0.55 * pulse;
      if (sealHaloRef.current) {
        const sc = 0.09 + 0.055 * pulse;
        sealHaloRef.current.scale.set(sc, sc, 1);
      }
    }
  });

  const { materials: m, geometries: g } = assets;
  const hx = L / 2;
  const hy = H / 2;
  const hz = W / 2;

  const posts: [number, number][] = [
    [hx, hz],
    [hx, -hz],
    [-hx, hz],
    [-hx, -hz],
  ];
  const castings: [number, number, number][] = [];
  posts.forEach(([x, z]) => {
    castings.push([x, hy, z], [x, -hy, z]);
  });
  const barZ = [-0.31, -0.11, 0.11, 0.31];
  const PODIUM_Y = -hy - 0.28;

  return (
    <group>
      <group ref={floatRef}>
        <group position={[0, 0, 0]}>
          {/* Corrugated 40ft High-Cube Corten steel body */}
          <mesh geometry={g.body} material={assets.bodyMaterials} />

          {/* Corner structural posts */}
          {posts.map(([x, z]) => (
            <mesh key={`p${x}${z}`} geometry={g.box} material={m.frame} position={[x, 0, z]} scale={[FRAME, H, FRAME]} />
          ))}

          {/* Top & bottom longitudinal side rails */}
          {[hy, -hy].flatMap((y) =>
            [hz, -hz].map((z) => (
              <mesh
                key={`r${y}${z}`}
                geometry={g.box}
                material={m.frame}
                position={[0, y - Math.sign(y) * 0.022, z]}
                scale={[L, y < 0 ? 0.085 : 0.052, FRAME * 0.92]}
              />
            )),
          )}

          {/* End header & sill cross-rails */}
          {[hy, -hy].flatMap((y) =>
            [hx, -hx].map((x) => (
              <mesh
                key={`e${y}${x}`}
                geometry={g.box}
                material={m.frame}
                position={[x, y - Math.sign(y) * 0.03, 0]}
                scale={[FRAME * 0.92, 0.082, W]}
              />
            )),
          )}

          {/* Bottom structural cross-members */}
          {[-1.5, -0.95, -0.35, 0.35, 0.95, 1.5].map((x) => (
            <mesh key={`c${x}`} geometry={g.box} material={m.casting} position={[x, -hy - 0.012, 0]} scale={[0.048, 0.03, W - 0.04]} />
          ))}

          {/* Technological forklift pockets recessed into lower side rails (both sides) */}
          {[hz + 0.004, -hz - 0.004].flatMap((z) =>
            [-0.65, 0.65].map((px) => (
              <group key={`fp${z}${px}`} position={[px, -hy + 0.026, z]}>
                {/* Reinforced outer pocket collar */}
                <mesh geometry={g.box} material={m.casting} scale={[0.29, 0.068, 0.028]} />
                {/* Dark recessed fork tunnel opening */}
                <mesh
                  geometry={g.box}
                  material={m.slotDark}
                  position={[0, 0, Math.sign(z) * 0.009]}
                  scale={[0.23, 0.044, 0.016]}
                />
              </group>
            )),
          )}

          {/* Ventilation louver grilles near upper corners on both sides */}
          {[hz - 0.006, -hz + 0.006].flatMap((z) =>
            [-1.58, 1.58].map((vx) => {
              const s = Math.sign(z);
              return (
                <group key={`vt${z}${vx}`} position={[vx, hy - 0.135, z]}>
                  <mesh geometry={g.box} material={m.vent} scale={[0.16, 0.075, 0.024]} />
                  {[-0.018, 0, 0.018].map((ly) => (
                    <mesh
                      key={`vl${ly}`}
                      geometry={g.box}
                      material={m.slotDark}
                      position={[0, ly, s * 0.011]}
                      scale={[0.125, 0.008, 0.008]}
                    />
                  ))}
                </group>
              );
            }),
          )}

          {/* 8 Realistic ISO 1161 Corner Castings with visible recessed twist-lock apertures */}
          {castings.map(([x, y, z]) => {
            const sx = Math.sign(x);
            const sy = Math.sign(y);
            const sz = Math.sign(z);
            const cy = y - sy * 0.044;
            return (
              <group key={`k${x}${y}${z}`} position={[x, cy, z]}>
                <mesh geometry={g.box} material={m.casting} scale={[0.106, 0.094, 0.106]} />
                {/* Side oval twist-lock slot */}
                <mesh geometry={g.box} material={m.slotDark} position={[0, 0, sz * 0.052]} scale={[0.046, 0.028, 0.008]} />
                {/* End stadium twist-lock slot */}
                <mesh geometry={g.box} material={m.slotDark} position={[sx * 0.052, 0, 0]} scale={[0.008, 0.028, 0.046]} />
                {/* Top/bottom twist-lock socket */}
                <mesh geometry={g.box} material={m.slotDark} position={[0, sy * 0.046, 0]} scale={[0.052, 0.008, 0.036]} />
              </group>
            );
          })}

          {/* Door end (+X): 4 vertical galvanized locking rods, cam keepers, guide brackets & lever handles */}
          {barZ.map((z) => (
            <group key={`b${z}`} position={[hx + 0.022, 0, z]}>
              <mesh geometry={g.bar} material={m.bar} />
              {/* Top & bottom cam keepers */}
              <mesh geometry={g.box} material={m.bar} position={[0, hy - 0.078, 0]} scale={[0.032, 0.036, 0.042]} />
              <mesh geometry={g.box} material={m.bar} position={[0, -hy + 0.078, 0]} scale={[0.032, 0.036, 0.042]} />
              {/* Intermediate guide clamping brackets */}
              {[0.22, -0.22].map((gy) => (
                <mesh key={`gb${gy}`} geometry={g.box} material={m.casting} position={[-0.005, gy, 0]} scale={[0.022, 0.026, 0.034]} />
              ))}
              {/* Hinged lever handle & catch */}
              <mesh
                geometry={g.box}
                material={m.bar}
                position={[0.014, -0.08, z > 0 ? -0.042 : 0.042]}
                scale={[0.015, 0.018, 0.095]}
              />
            </group>
          ))}

          {/* 8 forged door hinges (4 per side) */}
          {[-0.33, -0.11, 0.11, 0.33].map((y) =>
            [hz - 0.028, -hz + 0.028].map((z) => (
              <mesh
                key={`h${y}${z}`}
                geometry={g.box}
                material={m.casting}
                position={[hx + 0.014, y, z]}
                scale={[0.028, 0.042, 0.026]}
              />
            )),
          )}

          {/* Smart GPS / IoT Telemetry Seal mounted on right door (+X, z > 0) */}
          <group position={[hx + 0.036, -0.075, 0.19]}>
            {/* Anodized smart-seal enclosure */}
            <mesh geometry={g.box} material={m.sealBody} scale={[0.034, 0.105, 0.068]} />
            {/* Metallic faceplate bezel */}
            <mesh geometry={g.box} material={m.bar} position={[0.016, 0.012, 0]} scale={[0.006, 0.065, 0.052]} />
            {/* Steel locking shackle linking to door handle */}
            <mesh geometry={g.box} material={m.bar} position={[-0.006, 0.064, -0.015]} scale={[0.012, 0.036, 0.032]} />
            {/* Compact GPS/LTE stub antenna */}
            <mesh geometry={g.antenna} material={m.sealBody} position={[0, 0.08, 0.02]} />
            {/* Pulsing coral/cyan telemetry LED diode */}
            <mesh geometry={g.diode} material={m.sealLed} position={[0.02, -0.022, 0.012]} />
            {/* Soft additive glow halo around telemetry diode */}
            <mesh
              ref={sealHaloRef}
              geometry={g.plane}
              material={m.sealHalo}
              position={[0.026, -0.022, 0.012]}
              rotation-y={Math.PI / 2}
              scale={[0.11, 0.11, 1]}
              renderOrder={4}
            />
          </group>
        </group>
      </group>

      {/* ==================== TECHNICAL BERTH PODIUM ==================== */}
      <mesh
        geometry={g.plane}
        material={m.shadow}
        rotation-x={-Math.PI / 2}
        position={[0, PODIUM_Y + 0.032, 0]}
        scale={[L * 1.16, W * 2.25, 1]}
      />
      <mesh geometry={g.box} material={m.podium} position={[0, PODIUM_Y, 0]} scale={[L + 0.72, 0.06, W + 0.72]} />
      <mesh geometry={g.box} material={m.podiumEdge} position={[0, PODIUM_Y - 0.06, 0]} scale={[L + 0.86, 0.06, W + 0.86]} />

      {/* Twist-lock deck alignment pins under the 4 container corners */}
      {posts.map(([x, z]) => (
        <mesh key={`pin${x}${z}`} geometry={g.box} material={m.bar} position={[x, PODIUM_Y + 0.045, z]} scale={[0.07, 0.032, 0.07]} />
      ))}

      {/* Coral clearance corner brackets */}
      {posts.map(([x, z]) => {
        const sx = Math.sign(x);
        const sz = Math.sign(z);
        const cx = x + sx * 0.14;
        const cz = z + sz * 0.14;
        return (
          <group key={`g${x}${z}`} position={[cx, PODIUM_Y + 0.036, cz]}>
            <mesh geometry={g.box} material={m.coral} position={[-sx * 0.13, 0, 0]} scale={[0.28, 0.012, 0.024]} />
            <mesh geometry={g.box} material={m.coral} position={[0, 0, -sz * 0.13]} scale={[0.024, 0.012, 0.28]} />
          </group>
        );
      })}
      {/* Centerline alignment ticks */}
      {[-1, 1].map((s) => (
        <mesh key={`t${s}`} geometry={g.box} material={m.coral} position={[s * (hx + 0.26), PODIUM_Y + 0.036, 0]} scale={[0.1, 0.012, 0.018]} />
      ))}
    </group>
  );
}

export default IsoContainer;
