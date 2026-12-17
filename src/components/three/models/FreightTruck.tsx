import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

export interface FreightTruckProps {
  reducedMotion: boolean;
  /** Render the standalone fallback road plane (HighwayAct passes false and owns the full wet highway). */
  showRoad?: boolean;
}

/* Scale: 1 unit ≈ 3.2 m. Truck travels toward +X; road scrolls toward −X. */
export const TRUCK_ROAD_SPEED = 2.4; // units / s (stylized ~80 km/h)

const WHEEL_R = 0.165;
const STEER_WHEEL_W = 0.105;
const DUAL_WHEEL_W = 0.138;
const TRACK = 0.345; // half track (wheel center Z)

const TRAILER_L = 4.28; // 13.6 m Euro mega-trailer
const TRAILER_H = 1.06;
const TRAILER_W = 0.82;
const TRAILER_Y0 = 0.39; // trailer floor height
const TRAILER_X0 = -3.14; // rear end (front bulkhead at ≈ +1.14)
const CAB_X0 = 1.24; // rear wall of cab
const FIFTH_WHEEL_X = 0.98;

/** Steer axle, drive axle (under fifth wheel), 3 trailer axles. */
const AXLES_X = [2.04, FIFTH_WHEEL_X, -2.08, -2.41, -2.74];

const LIVERY_W = 1024;
const LIVERY_H = 512;

const DISPLAY_FONT = '"Manrope Variable", "Manrope", system-ui, sans-serif';
const MONO_FONT = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace';

async function loadBrandFonts(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  try {
    await Promise.all([
      document.fonts.load(`800 120px ${DISPLAY_FONT}`, 'HAZAR LINE'),
      // Exact painted string → loads the latin-ext subset for "Ş" (U+015E)
      document.fonts.load(`600 32px ${MONO_FONT}`, 'CASPIAN MULTIMODAL LOGISTICS · AŞGABAT'),
      document.fonts.load(`700 28px ${MONO_FONT}`, 'HL-TR 4082 · TIR AŞGABAT TM'),
    ]);
  } catch {
    /* system font fallback */
  }
}

/* -------------------------------------------------------------------------- */
/*  Shaders: fallback road + volumetric headlight beams + road light pools    */
/* -------------------------------------------------------------------------- */

const ROAD_VERTEX = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ROAD_FRAGMENT = /* glsl */ `
  uniform float uOffset;
  uniform vec3 uAsphalt;
  uniform vec3 uAsphaltEdge;
  uniform vec3 uCoral;
  uniform vec3 uBlue;
  varying vec2 vPos;

  float band(float v, float center, float halfW) {
    float d = abs(v - center);
    float aa = fwidth(v) * 1.2;
    return 1.0 - smoothstep(halfW - aa, halfW + aa, d);
  }

  void main() {
    float x = vPos.x + uOffset;
    float y = vPos.y;
    vec3 col = mix(uAsphalt, uAsphaltEdge, smoothstep(0.4, 2.2, abs(y)));
    col += 0.015 * sin(x * 23.0 + y * 3.0) * sin(y * 41.0);
    float edges = band(y, 1.45, 0.025) + band(y, -1.45, 0.025);
    col = mix(col, uBlue, edges);
    float dash = step(fract(x * 0.42), 0.48);
    float lanes = (band(y, 0.62, 0.02) + band(y, -0.62, 0.02)) * dash;
    col = mix(col, uCoral, lanes * 0.95);
    vec2 c = vec2(vPos.x / 7.0, vPos.y / 3.0);
    float fade = 1.0 - smoothstep(0.35, 1.0, length(c));
    gl_FragColor = vec4(col, fade);
  }
`;

const BEAM_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uNearColor;
  uniform vec3 uFarColor;
  uniform vec3 uCoralTint;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    // Cylinder UV.y goes 1 at apex (headlamp lens) down to 0 at far open mouth
    float dist = 1.0 - vUv.y;
    float axial = pow(clamp(1.0 - dist, 0.0, 1.0), 1.85) * smoothstep(0.0, 0.09, dist);
    // Soft Fresnel edge attenuation so cone silhouette never looks polygonal
    float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float softEdge = pow(clamp(ndotv, 0.0, 1.0), 1.45);
    // Subtle atmospheric dust modulation
    float haze = 0.92 + 0.08 * sin(dist * 14.0 - uTime * 3.8 + vUv.x * 12.56);
    vec3 col = mix(uNearColor, uFarColor, smoothstep(0.0, 0.85, dist));
    col = mix(col, uCoralTint, 0.12 * smoothstep(0.35, 0.95, dist));
    float alpha = axial * softEdge * haze * 0.34;
    gl_FragColor = vec4(col, alpha);
  }
`;

const POOL_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const POOL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    // vUv.x: 0 near bumper → 1 far down road; vUv.y: 0.5 center of beam
    float x = vUv.x;
    float spread = mix(0.18, 0.48, x);
    float dy = (vUv.y - 0.5) / spread;
    float radial = exp(-dy * dy * 2.8);
    float along = smoothstep(0.0, 0.14, x) * pow(1.0 - x, 1.55);
    float alpha = radial * along * 0.38;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

/* -------------------------------------------------------------------------- */
/*  Sculpted procedural tractor geometries                                    */
/* -------------------------------------------------------------------------- */

function createCabGeometry(): THREE.ExtrudeGeometry {
  // Smooth aerodynamic Euro-cab profile (Volvo FH / Scania S silhouette)
  const s = new THREE.Shape();
  s.moveTo(0.0, 0.04);
  s.lineTo(0.48, 0.04);
  // Front steer wheel arch cutout
  s.quadraticCurveTo(0.54, 0.22, 0.78, 0.22);
  s.quadraticCurveTo(0.95, 0.21, 1.01, 0.05);
  // Sculpted lower aero bumper & nose
  s.lineTo(1.08, 0.05);
  s.quadraticCurveTo(1.14, 0.08, 1.14, 0.22);
  s.lineTo(1.13, 0.41);
  s.quadraticCurveTo(1.12, 0.48, 1.07, 0.52);
  // Gently curved raked windshield
  s.quadraticCurveTo(0.97, 0.76, 0.85, 0.99);
  s.quadraticCurveTo(0.8, 1.06, 0.68, 1.075);
  // Gently crowned aero roof
  s.quadraticCurveTo(0.36, 1.11, 0.04, 1.09);
  s.quadraticCurveTo(0.0, 1.08, 0.0, 1.02);
  s.lineTo(0.0, 0.04);

  const depth = 0.72;
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.026,
    bevelSegments: 5,
    curveSegments: 16,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

function createRoofFairingGeometry(): THREE.ExtrudeGeometry {
  // Curved aerodynamic roof spoiler bridging cab roof (y≈1.08) up to trailer roof (y≈1.16 in cab space)
  const s = new THREE.Shape();
  s.moveTo(-0.02, 1.06);
  s.lineTo(0.62, 1.055);
  s.quadraticCurveTo(0.32, 1.17, 0.02, 1.24);
  s.lineTo(-0.1, 1.24);
  s.lineTo(-0.06, 1.06);
  s.closePath();

  const depth = 0.72;
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 3,
    curveSegments: 14,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

function createFenderArchGeometry(radius: number, width: number): THREE.CylinderGeometry {
  // Curved mudguard arch wrapping the upper 135° of a wheel
  const geo = new THREE.CylinderGeometry(radius, radius, width, 18, 1, true, -Math.PI * 0.36, Math.PI * 0.72);
  geo.rotateX(Math.PI / 2);
  return geo;
}

/* -------------------------------------------------------------------------- */
/*  1024×512 PBR CanvasTextures (Side livery, bump/rough, rear doors, tread)  */
/* -------------------------------------------------------------------------- */

function paintTrailerLivery(ctx: CanvasRenderingContext2D, withText: boolean): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;

  // Satin metallic architectural white/silver base gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#F5F8FD');
  grad.addColorStop(0.45, '#E7EEF8');
  grad.addColorStop(0.86, '#D4DFEE');
  grad.addColorStop(1, '#BCCAD9');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Top & bottom extruded aluminum rail bands
  ctx.fillStyle = '#CBD6E6';
  ctx.fillRect(0, 0, w, 20);
  ctx.fillStyle = '#9FB3D9';
  ctx.fillRect(0, 20, w, 4);
  ctx.fillStyle = '#172E64';
  ctx.fillRect(0, h - 38, w, 38);

  // Subtle composite vertical panel seams (18 panels) + rivet rows
  const panels = 18;
  for (let i = 1; i < panels; i++) {
    const x = Math.round((w / panels) * i);
    ctx.fillStyle = 'rgba(10, 22, 51, 0.14)';
    ctx.fillRect(x, 22, 2, h - 60);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fillRect(x + 2, 22, 1.5, h - 60);
    // Tiny rivets along top & bottom seam
    ctx.fillStyle = 'rgba(23, 46, 100, 0.28)';
    ctx.fillRect(x - 4, 10, 3, 3);
    ctx.fillRect(x + 4, 10, 3, 3);
    ctx.fillRect(x - 4, h - 46, 3, 3);
    ctx.fillRect(x + 4, h - 46, 3, 3);
  }

  // Madar coral dynamic speed stripe & deep navy pinstripe
  ctx.fillStyle = '#FF6340';
  ctx.fillRect(0, h * 0.72, w, h * 0.068);
  ctx.fillStyle = '#172E64';
  ctx.fillRect(0, h * 0.805, w, h * 0.022);

  // Dynamic angled Madar coral & navy graphic slash toward front of trailer
  ctx.fillStyle = '#FF6340';
  ctx.beginPath();
  ctx.moveTo(w * 0.82, h * 0.72);
  ctx.lineTo(w * 0.91, 20);
  ctx.lineTo(w * 0.945, 20);
  ctx.lineTo(w * 0.855, h * 0.72);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#172E64';
  ctx.beginPath();
  ctx.moveTo(w * 0.865, h * 0.72);
  ctx.lineTo(w * 0.955, 20);
  ctx.lineTo(w * 0.972, 20);
  ctx.lineTo(w * 0.882, h * 0.72);
  ctx.closePath();
  ctx.fill();

  // Segmented ECE R104 reflective conspicuity tape along the bottom rail
  for (let x = 24; x < w - 24; x += 44) {
    ctx.fillStyle = x % 88 === 24 ? '#F8FAFC' : '#FF7B54';
    ctx.fillRect(x, h - 25, 28, 9);
  }

  if (!withText) return;

  // Brand mark (Madar-style architectural H + coral hub)
  const mx = w * 0.065;
  const my = h * 0.24;
  ctx.fillStyle = '#172E64';
  ctx.fillRect(mx, my, 20, 126);
  ctx.fillRect(mx + 68, my, 20, 126);
  ctx.fillRect(mx, my + 52, 88, 22);
  ctx.fillStyle = '#FF6340';
  ctx.beginPath();
  ctx.arc(mx + 112, my + 16, 15, 0, Math.PI * 2);
  ctx.fill();

  // Crisp typography (painted after fonts load)
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#0E214F';
  ctx.font = `800 116px ${DISPLAY_FONT}`;
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '9px';
  ctx.fillText('HAZAR LINE', mx + 152, my + 62);

  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '4px';
  ctx.font = `600 30px ${MONO_FONT}`;
  ctx.fillStyle = '#334B7A';
  ctx.fillText('CASPIAN MULTIMODAL LOGISTICS · AŞGABAT', mx + 156, my + 162);

  // Subtle technical fleet code near upper left
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '2px';
  ctx.font = `700 22px ${MONO_FONT}`;
  ctx.fillStyle = 'rgba(23, 46, 100, 0.55)';
  ctx.fillText('HL-TR 4082 · TIR', mx, h * 0.12);
}

function paintTrailerPbrMaps(): { bump: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const bump = document.createElement('canvas');
  bump.width = LIVERY_W;
  bump.height = LIVERY_H;
  const rough = document.createElement('canvas');
  rough.width = LIVERY_W;
  rough.height = LIVERY_H;

  const bctx = bump.getContext('2d');
  const rctx = rough.getContext('2d');
  if (bctx && rctx) {
    bctx.fillStyle = 'rgb(160,160,160)';
    bctx.fillRect(0, 0, LIVERY_W, LIVERY_H);
    rctx.fillStyle = 'rgb(105,105,105)';
    rctx.fillRect(0, 0, LIVERY_W, LIVERY_H);

    // Brushed satin panel sheen + vertical recessed panel seams
    const panels = 18;
    for (let i = 0; i < panels; i++) {
      const x = Math.round((LIVERY_W / panels) * i);
      const pw = Math.round(LIVERY_W / panels);
      const rv = 94 + ((i * 19) % 24);
      rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rctx.fillRect(x + 3, 24, pw - 5, LIVERY_H - 64);

      // Groove in bump, rougher inside groove
      bctx.fillStyle = 'rgb(65,65,65)';
      bctx.fillRect(x, 20, 3, LIVERY_H - 58);
      rctx.fillStyle = 'rgb(190,190,190)';
      rctx.fillRect(x, 20, 3, LIVERY_H - 58);
    }

    // Raised aluminum top & bottom rails
    bctx.fillStyle = 'rgb(225,225,225)';
    bctx.fillRect(0, 0, LIVERY_W, 20);
    bctx.fillRect(0, LIVERY_H - 38, LIVERY_W, 38);
    rctx.fillStyle = 'rgb(72,72,72)';
    rctx.fillRect(0, 0, LIVERY_W, 20);
    rctx.fillStyle = 'rgb(130,130,130)';
    rctx.fillRect(0, LIVERY_H - 38, LIVERY_W, 38);
  }
  return { bump, rough };
}

function paintRearDoors(ctx: CanvasRenderingContext2D, withText: boolean): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#E8EFF9');
  grad.addColorStop(1, '#C8D6E8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Dark rubber gasket perimeter & vertical center split
  ctx.strokeStyle = '#0A1633';
  ctx.lineWidth = 18;
  ctx.strokeRect(9, 9, w - 18, h - 18);
  ctx.fillStyle = '#0A1633';
  ctx.fillRect(w / 2 - 7, 0, 14, h);

  // ECE-70 reflective diagonal chevron hazard bands at lower half of rear doors
  ctx.save();
  ctx.beginPath();
  ctx.rect(28, h * 0.72, w - 56, h * 0.18);
  ctx.clip();
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(28, h * 0.72, w - 56, h * 0.18);
  ctx.fillStyle = '#FF6340';
  const stripeW = 46;
  for (let x = -h; x < w + h; x += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(x, h * 0.72);
    ctx.lineTo(x + stripeW, h * 0.72);
    ctx.lineTo(x + stripeW - 95, h * 0.9);
    ctx.lineTo(x - 95, h * 0.9);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Thin navy frame around chevron band
  ctx.strokeStyle = '#172E64';
  ctx.lineWidth = 4;
  ctx.strokeRect(28, h * 0.72, w - 56, h * 0.18);

  // Top coral outline band
  ctx.fillStyle = '#FF6340';
  ctx.fillRect(28, 28, w - 56, 14);

  // Blue TIR plate badge on lower-left door
  ctx.fillStyle = '#172E64';
  ctx.fillRect(52, h * 0.54, 150, 62);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 4;
  ctx.strokeRect(58, h * 0.54 + 6, 138, 50);

  if (!withText) return;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 34px ${MONO_FONT}`;
  ctx.fillText('TIR', 127, h * 0.54 + 33);

  ctx.fillStyle = '#172E64';
  ctx.font = `800 66px ${DISPLAY_FONT}`;
  ctx.fillText('HAZAR LINE', w / 2, h * 0.24);
  ctx.font = `600 26px ${MONO_FONT}`;
  ctx.fillStyle = '#3B5282';
  ctx.fillText('AŞGABAT · TM', w / 2, h * 0.38);
  ctx.textAlign = 'left';
}

function paintTireTreadMaps(): { bump: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const w = 256;
  const h = 128;
  const bump = document.createElement('canvas');
  bump.width = w;
  bump.height = h;
  const rough = document.createElement('canvas');
  rough.width = w;
  rough.height = h;
  const bctx = bump.getContext('2d');
  const rctx = rough.getContext('2d');
  if (bctx && rctx) {
    bctx.fillStyle = 'rgb(210,210,210)';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = 'rgb(225,225,225)';
    rctx.fillRect(0, 0, w, h);

    // 4 circumferential water channels
    const channels = [26, 52, 76, 102];
    bctx.fillStyle = 'rgb(45,45,45)';
    rctx.fillStyle = 'rgb(175,175,175)';
    channels.forEach((y) => {
      bctx.fillRect(0, y, w, 6);
      rctx.fillRect(0, y, w, 6);
    });
    // Cross-sipes / tread lugs
    bctx.strokeStyle = 'rgb(60,60,60)';
    bctx.lineWidth = 3;
    for (let x = 0; x < w; x += 12) {
      bctx.beginPath();
      bctx.moveTo(x, 0);
      bctx.lineTo(x + 6, h);
      bctx.stroke();
    }
  }
  return { bump, rough };
}

function toTexture(canvas: HTMLCanvasElement, srgb: boolean, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.needsUpdate = true;
  return t;
}

/* -------------------------------------------------------------------------- */
/*  FreightTruck component                                                    */
/* -------------------------------------------------------------------------- */

export function FreightTruck({ reducedMotion, showRoad = true }: FreightTruckProps) {
  const wheelRefs = useRef<(THREE.Group | null)[]>([]);
  const cabRef = useRef<THREE.Group>(null);
  const trailerRef = useRef<THREE.Group>(null);
  const poolsRef = useRef<THREE.Group>(null);
  const offsetRef = useRef(0);
  const timeRef = useRef(0);
  const invalidate = useThree((s) => s.invalidate);

  const assets = useMemo(() => {
    const liveryCanvas = document.createElement('canvas');
    liveryCanvas.width = LIVERY_W;
    liveryCanvas.height = LIVERY_H;
    const lctx = liveryCanvas.getContext('2d');
    if (lctx) paintTrailerLivery(lctx, false);

    const rearCanvas = document.createElement('canvas');
    rearCanvas.width = LIVERY_W;
    rearCanvas.height = LIVERY_H;
    const rctx = rearCanvas.getContext('2d');
    if (rctx) paintRearDoors(rctx, false);

    const sidePbr = paintTrailerPbrMaps();
    const treadPbr = paintTireTreadMaps();

    // Soft under-truck contact shadow
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 256;
    shadowCanvas.height = 128;
    const shctx = shadowCanvas.getContext('2d');
    if (shctx) {
      const rg = shctx.createRadialGradient(128, 64, 18, 128, 64, 124);
      rg.addColorStop(0, 'rgba(255,255,255,0.95)');
      rg.addColorStop(0.55, 'rgba(255,255,255,0.55)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      shctx.fillStyle = rg;
      shctx.fillRect(0, 0, 256, 128);
    }

    const textures = {
      livery: toTexture(liveryCanvas, true),
      rear: toTexture(rearCanvas, true),
      sideBump: toTexture(sidePbr.bump, false),
      sideRough: toTexture(sidePbr.rough, false),
      treadBump: toTexture(treadPbr.bump, false, true),
      treadRough: toTexture(treadPbr.rough, false, true),
      shadow: toTexture(shadowCanvas, false),
    };
    textures.treadBump.repeat.set(3, 1);
    textures.treadRough.repeat.set(3, 1);

    const whiteBody = new THREE.MeshPhysicalMaterial({
      color: '#E8EEF7',
      roughness: 0.32,
      metalness: 0.14,
      clearcoat: 0.55,
      clearcoatRoughness: 0.22,
    });
    const sideMat = new THREE.MeshPhysicalMaterial({
      map: textures.livery,
      bumpMap: textures.sideBump,
      bumpScale: 0.012,
      roughnessMap: textures.sideRough,
      roughness: 0.48,
      metalness: 0.16,
      clearcoat: 0.5,
      clearcoatRoughness: 0.24,
    });
    const rearMat = new THREE.MeshPhysicalMaterial({
      map: textures.rear,
      roughness: 0.44,
      metalness: 0.18,
      clearcoat: 0.4,
      clearcoatRoughness: 0.28,
    });

    const materials = {
      white: whiteBody,
      side: sideMat,
      rear: rearMat,
      cab: new THREE.MeshPhysicalMaterial({
        color: '#172E64',
        roughness: 0.22,
        metalness: 0.52,
        clearcoat: 0.92,
        clearcoatRoughness: 0.12,
      }),
      cabTrim: new THREE.MeshStandardMaterial({ color: '#0C1A3B', roughness: 0.42, metalness: 0.5 }),
      glass: new THREE.MeshPhysicalMaterial({
        color: '#071126',
        roughness: 0.05,
        metalness: 0.2,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        reflectivity: 1.0,
      }),
      chrome: new THREE.MeshStandardMaterial({ color: '#D6E2F5', roughness: 0.14, metalness: 0.96 }),
      steel: new THREE.MeshStandardMaterial({ color: '#9FB3D9', roughness: 0.26, metalness: 0.86 }),
      aluminum: new THREE.MeshStandardMaterial({ color: '#B7C8E4', roughness: 0.3, metalness: 0.82 }),
      chassis: new THREE.MeshStandardMaterial({ color: '#1F3464', roughness: 0.48, metalness: 0.65 }),
      dark: new THREE.MeshStandardMaterial({ color: '#091228', roughness: 0.68, metalness: 0.35 }),
      tire: new THREE.MeshStandardMaterial({
        color: '#0A1020',
        bumpMap: textures.treadBump,
        bumpScale: 0.015,
        roughnessMap: textures.treadRough,
        roughness: 0.88,
        metalness: 0.04,
      }),
      rim: new THREE.MeshStandardMaterial({ color: '#8CA3CC', roughness: 0.22, metalness: 0.88 }),
      coralDrl: new THREE.MeshStandardMaterial({
        color: '#FF6340',
        emissive: '#FF6340',
        emissiveIntensity: 2.2,
        toneMapped: false,
      }),
      headlamp: new THREE.MeshStandardMaterial({
        color: '#F0F7FF',
        emissive: '#CFE6FF',
        emissiveIntensity: 2.6,
        toneMapped: false,
      }),
      amber: new THREE.MeshStandardMaterial({
        color: '#FFB44C',
        emissive: '#FF9E2C',
        emissiveIntensity: 1.9,
        toneMapped: false,
      }),
      tailRed: new THREE.MeshStandardMaterial({
        color: '#FF382E',
        emissive: '#FF3326',
        emissiveIntensity: 2.1,
        toneMapped: false,
      }),
      statusCyan: new THREE.MeshStandardMaterial({
        color: '#38BDF8',
        emissive: '#38BDF8',
        emissiveIntensity: 1.8,
        toneMapped: false,
      }),
      shadow: new THREE.MeshBasicMaterial({
        color: '#020612',
        alphaMap: textures.shadow,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    };

    const roadMaterial = new THREE.ShaderMaterial({
      vertexShader: ROAD_VERTEX,
      fragmentShader: ROAD_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uOffset: { value: 0 },
        uAsphalt: { value: new THREE.Color('#13265A') },
        uAsphaltEdge: { value: new THREE.Color('#0A1633') },
        uCoral: { value: new THREE.Color('#FF6340') },
        uBlue: { value: new THREE.Color('#3B66B8') },
      },
    });

    const beamMaterial = new THREE.ShaderMaterial({
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uNearColor: { value: new THREE.Color('#E8F4FF') },
        uFarColor: { value: new THREE.Color('#8AB8FF') },
        uCoralTint: { value: new THREE.Color('#FF7A59') },
        uTime: { value: 0 },
      },
    });

    const poolMaterial = new THREE.ShaderMaterial({
      vertexShader: POOL_VERTEX,
      fragmentShader: POOL_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color('#B8D4FF') },
      },
    });

    // Open-ended cone oriented along +X from apex (0) to far end (+4.5)
    const beamCone = new THREE.CylinderGeometry(0.055, 0.78, 4.5, 28, 1, true);
    beamCone.translate(0, -2.25, 0);
    beamCone.rotateZ(Math.PI / 2);

    const geometries = {
      cab: createCabGeometry(),
      fairing: createRoofFairingGeometry(),
      steerArch: createFenderArchGeometry(WHEEL_R + 0.048, STEER_WHEEL_W + 0.055),
      driveArch: createFenderArchGeometry(WHEEL_R + 0.045, DUAL_WHEEL_W + 0.055),
      box: new THREE.BoxGeometry(1, 1, 1),
      trailer: new THREE.BoxGeometry(TRAILER_L, TRAILER_H, TRAILER_W),
      steerTire: new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, STEER_WHEEL_W, 28),
      dualTire: new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, DUAL_WHEEL_W, 28),
      tireShoulder: new THREE.TorusGeometry(WHEEL_R - 0.028, 0.028, 8, 24),
      steerRim: new THREE.CylinderGeometry(WHEEL_R * 0.63, WHEEL_R * 0.63, STEER_WHEEL_W + 0.01, 16),
      dualRim: new THREE.CylinderGeometry(WHEEL_R * 0.63, WHEEL_R * 0.63, DUAL_WHEEL_W + 0.01, 16),
      hub: new THREE.CylinderGeometry(WHEEL_R * 0.25, WHEEL_R * 0.28, DUAL_WHEEL_W + 0.028, 12),
      lug: new THREE.CylinderGeometry(0.0085, 0.0085, 0.012, 6),
      tank: new THREE.CylinderGeometry(0.105, 0.105, 0.46, 20),
      tankCap: new THREE.SphereGeometry(0.105, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      exhaust: new THREE.CylinderGeometry(0.023, 0.023, 0.96, 14),
      exhaustTip: new THREE.CylinderGeometry(0.025, 0.023, 0.14, 14),
      rod: new THREE.CylinderGeometry(0.0085, 0.0085, TRAILER_H - 0.1, 10),
      fifthWheel: new THREE.CylinderGeometry(0.19, 0.21, 0.036, 20),
      beamCone,
      poolPlane: new THREE.PlaneGeometry(4.4, 1.35, 1, 1),
      shadowPlane: new THREE.PlaneGeometry(6.2, 1.85, 1, 1),
      road: new THREE.PlaneGeometry(14, 6, 1, 1),
    };

    // Box face order: +X (front bulkhead), −X (rear doors), +Y (roof), −Y (underfloor), +Z, −Z (sides)
    const trailerMaterials = [whiteBody, rearMat, whiteBody, materials.dark, sideMat, sideMat];

    return {
      liveryCanvas,
      rearCanvas,
      textures,
      materials,
      roadMaterial,
      beamMaterial,
      poolMaterial,
      geometries,
      trailerMaterials,
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadBrandFonts().then(() => {
      if (cancelled) return;
      const lctx = assets.liveryCanvas.getContext('2d');
      if (lctx) {
        paintTrailerLivery(lctx, true);
        assets.textures.livery.needsUpdate = true;
      }
      const rctx = assets.rearCanvas.getContext('2d');
      if (rctx) {
        paintRearDoors(rctx, true);
        assets.textures.rear.needsUpdate = true;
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
      assets.roadMaterial.dispose();
      assets.beamMaterial.dispose();
      assets.poolMaterial.dispose();
      Object.values(assets.geometries).forEach((g) => g.dispose());
    },
    [assets],
  );

  const cabY = 0.295;

  useFrame((_, delta) => {
    if (reducedMotion) {
      if (cabRef.current) {
        cabRef.current.position.y = cabY;
        cabRef.current.rotation.set(0, 0, 0);
      }
      if (trailerRef.current) {
        trailerRef.current.position.y = 0;
        trailerRef.current.rotation.set(0, 0, 0);
      }
      if (poolsRef.current) poolsRef.current.position.x = 0;
      return;
    }

    const dt = Math.min(delta, 0.1);
    timeRef.current += dt;
    offsetRef.current = (offsetRef.current + TRUCK_ROAD_SPEED * dt) % 1000;
    const t = timeRef.current;

    if (showRoad) {
      assets.roadMaterial.uniforms.uOffset.value = offsetRef.current;
    }
    assets.beamMaterial.uniforms.uTime.value = t;

    // Wheels roll toward +X → negative rotation about Z, ω = v / r
    const angle = -offsetRef.current / WHEEL_R;
    for (let i = 0; i < wheelRefs.current.length; i++) {
      const w = wheelRefs.current[i];
      if (w) w.rotation.z = angle;
    }

    // Realistic road-surface air-suspension micro-bounce (±0.008 Y, ±0.003 pitch)
    const cabBounceY = 0.0052 * Math.sin(t * 8.2) + 0.0024 * Math.sin(t * 13.7);
    const cabPitch = 0.0026 * Math.sin(t * 6.8);
    const cabRoll = 0.0016 * Math.sin(t * 4.9);
    if (cabRef.current) {
      cabRef.current.position.y = cabY + cabBounceY;
      cabRef.current.rotation.z = cabPitch;
      cabRef.current.rotation.x = cabRoll;
    }
    if (trailerRef.current) {
      trailerRef.current.position.y = 0.004 * Math.sin(t * 5.6 - 0.75) + 0.0018 * Math.sin(t * 11.1);
      trailerRef.current.rotation.z = 0.0019 * Math.sin(t * 5.1 - 0.55);
      trailerRef.current.rotation.x = 0.0012 * Math.sin(t * 4.3 - 0.4);
    }
    if (poolsRef.current) {
      poolsRef.current.position.x = cabPitch * 10.0;
    }
  });

  const { materials: m, geometries: g } = assets;
  const trailerCX = TRAILER_X0 + TRAILER_L / 2;
  const trailerCY = TRAILER_Y0 + TRAILER_H / 2;
  const trailerFrontX = TRAILER_X0 + TRAILER_L;

  // Panoramic windshield geometry alignment along raked face (1.07, 0.52) → (0.85, 0.99)
  const wsA = new THREE.Vector2(1.07, 0.53);
  const wsB = new THREE.Vector2(0.855, 0.985);
  const wsMid = wsA.clone().add(wsB).multiplyScalar(0.5);
  const wsLen = wsA.distanceTo(wsB);
  const wsAngle = Math.atan2(wsB.y - wsA.y, wsB.x - wsA.x) - Math.PI / 2;

  const lugAngles = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (i * Math.PI) / 4);
  const sideMarkerXs = [-2.9, -2.05, -1.2, -0.35, 0.5, 1.0];

  return (
    <group position-x={0.35}>
      {/* Optional standalone highway plane */}
      {showRoad && (
        <mesh
          geometry={g.road}
          material={assets.roadMaterial}
          rotation-x={-Math.PI / 2}
          position={[0, 0.001, 0]}
          renderOrder={-2}
        />
      )}

      {/* Grounded contact shadow under chassis */}
      <mesh
        geometry={g.shadowPlane}
        material={m.shadow}
        rotation-x={-Math.PI / 2}
        position={[-0.38, 0.007, 0]}
        renderOrder={-1}
      />

      {/* Wet-road headlight projection pools ahead of tractor */}
      <group ref={poolsRef}>
        {[0.32, -0.32].map((z) => (
          <mesh
            key={`pool${z}`}
            geometry={g.poolPlane}
            material={assets.poolMaterial}
            rotation-x={-Math.PI / 2}
            position={[CAB_X0 + 3.35, 0.012, z]}
            renderOrder={2}
          />
        ))}
      </group>

      {/* ==================== SEMI-TRAILER (with suspension) ==================== */}
      <group ref={trailerRef}>
        {/* Main insulated composite cargo box */}
        <mesh geometry={g.trailer} material={assets.trailerMaterials} position={[trailerCX, trailerCY, 0]} />

        {/* Extruded aluminum roof cap & top corner trim rails */}
        <mesh
          geometry={g.box}
          material={m.aluminum}
          position={[trailerCX, TRAILER_Y0 + TRAILER_H + 0.01, 0]}
          scale={[TRAILER_L + 0.02, 0.02, TRAILER_W + 0.02]}
        />
        {[TRAILER_W / 2 + 0.004, -TRAILER_W / 2 - 0.004].map((z) => (
          <group key={`trails${z}`}>
            <mesh geometry={g.box} material={m.chassis} position={[trailerCX, TRAILER_Y0 - 0.02, z]} scale={[TRAILER_L + 0.01, 0.055, 0.026]} />
            {/* Amber lower side-marker LEDs along trailer skirt */}
            {sideMarkerXs.map((mx) => (
              <mesh
                key={`sm${mx}`}
                geometry={g.box}
                material={m.amber}
                position={[mx, TRAILER_Y0 - 0.022, z + Math.sign(z) * 0.014]}
                scale={[0.048, 0.014, 0.008]}
              />
            ))}
          </group>
        ))}

        {/* Front-mounted Thermo-King style refrigerated / climate unit */}
        <group position={[trailerFrontX + 0.06, TRAILER_Y0 + TRAILER_H - 0.25, 0]}>
          <mesh geometry={g.box} material={m.white} scale={[0.12, 0.44, 0.56]} />
          {/* Tapered upper aerodynamic cap */}
          <mesh geometry={g.box} material={m.aluminum} position={[-0.01, 0.23, 0]} scale={[0.11, 0.04, 0.52]} />
          {/* Dark intake louver grille */}
          <mesh geometry={g.box} material={m.dark} position={[0.062, 0.02, 0]} scale={[0.012, 0.28, 0.42]} />
          {[-0.08, -0.02, 0.04, 0.1].map((ly) => (
            <mesh key={`rl${ly}`} geometry={g.box} material={m.steel} position={[0.068, ly, 0]} scale={[0.008, 0.01, 0.4]} />
          ))}
          {/* Live reefer telemetry status LED */}
          <mesh geometry={g.box} material={m.statusCyan} position={[0.064, 0.17, 0.21]} scale={[0.012, 0.022, 0.022]} />
        </group>

        {/* Longitudinal trailer chassis I-beams */}
        {[0.23, -0.23].map((z) => (
          <mesh key={`tc${z}`} geometry={g.box} material={m.dark} position={[trailerCX + 0.06, TRAILER_Y0 - 0.075, z]} scale={[TRAILER_L - 0.22, 0.085, 0.055]} />
        ))}

        {/* Retracted landing gear with diagonal struts & sand shoes */}
        {[0.28, -0.28].map((z) => (
          <group key={`lg${z}`} position={[0.26, TRAILER_Y0 - 0.145, z]}>
            <mesh geometry={g.box} material={m.steel} scale={[0.045, 0.21, 0.045]} />
            <mesh geometry={g.box} material={m.dark} position={[0, -0.11, 0]} scale={[0.09, 0.022, 0.07]} />
            <mesh geometry={g.box} material={m.chassis} position={[-0.09, 0.03, 0]} rotation-z={-0.65} scale={[0.022, 0.18, 0.022]} />
          </group>
        ))}

        {/* Aluminum lateral underrun protection bars (dual horizontal rails + brackets) */}
        {[TRAILER_W / 2 - 0.018, -TRAILER_W / 2 + 0.018].map((z) => (
          <group key={`sg${z}`}>
            <mesh geometry={g.box} material={m.aluminum} position={[-0.78, TRAILER_Y0 - 0.115, z]} scale={[1.88, 0.028, 0.018]} />
            <mesh geometry={g.box} material={m.aluminum} position={[-0.78, TRAILER_Y0 - 0.175, z]} scale={[1.88, 0.028, 0.018]} />
            {[-1.5, -0.78, -0.06].map((bx) => (
              <mesh key={`sb${bx}`} geometry={g.box} material={m.chassis} position={[bx, TRAILER_Y0 - 0.12, z - Math.sign(z) * 0.02]} scale={[0.025, 0.15, 0.02]} />
            ))}
          </group>
        ))}

        {/* Under-trailer pallet / tool box */}
        <mesh geometry={g.box} material={m.cabTrim} position={[-1.08, TRAILER_Y0 - 0.13, 0]} scale={[0.72, 0.15, 0.56]} />

        {/* Rear barn doors: 4 chrome locking rods, cam keepers, handles & dock bumpers */}
        {[-0.25, -0.09, 0.09, 0.25].map((z) => (
          <group key={`rb${z}`} position={[TRAILER_X0 - 0.016, trailerCY, z]}>
            <mesh geometry={g.rod} material={m.chrome} />
            <mesh geometry={g.box} material={m.steel} position={[0, TRAILER_H / 2 - 0.06, 0]} scale={[0.022, 0.03, 0.03]} />
            <mesh geometry={g.box} material={m.steel} position={[0, -TRAILER_H / 2 + 0.06, 0]} scale={[0.022, 0.03, 0.03]} />
            <mesh geometry={g.box} material={m.chrome} position={[-0.012, -0.1, z > 0 ? -0.035 : 0.035]} scale={[0.012, 0.016, 0.075]} />
          </group>
        ))}

        {/* Rear steel underrun bumper + LED brake/tail-light clusters + upper clearance lights */}
        <mesh geometry={g.box} material={m.aluminum} position={[TRAILER_X0 + 0.02, 0.21, 0]} scale={[0.045, 0.055, TRAILER_W - 0.04]} />
        {[0.3, -0.3].map((z) => (
          <group key={`tl${z}`} position={[TRAILER_X0 - 0.008, TRAILER_Y0 - 0.065, z]}>
            <mesh geometry={g.box} material={m.dark} scale={[0.024, 0.062, 0.18]} />
            <mesh geometry={g.box} material={m.tailRed} position={[-0.008, 0, -Math.sign(z) * 0.02]} scale={[0.012, 0.036, 0.11]} />
            <mesh geometry={g.box} material={m.amber} position={[-0.008, 0, Math.sign(z) * 0.06]} scale={[0.012, 0.036, 0.035]} />
          </group>
        ))}
        {/* Upper red LED outline markers */}
        {[TRAILER_W / 2 - 0.05, -TRAILER_W / 2 + 0.05].map((z) => (
          <mesh key={`utl${z}`} geometry={g.box} material={m.tailRed} position={[TRAILER_X0 - 0.008, TRAILER_Y0 + TRAILER_H - 0.028, z]} scale={[0.016, 0.024, 0.05]} />
        ))}
      </group>

      {/* ==================== TRACTOR CHASSIS & HARDWARE ==================== */}
      {/* Main tractor frame rails + catwalk deck */}
      {[0.205, -0.205].map((z) => (
        <mesh key={`cf${z}`} geometry={g.box} material={m.dark} position={[1.56, 0.245, z]} scale={[1.64, 0.095, 0.058]} />
      ))}
      <mesh geometry={g.box} material={m.steel} position={[1.15, 0.305, 0]} scale={[0.38, 0.016, 0.48]} />

      {/* Fifth-wheel coupling plate + saddle brackets */}
      <mesh geometry={g.fifthWheel} material={m.steel} position={[FIFTH_WHEEL_X, 0.325, 0]} />
      <mesh geometry={g.box} material={m.dark} position={[FIFTH_WHEEL_X, 0.3, 0]} scale={[0.24, 0.04, 0.34]} />

      {/* Twin cylindrical aluminum fuel tanks with domed end caps & 3 chrome mounting straps */}
      {[0.325, -0.325].map((z) => (
        <group key={`ft${z}`} position={[1.5, 0.215, z]}>
          <mesh geometry={g.tank} material={m.aluminum} rotation-z={Math.PI / 2} />
          <mesh geometry={g.tankCap} material={m.aluminum} position={[0.23, 0, 0]} rotation-z={-Math.PI / 2} />
          <mesh geometry={g.tankCap} material={m.aluminum} position={[-0.23, 0, 0]} rotation-z={Math.PI / 2} />
          {/* 3 metallic mounting straps */}
          {[-0.14, 0, 0.14].map((sx) => (
            <mesh key={`st${sx}`} geometry={g.tank} material={m.chrome} position={[sx, 0, 0]} rotation-z={Math.PI / 2} scale={[1.04, 0.045, 1.04]} />
          ))}
        </group>
      ))}

      {/* Twin vertical chrome exhaust stacks behind cab with perforated heat shields & turnout tips */}
      {[0.31, -0.31].map((z) => (
        <group key={`ex${z}`} position={[CAB_X0 - 0.05, 0.85, z]}>
          <mesh geometry={g.exhaust} material={m.chrome} />
          {/* Dark/metallic heat shield collar */}
          <mesh geometry={g.exhaust} material={m.chassis} position={[0, -0.08, 0]} scale={[1.38, 0.52, 1.38]} />
          {/* Angled turnout tip */}
          <mesh
            geometry={g.exhaustTip}
            material={m.chrome}
            position={[-0.02, 0.51, Math.sign(z) * 0.015]}
            rotation-x={Math.sign(z) * 0.32}
            rotation-z={0.22}
          />
        </group>
      ))}

      {/* Tractor air/electrical suzie coil lines behind cab */}
      {[0.08, -0.08].map((z, i) => (
        <mesh
          key={`sz${z}`}
          geometry={g.box}
          material={i === 0 ? m.coralDrl : m.chassis}
          position={[CAB_X0 - 0.06, 0.62, z]}
          rotation-z={0.28}
          scale={[0.016, 0.36, 0.016]}
        />
      ))}

      {/* Curved wheel-arch fenders & mudflaps */}
      {[TRACK, -TRACK].map((z) => (
        <group key={`fd${z}`}>
          {/* Steer & drive curved fender arches */}
          <mesh geometry={g.steerArch} material={m.cabTrim} position={[AXLES_X[0], WHEEL_R, z]} />
          <mesh geometry={g.driveArch} material={m.cabTrim} position={[AXLES_X[1], WHEEL_R, z]} />
          {/* Rear mudflaps (drive axle + trailer rear) */}
          <mesh geometry={g.box} material={m.dark} position={[AXLES_X[1] - 0.21, 0.16, z]} scale={[0.014, 0.17, DUAL_WHEEL_W + 0.02]} />
          <mesh geometry={g.box} material={m.white} position={[AXLES_X[1] - 0.218, 0.105, z]} scale={[0.006, 0.022, DUAL_WHEEL_W]} />
          <mesh geometry={g.box} material={m.dark} position={[AXLES_X[4] - 0.22, 0.165, z]} scale={[0.014, 0.18, DUAL_WHEEL_W + 0.02]} />
          <mesh geometry={g.box} material={m.coralDrl} position={[AXLES_X[4] - 0.228, 0.105, z]} scale={[0.006, 0.02, DUAL_WHEEL_W]} />
        </group>
      ))}

      {/* ==================== SCULPTED AERODYNAMIC CAB ==================== */}
      <group ref={cabRef} position={[CAB_X0, cabY, 0]}>
        {/* Main sculpted cab body + curved aero roof fairing */}
        <mesh geometry={g.cab} material={m.cab} />
        <mesh geometry={g.fairing} material={m.cab} />

        {/* Side aero extender wings bridging cab rear toward trailer */}
        {[0.382, -0.382].map((z) => (
          <mesh key={`aw${z}`} geometry={g.box} material={m.cab} position={[-0.06, 0.68, z]} scale={[0.14, 0.88, 0.022]} />
        ))}

        {/* Panoramic curved-look windshield + dark A-pillar frame + twin wipers */}
        <mesh
          geometry={g.box}
          material={m.glass}
          position={[wsMid.x + 0.018, wsMid.y, 0]}
          rotation-z={wsAngle}
          scale={[0.014, wsLen * 0.92, 0.71]}
        />
        {/* Sun visor above windshield */}
        <mesh geometry={g.box} material={m.cabTrim} position={[0.885, 1.015, 0]} rotation-z={0.28} scale={[0.12, 0.024, 0.75]} />
        {/* Wiper blades */}
        {[0.14, -0.14].map((z) => (
          <mesh key={`wp${z}`} geometry={g.box} material={m.dark} position={[1.055, 0.58, z]} rotation-z={wsAngle} scale={[0.008, 0.15, 0.01]} />
        ))}

        {/* Side windows, door seams, handles, coral cab accent stripe & metallic entry steps */}
        {[0.388, -0.388].map((z) => {
          const s = Math.sign(z);
          return (
            <group key={`side${z}`}>
              {/* Main side window + lower quarter glass */}
              <mesh geometry={g.box} material={m.glass} position={[0.64, 0.77, z]} scale={[0.38, 0.27, 0.012]} />
              <mesh geometry={g.box} material={m.glass} position={[0.25, 0.78, z]} scale={[0.22, 0.2, 0.012]} />
              {/* Vertical door seam & chrome handle */}
              <mesh geometry={g.box} material={m.dark} position={[0.41, 0.48, z + s * 0.002]} scale={[0.009, 0.76, 0.006]} />
              <mesh geometry={g.box} material={m.chrome} position={[0.47, 0.56, z + s * 0.006]} scale={[0.075, 0.015, 0.01]} />
              {/* Signature Madar coral cab side stripe */}
              <mesh geometry={g.box} material={m.coralDrl} position={[0.56, 0.44, z + s * 0.004]} scale={[0.98, 0.022, 0.006]} />
              {/* Recessed metallic dual entry steps */}
              <mesh geometry={g.box} material={m.dark} position={[0.56, 0.18, z - s * 0.006]} scale={[0.22, 0.13, 0.022]} />
              <mesh geometry={g.box} material={m.aluminum} position={[0.56, 0.14, z + s * 0.002]} scale={[0.2, 0.016, 0.025]} />
              <mesh geometry={g.box} material={m.aluminum} position={[0.56, 0.21, z + s * 0.002]} scale={[0.2, 0.016, 0.025]} />
            </group>
          );
        })}

        {/* Sculpted front radiator grille with 6 horizontal chrome slats + HAZAR badge */}
        <mesh geometry={g.box} material={m.dark} position={[1.148, 0.27, 0]} scale={[0.018, 0.34, 0.56]} />
        {[0.14, 0.19, 0.24, 0.29, 0.34, 0.39].map((y, idx) => (
          <mesh
            key={`gr${y}`}
            geometry={g.box}
            material={idx % 2 === 0 ? m.chrome : m.steel}
            position={[1.158, y, 0]}
            scale={[0.012, 0.011, 0.44 + idx * 0.022]}
          />
        ))}
        {/* Central chrome emblem bar with coral center dot */}
        <mesh geometry={g.box} material={m.chrome} position={[1.162, 0.455, 0]} scale={[0.012, 0.018, 0.26]} />
        <mesh geometry={g.box} material={m.coralDrl} position={[1.166, 0.455, 0]} scale={[0.01, 0.024, 0.024]} />

        {/* Sculpted front bumper skirt + fog lamps + license plate */}
        <mesh geometry={g.box} material={m.cabTrim} position={[1.135, 0.04, 0]} scale={[0.09, 0.11, 0.8]} />
        <mesh geometry={g.box} material={m.white} position={[1.182, 0.035, 0]} scale={[0.008, 0.036, 0.17]} />

        {/* Signature LED DRLs (#FF6340) + Cool-white projector headlamps + Volumetric headlight cones */}
        <mesh geometry={g.box} material={m.coralDrl} position={[1.156, 0.43, 0]} scale={[0.014, 0.014, 0.72]} />
        {[0.3, -0.3].map((z) => (
          <group key={`hl${z}`} position={[1.158, 0.145, z]}>
            {/* Headlamp housing bezel */}
            <mesh geometry={g.box} material={m.dark} scale={[0.02, 0.075, 0.165]} />
            {/* Cool-white projector lens */}
            <mesh geometry={g.box} material={m.headlamp} position={[0.008, 0.005, 0]} scale={[0.012, 0.034, 0.11]} />
            {/* Coral C-blade LED DRL trim */}
            <mesh geometry={g.box} material={m.coralDrl} position={[0.01, -0.024, 0]} scale={[0.01, 0.012, 0.15]} />
            {/* Volumetric headlight cone projecting forward & slightly down onto the night road */}
            <mesh
              geometry={g.beamCone}
              material={assets.beamMaterial}
              position={[0.02, 0, 0]}
              rotation-z={-0.085}
              renderOrder={3}
            />
          </group>
        ))}

        {/* Articulated dual-arm side mirrors (main + lower wide-angle housing) */}
        {[0.465, -0.465].map((z) => {
          const s = Math.sign(z);
          return (
            <group key={`mr${z}`} position={[0.91, 0.81, z]}>
              {/* Upper & lower mounting bracket arms */}
              <mesh geometry={g.box} material={m.dark} position={[-0.03, 0.08, -s * 0.045]} rotation-y={-s * 0.25} scale={[0.018, 0.014, 0.11]} />
              <mesh geometry={g.box} material={m.dark} position={[-0.03, -0.08, -s * 0.045]} rotation-y={-s * 0.25} scale={[0.018, 0.014, 0.11]} />
              {/* Main mirror housing + silver trim */}
              <mesh geometry={g.box} material={m.cabTrim} position={[0, 0.02, 0]} scale={[0.038, 0.15, 0.048]} />
              <mesh geometry={g.box} material={m.chrome} position={[0.02, 0.02, 0]} scale={[0.006, 0.13, 0.036]} />
              {/* Lower convex wide-angle mirror */}
              <mesh geometry={g.box} material={m.cabTrim} position={[0, -0.088, 0]} scale={[0.034, 0.055, 0.044]} />
            </group>
          );
        })}

        {/* 5 amber roof clearance lights across sun visor */}
        {[-0.26, -0.13, 0, 0.13, 0.26].map((z) => (
          <mesh key={`rm${z}`} geometry={g.box} material={m.amber} position={[0.88, 1.048, z]} scale={[0.028, 0.014, 0.044]} />
        ))}
      </group>

      {/* ==================== 5 AXLES / 10 DETAILED WHEELS ==================== */}
      {AXLES_X.flatMap((x, ai) => {
        const isSteer = ai === 0;
        const tireGeo = isSteer ? g.steerTire : g.dualTire;
        const rimGeo = isSteer ? g.steerRim : g.dualRim;
        const wheelW = isSteer ? STEER_WHEEL_W : DUAL_WHEEL_W;
        return [TRACK, -TRACK].map((z, si) => {
          const s = Math.sign(z);
          const outerZ = s * (wheelW / 2 + 0.006);
          return (
            <group
              key={`w${ai}${si}`}
              ref={(el) => {
                wheelRefs.current[ai * 2 + si] = el;
              }}
              position={[x, WHEEL_R, z]}
            >
              {/* Treaded rubber tire + rounded outer sidewall torus */}
              <mesh geometry={tireGeo} material={m.tire} rotation-x={Math.PI / 2} />
              <mesh geometry={g.tireShoulder} material={m.tire} position={[0, 0, s * (wheelW / 2 - 0.022)]} />
              {/* Deep-dish metallic rim + hubcap */}
              <mesh geometry={rimGeo} material={m.rim} rotation-x={Math.PI / 2} />
              <mesh geometry={g.hub} material={m.chrome} rotation-x={Math.PI / 2} />
              {/* 8 lug bolts around the bolt circle (crisp wheel rotation cue!) */}
              {lugAngles.map((a, li) => (
                <mesh
                  key={`lg${li}`}
                  geometry={g.lug}
                  material={m.chrome}
                  position={[Math.cos(a) * WHEEL_R * 0.44, Math.sin(a) * WHEEL_R * 0.44, outerZ]}
                  rotation-x={Math.PI / 2}
                />
              ))}
              {/* Rim ventilation slots (cross spokes) */}
              <mesh geometry={g.box} material={m.dark} position={[0, 0, outerZ]} scale={[WHEEL_R * 0.96, 0.016, 0.004]} />
              <mesh geometry={g.box} material={m.dark} position={[0, 0, outerZ]} scale={[0.016, WHEEL_R * 0.96, 0.004]} />
            </group>
          );
        });
      })}

      {/* Solid axle beams & brake air chambers */}
      {AXLES_X.map((x) => (
        <mesh key={`ax${x}`} geometry={g.box} material={m.dark} position={[x, WHEEL_R, 0]} scale={[0.048, 0.048, TRACK * 2]} />
      ))}
    </group>
  );
}

export default FreightTruck;
