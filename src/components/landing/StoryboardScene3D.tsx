import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type ScenePreviewMode = 'image' | 'video';

interface StoryboardScene3DProps {
  mode: ScenePreviewMode;
  activeIndex: number;
  onActiveIndexChange: (nextIndex: number) => void;
  fanned: boolean;
  scrollProgressRef: React.RefObject<number>;
  className?: string;
}

interface FrameMeta {
  tag: string;
  title: string;
  sub: string;
  meta: string;
  accent: 'emerald' | 'amber' | 'ivory';
  pattern: 'establishing' | 'medium' | 'closeup' | 'detail' | 'resolve';
}

const FRAME_COUNT = 5;

const IMAGE_FRAMES: FrameMeta[] = [
  {
    tag: 'S1 · B1',
    title: 'Wide Establishing',
    sub: 'Story Bible Locked',
    meta: '9:16',
    accent: 'emerald',
    pattern: 'establishing',
  },
  {
    tag: 'S1 · B2',
    title: 'Medium Shot',
    sub: 'Cast & Outfit Sync',
    meta: 'EYE-LEVEL',
    accent: 'ivory',
    pattern: 'medium',
  },
  {
    tag: 'S1 · B3',
    title: 'Close-Up',
    sub: 'Prop State Locked',
    meta: 'INTERIOR',
    accent: 'ivory',
    pattern: 'closeup',
  },
  {
    tag: 'S2 · B1',
    title: 'Extreme Close-Up',
    sub: 'Light Direction',
    meta: 'KEY LEFT',
    accent: 'ivory',
    pattern: 'detail',
  },
  {
    tag: 'S2 · B2',
    title: 'Wide Shot',
    sub: 'Markdown Ready',
    meta: '--ar 9:16',
    accent: 'ivory',
    pattern: 'resolve',
  },
];

const VIDEO_FRAMES: FrameMeta[] = [
  {
    tag: 'CLIP 01',
    title: 'Start Frame',
    sub: 'Frozen Keyframe',
    meta: '0:00-0:03',
    accent: 'amber',
    pattern: 'establishing',
  },
  {
    tag: 'CLIP 02',
    title: 'Motion · Push-In',
    sub: 'Ambient + Voiceover',
    meta: '0:03-0:06',
    accent: 'emerald',
    pattern: 'medium',
  },
  {
    tag: 'CLIP 03',
    title: 'Start Frame',
    sub: 'Angle Varied',
    meta: '0:06-0:09',
    accent: 'ivory',
    pattern: 'closeup',
  },
  {
    tag: 'CLIP 04',
    title: 'Motion · Static',
    sub: 'Locked Subtitle',
    meta: '0:09-0:12',
    accent: 'ivory',
    pattern: 'detail',
  },
  {
    tag: 'CLIP 05',
    title: 'Motion · Pull Back',
    sub: 'Clean Cut Out',
    meta: '0:12-0:15',
    accent: 'ivory',
    pattern: 'resolve',
  },
];

interface SpringChannel {
  value: number;
  velocity: number;
}

interface FrameSpringState {
  x: SpringChannel;
  y: SpringChannel;
  z: SpringChannel;
  rx: SpringChannel;
  ry: SpringChannel;
  rz: SpringChannel;
  s: SpringChannel;
}

// Semi-implicit critically damped / slightly lively spring integrator (frame-rate independent)
function stepSpring(ch: SpringChannel, target: number, stiffness: number, damping: number, dt: number): number {
  const force = (target - ch.value) * stiffness;
  ch.velocity = (ch.velocity + force * dt) * Math.exp(-damping * dt);
  ch.value += ch.velocity * dt;
  return ch.value;
}

function wrapMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

// Signed shortest offset from activeIndex in [-2, 2] for circular 5-card carousel
function circularOffset(index: number, activeFloat: number): number {
  let diff = index - activeFloat;
  while (diff > FRAME_COUNT / 2) diff -= FRAME_COUNT;
  while (diff < -FRAME_COUNT / 2) diff += FRAME_COUNT;
  return diff;
}

// Reusable module-scoped helpers (zero GC inside render loop)
const _colorTarget = new THREE.Color();
const _emeraldColor = new THREE.Color('#34D399');
const _amberColor = new THREE.Color('#FBBF24');
const _ivoryColor = new THREE.Color('#E8E8E2');
const _brightWhite = new THREE.Color('#FFFFFF');
const _pointerNdc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();
const _dummyMatrix = new THREE.Matrix4();
const _dummyPos = new THREE.Vector3();
const _dummyScale = new THREE.Vector3();
const _dummyQuat = new THREE.Quaternion();

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function drawFrameTexture(
  canvas: HTMLCanvasElement,
  meta: FrameMeta,
  mode: ScenePreviewMode
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  // Deep matte obsidian paper stock
  ctx.fillStyle = '#0F0F0E';
  ctx.fillRect(0, 0, w, h);

  // Subtle top studio gradient on the etched plate
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.012)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Outer hairline frame
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, w - 40, h - 40);

  // Drafting viewport inside frame
  const vpX = 40;
  const vpY = 86;
  const vpW = w - 80;
  const vpH = 420;

  ctx.fillStyle = '#141412';
  ctx.fillRect(vpX, vpY, vpW, vpH);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(vpX, vpY, vpW, vpH);

  // Rule-of-thirds grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(vpX + vpW / 3, vpY);
  ctx.lineTo(vpX + vpW / 3, vpY + vpH);
  ctx.moveTo(vpX + (vpW * 2) / 3, vpY);
  ctx.lineTo(vpX + (vpW * 2) / 3, vpY + vpH);
  ctx.moveTo(vpX, vpY + vpH / 3);
  ctx.lineTo(vpX + vpW, vpY + vpH / 3);
  ctx.moveTo(vpX, vpY + (vpH * 2) / 3);
  ctx.lineTo(vpX + vpW, vpY + (vpH * 2) / 3);
  ctx.stroke();

  // Geometric storyboard framing guide
  ctx.strokeStyle = 'rgba(245, 245, 240, 0.58)';
  ctx.lineWidth = 2;
  const cx = vpX + vpW / 2;
  const cy = vpY + vpH / 2;

  if (meta.pattern === 'establishing') {
    ctx.beginPath();
    ctx.moveTo(vpX + 28, vpY + vpH * 0.66);
    ctx.lineTo(vpX + vpW - 28, vpY + vpH * 0.66);
    ctx.stroke();
    ctx.strokeRect(cx - 88, vpY + vpH * 0.34, 62, vpH * 0.32);
    ctx.strokeRect(cx - 10, vpY + vpH * 0.24, 92, vpH * 0.42);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(cx - 10, vpY + vpH * 0.24, 92, vpH * 0.42);
  } else if (meta.pattern === 'medium') {
    ctx.beginPath();
    ctx.arc(cx, cy - 52, 34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 64, vpY + vpH - 40);
    ctx.lineTo(cx - 52, cy + 12);
    ctx.quadraticCurveTo(cx, cy - 12, cx + 52, cy + 12);
    ctx.lineTo(cx + 64, vpY + vpH - 40);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(245, 245, 240, 0.22)';
    ctx.strokeRect(cx - 95, cy - 105, 190, 240);
  } else if (meta.pattern === 'closeup') {
    ctx.beginPath();
    ctx.arc(cx, cy, 86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(245, 245, 240, 0.25)';
    ctx.beginPath();
    ctx.arc(cx, cy, 52, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy);
    ctx.lineTo(cx + 18, cy);
    ctx.moveTo(cx, cy - 18);
    ctx.lineTo(cx, cy + 18);
    ctx.stroke();
  } else if (meta.pattern === 'detail') {
    ctx.fillStyle = 'rgba(245, 245, 240, 0.08)';
    ctx.beginPath();
    ctx.moveTo(vpX + 20, vpY + 20);
    ctx.lineTo(vpX + 185, vpY + 20);
    ctx.lineTo(vpX + vpW - 20, vpY + vpH - 20);
    ctx.lineTo(vpX + 160, vpY + vpH - 20);
    ctx.closePath();
    ctx.fill();
    ctx.strokeRect(cx - 48, cy - 48, 96, 96);
    ctx.beginPath();
    ctx.arc(cx, cy, 22, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(vpX + 20, vpY + vpH - 20);
    ctx.lineTo(cx - 32, vpY + vpH * 0.42);
    ctx.moveTo(vpX + vpW - 20, vpY + vpH - 20);
    ctx.lineTo(cx + 32, vpY + vpH * 0.42);
    ctx.moveTo(vpX + 20, vpY + vpH * 0.42);
    ctx.lineTo(vpX + vpW - 20, vpY + vpH * 0.42);
    ctx.stroke();
  }

  // Camera corner reticles
  ctx.strokeStyle =
    meta.accent === 'emerald'
      ? '#34D399'
      : meta.accent === 'amber'
        ? '#FBBF24'
        : 'rgba(245, 245, 240, 0.72)';
  ctx.lineWidth = 3;
  const bl = 22;
  ctx.beginPath();
  ctx.moveTo(vpX + 12, vpY + 12 + bl);
  ctx.lineTo(vpX + 12, vpY + 12);
  ctx.lineTo(vpX + 12 + bl, vpY + 12);
  ctx.moveTo(vpX + vpW - 12 - bl, vpY + vpH - 12);
  ctx.lineTo(vpX + vpW - 12, vpY + vpH - 12);
  ctx.lineTo(vpX + vpW - 12, vpY + vpH - 12 - bl);
  ctx.stroke();

  // Top header row
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.fillStyle = '#F5F5F0';
  ctx.fillText(meta.tag, 40, 62);

  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillStyle =
    meta.accent === 'emerald'
      ? '#34D399'
      : meta.accent === 'amber'
        ? '#FBBF24'
        : '#9C9C96';
  const metaWidth = ctx.measureText(meta.meta).width;
  ctx.fillText(meta.meta, w - 40 - metaWidth, 62);

  // Title & subtitle
  ctx.font = '500 32px Georgia, "Times New Roman", serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(meta.title, 40, 562);

  ctx.font = '400 21px "JetBrains Mono", monospace';
  ctx.fillStyle = '#9C9C96';
  ctx.fillText(meta.sub, 40, 598);

  // Structured prompt wireframe lines
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(40, 634, vpW * 0.92, 5);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.fillRect(40, 652, vpW * 0.74, 5);
  if (mode === 'video') {
    const barY = 696;
    const bars = 26;
    const gap = vpW / bars;
    for (let i = 0; i < bars; i++) {
      const amp = 8 + Math.abs(Math.sin(i * 0.65 + (meta.accent === 'amber' ? 0.5 : 1.7))) * 20;
      ctx.fillStyle =
        meta.accent === 'amber' && i < 14
          ? 'rgba(251, 191, 36, 0.65)'
          : 'rgba(245, 245, 240, 0.25)';
      ctx.fillRect(40 + i * gap, barY - amp / 2, Math.max(4, gap * 0.52), amp);
    }
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(40, 670, vpW * 0.52, 5);
  }

  // Footer rule inside etched plate
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(40, h - 72);
  ctx.lineTo(w - 40, h - 72);
  ctx.stroke();

  ctx.font = '400 17px "JetBrains Mono", monospace';
  ctx.fillStyle = '#8C8C86';
  ctx.fillText(mode === 'video' ? 'I2V · START + MOTION' : 'STORYFRAME · LOCKED', 40, h - 40);
}

function StaticFallback({
  mode,
  activeIndex,
  onSelect,
}: {
  mode: ScenePreviewMode;
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  const frames = mode === 'image' ? IMAGE_FRAMES : VIDEO_FRAMES;
  const active = frames[wrapMod(activeIndex, FRAME_COUNT)];
  const next = frames[wrapMod(activeIndex + 1, FRAME_COUNT)];
  const prev = frames[wrapMod(activeIndex - 1, FRAME_COUNT)];
  const display = [
    { frame: prev, offset: -1, index: wrapMod(activeIndex - 1, FRAME_COUNT) },
    { frame: next, offset: 1, index: wrapMod(activeIndex + 1, FRAME_COUNT) },
    { frame: active, offset: 0, index: wrapMod(activeIndex, FRAME_COUNT) },
  ];

  return (
    <div className="w-full h-full flex items-center justify-center p-4">
      <div className="relative w-full max-w-[340px] h-[340px]">
        {display.map(({ frame, offset, index }) => (
          <button
            key={frame.tag}
            type="button"
            onClick={() => onSelect(offset === 0 ? wrapMod(index + 1, FRAME_COUNT) : index)}
            className="text-left absolute inset-x-0 bg-[#121211] border border-white/15 hover:border-white/30 rounded-[3px] p-5 flex flex-col justify-between transition-transform duration-300 cursor-pointer"
            style={{
              top: `${offset === 0 ? 12 : 34}px`,
              transform: `translateX(${offset * 40}px) scale(${offset === 0 ? 1 : 0.9})`,
              zIndex: offset === 0 ? 3 : 1,
              opacity: offset === 0 ? 1 : 0.65,
            }}
          >
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-white">{frame.tag}</span>
              <span className={frame.accent === 'emerald' ? 'text-emerald-400' : frame.accent === 'amber' ? 'text-amber-400' : 'text-[#9C9C96]'}>
                {frame.meta}
              </span>
            </div>
            <div className="my-5 h-28 bg-[#0C0C0B] border border-white/10 rounded-[2px] flex items-center justify-center">
              <div className="w-16 h-16 border border-white/25" />
            </div>
            <div className="space-y-1">
              <p className="font-display text-base text-white">{frame.title}</p>
              <p className="font-mono text-xs text-[#9C9C96]">{frame.sub}</p>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function StoryboardScene3D({
  mode,
  activeIndex,
  onActiveIndexChange,
  fanned,
  scrollProgressRef,
  className = '',
}: StoryboardScene3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const modeRef = useRef<ScenePreviewMode>(mode);
  const activeIndexRef = useRef<number>(activeIndex);
  const fannedRef = useRef<boolean>(fanned);
  const onIndexChangeRef = useRef(onActiveIndexChange);
  const [fallbackActive, setFallbackActive] = useState(false);
  const [isDraggingUi, setIsDraggingUi] = useState(false);
  const [isHoveringCard, setIsHoveringCard] = useState(false);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    fannedRef.current = fanned;
  }, [fanned]);

  useEffect(() => {
    onIndexChangeRef.current = onActiveIndexChange;
  }, [onActiveIndexChange]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setFallbackActive(true);
      return;
    }

    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setFallbackActive(true);
      return;
    }

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setFallbackActive(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x0c0c0b, 0);

    const width = Math.max(container.clientWidth, 280);
    const height = Math.max(container.clientHeight, 320);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Procedural studio environment for crisp anodized reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 0.3, 6.2);
    camera.lookAt(0, 0, 0);

    // 3-point studio lighting rig (key light sweeps smoothly with pointer/drag)
    const hemiLight = new THREE.HemisphereLight('#E5E8F0', '#181614', 0.92);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF6EA', 2.55);
    keyLight.position.set(3.8, 5.2, 5.6);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 20;
      keyLight.shadow.camera.left = -5.5;
      keyLight.shadow.camera.right = 5.5;
      keyLight.shadow.camera.top = 5;
      keyLight.shadow.camera.bottom = -5;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#DCE4F2', 1.5);
    rimLight.position.set(-5.0, 2.4, -4.5);
    scene.add(rimLight);

    // Soft radial contact shadow beneath deck
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 256;
    shadowCanvas.height = 256;
    const sCtx = shadowCanvas.getContext('2d');
    if (sCtx) {
      const sGrad = sCtx.createRadialGradient(128, 128, 12, 128, 128, 120);
      sGrad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
      sGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
      sGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      sCtx.fillStyle = sGrad;
      sCtx.fillRect(0, 0, 256, 256);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    shadowTex.colorSpace = THREE.SRGBColorSpace;
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(6.2, 3.2),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.72,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.78;
    scene.add(shadowPlane);

    const rig = new THREE.Group();
    scene.add(rig);

    const FRAME_W = 1.92;
    const FRAME_H = 2.76;
    const FRAME_DEPTH = 0.075;
    const frameShape = createRoundedRectShape(FRAME_W, FRAME_H, 0.055);
    const frameGeo = new THREE.ExtrudeGeometry(frameShape, {
      depth: FRAME_DEPTH,
      bevelEnabled: true,
      bevelThickness: 0.016,
      bevelSize: 0.014,
      bevelSegments: 2,
      curveSegments: 6,
    });
    frameGeo.center();

    const plateGeo = new THREE.PlaneGeometry(FRAME_W - 0.14, FRAME_H - 0.14);
    const backPlateGeo = new THREE.PlaneGeometry(FRAME_W - 0.2, FRAME_H - 0.2);
    const cornerHGeo = new THREE.BoxGeometry(0.24, 0.024, 0.022);
    const cornerVGeo = new THREE.BoxGeometry(0.024, 0.24, 0.022);
    const accentBarGeo = new THREE.BoxGeometry(0.76, 0.024, 0.028);
    const sideNotchGeo = new THREE.BoxGeometry(0.024, 0.42, 0.04);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#181816',
      metalness: 0.74,
      roughness: 0.26,
    });
    const backMat = new THREE.MeshStandardMaterial({
      color: '#111110',
      metalness: 0.22,
      roughness: 0.82,
    });
    const bracketMat = new THREE.MeshStandardMaterial({
      color: '#EAEAE4',
      metalness: 0.88,
      roughness: 0.18,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: '#2B2B27',
      metalness: 0.82,
      roughness: 0.24,
    });

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const frameGroups: THREE.Group[] = [];
    const pickTargets: THREE.Mesh[] = [];
    const faceCanvases: HTMLCanvasElement[] = [];
    const faceTextures: THREE.CanvasTexture[] = [];
    const faceMaterials: THREE.MeshStandardMaterial[] = [];
    const accentMaterials: THREE.MeshStandardMaterial[] = [];
    const springs: FrameSpringState[] = [];

    for (let i = 0; i < FRAME_COUNT; i++) {
      const group = new THREE.Group();

      const bodyMesh = new THREE.Mesh(frameGeo, bodyMat);
      bodyMesh.castShadow = !isSoftwareGl;
      bodyMesh.receiveShadow = !isSoftwareGl;
      bodyMesh.userData.frameIndex = i;
      group.add(bodyMesh);
      pickTargets.push(bodyMesh);

      const fCanvas = document.createElement('canvas');
      fCanvas.width = 512;
      fCanvas.height = 768;
      drawFrameTexture(fCanvas, IMAGE_FRAMES[i], 'image');
      const fTex = new THREE.CanvasTexture(fCanvas);
      fTex.colorSpace = THREE.SRGBColorSpace;
      fTex.anisotropy = maxAniso;

      const fMat = new THREE.MeshStandardMaterial({
        map: fTex,
        metalness: 0.06,
        roughness: 0.84,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const frontPlate = new THREE.Mesh(plateGeo, fMat);
      frontPlate.position.z = FRAME_DEPTH / 2 + 0.019;
      frontPlate.userData.frameIndex = i;
      group.add(frontPlate);
      pickTargets.push(frontPlate);

      const backPlate = new THREE.Mesh(backPlateGeo, backMat);
      backPlate.rotation.y = Math.PI;
      backPlate.position.z = -(FRAME_DEPTH / 2 + 0.019);
      group.add(backPlate);

      const bracketZ = FRAME_DEPTH / 2 + 0.025;
      const hx = FRAME_W / 2 - 0.03;
      const hy = FRAME_H / 2 - 0.03;

      const tlH = new THREE.Mesh(cornerHGeo, bracketMat);
      tlH.position.set(-hx + 0.11, hy, bracketZ);
      const tlV = new THREE.Mesh(cornerVGeo, bracketMat);
      tlV.position.set(-hx, hy - 0.11, bracketZ);
      const brH = new THREE.Mesh(cornerHGeo, bracketMat);
      brH.position.set(hx - 0.11, -hy, bracketZ);
      const brV = new THREE.Mesh(cornerVGeo, bracketMat);
      brV.position.set(hx, -hy + 0.11, bracketZ);
      group.add(tlH, tlV, brH, brV);

      const accentColor = i === 0 ? '#34D399' : '#D4D4CE';
      const aMat = new THREE.MeshStandardMaterial({
        color: accentColor,
        emissive: accentColor,
        emissiveIntensity: i === 0 ? 0.9 : 0.2,
        metalness: 0.4,
        roughness: 0.28,
      });
      const accentBar = new THREE.Mesh(accentBarGeo, aMat);
      accentBar.position.set(0, FRAME_H / 2 + 0.008, FRAME_DEPTH / 2 + 0.016);
      group.add(accentBar);

      const leftNotch = new THREE.Mesh(sideNotchGeo, bracketMat);
      leftNotch.position.set(-FRAME_W / 2 - 0.012, 0, 0);
      const rightNotch = new THREE.Mesh(sideNotchGeo, bracketMat);
      rightNotch.position.set(FRAME_W / 2 + 0.012, 0, 0);
      group.add(leftNotch, rightNotch);

      const initX = i * 0.34 - 0.58;
      const initY = -i * 0.1 + 0.18;
      const initZ = -i * 0.52 + 1.05;
      group.position.set(initX, initY, initZ);
      rig.add(group);

      frameGroups.push(group);
      faceCanvases.push(fCanvas);
      faceTextures.push(fTex);
      faceMaterials.push(fMat);
      accentMaterials.push(aMat);
      springs.push({
        x: { value: initX, velocity: 0 },
        y: { value: initY, velocity: 0 },
        z: { value: initZ, velocity: 0 },
        rx: { value: 0, velocity: 0 },
        ry: { value: 0, velocity: 0 },
        rz: { value: 0, velocity: 0 },
        s: { value: 1 - i * 0.025, velocity: 0 },
      });
    }

    // Video mode precision timeline rail + InstancedMesh tick marks
    const railGroup = new THREE.Group();
    railGroup.position.set(0, -1.62, 0.2);
    const railBarGeo = new THREE.BoxGeometry(5.6, 0.032, 0.05);
    const railBar = new THREE.Mesh(railBarGeo, railMat);
    railGroup.add(railBar);

    const TICK_COUNT = 31;
    const tickGeo = new THREE.BoxGeometry(0.018, 0.1, 0.06);
    const tickMat = new THREE.MeshStandardMaterial({
      color: '#D8D8D2',
      metalness: 0.78,
      roughness: 0.28,
    });
    const ticks = new THREE.InstancedMesh(tickGeo, tickMat, TICK_COUNT);
    for (let i = 0; i < TICK_COUNT; i++) {
      const t = i / (TICK_COUNT - 1);
      const isMajor = i % 6 === 0;
      _dummyPos.set((t - 0.5) * 5.2, isMajor ? 0.055 : 0.025, 0);
      _dummyScale.set(1, isMajor ? 1.45 : 0.8, 1);
      _dummyMatrix.compose(_dummyPos, _dummyQuat, _dummyScale);
      ticks.setMatrixAt(i, _dummyMatrix);
    }
    ticks.instanceMatrix.needsUpdate = true;
    ticks.computeBoundingSphere();
    railGroup.add(ticks);
    railGroup.scale.set(0.001, 0.001, 0.001);
    railGroup.visible = false;
    rig.add(railGroup);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Interaction state
    let targetPtrX = 0;
    let targetPtrY = 0;
    let curPtrX = 0;
    let curPtrY = 0;
    let hoveredIndex: number | null = null;
    let lastRaycastTime = 0;

    // Swipe / drag / flick gesture state
    let pointerDown = false;
    let pointerId: number | null = null;
    let dragMode: 'none' | 'horizontal' | 'scroll' = 'none';
    let downX = 0;
    let downY = 0;
    let lastMoveX = 0;
    let lastMoveTime = 0;
    let velocityPxMs = 0;
    let dragProgress = 0; // continuous card offset during drag (1.0 = 1 full card)
    let smoothedDragProgress = 0;

    let lastRenderedMode: ScenePreviewMode = 'image';
    let railProgress = 0;
    let fanProgress = 0;
    let isVisible = true;
    let isDocHidden = document.hidden;
    let disposed = false;
    let frameId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const raycastAt = (clientX: number, clientY: number): number | null => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      _pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      _raycaster.setFromCamera(_pointerNdc, camera);
      const hits = _raycaster.intersectObjects(pickTargets, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData.frameIndex;
        return typeof idx === 'number' ? idx : null;
      }
      return null;
    };

    const handleGlobalPointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
      targetPtrX = THREE.MathUtils.clamp(nx, -1, 1);
      targetPtrY = THREE.MathUtils.clamp(ny, -1, 1);
    };

    const handleContainerPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      pointerDown = true;
      pointerId = e.pointerId;
      dragMode = 'none';
      downX = e.clientX;
      downY = e.clientY;
      lastMoveX = e.clientX;
      lastMoveTime = performance.now();
      velocityPxMs = 0;
      dragProgress = 0;
    };

    const handleContainerPointerMove = (e: PointerEvent) => {
      const now = performance.now();

      if (pointerDown && e.pointerId === pointerId) {
        const dx = e.clientX - downX;
        const dy = e.clientY - downY;

        if (dragMode === 'none') {
          if (Math.abs(dx) > 7 || Math.abs(dy) > 7) {
            if (Math.abs(dy) > Math.abs(dx) * 1.15 && e.pointerType === 'touch') {
              dragMode = 'scroll';
              return;
            }
            dragMode = 'horizontal';
            setIsDraggingUi(true);
            hoveredIndex = null;
            setIsHoveringCard(false);
            try {
              container.setPointerCapture(e.pointerId);
            } catch {
              // ignore if capture unsupported
            }
          }
        }

        if (dragMode === 'horizontal') {
          const dtMove = Math.max(now - lastMoveTime, 1);
          velocityPxMs = (e.clientX - lastMoveX) / dtMove;
          lastMoveX = e.clientX;
          lastMoveTime = now;
          const cardSpanPx = Math.max(150, container.clientWidth * 0.3);
          dragProgress = THREE.MathUtils.clamp(-dx / cardSpanPx, -1.6, 1.6);
        }
        return;
      }

      // Throttled hover raycast on desktop pointers
      if (e.pointerType === 'mouse' && now - lastRaycastTime > 28) {
        lastRaycastTime = now;
        const hit = raycastAt(e.clientX, e.clientY);
        if (hit !== hoveredIndex) {
          hoveredIndex = hit;
          setIsHoveringCard(hit !== null);
        }
      }
    };

    const finishPointer = (e: PointerEvent, cancelled: boolean) => {
      if (!pointerDown || e.pointerId !== pointerId) return;

      const wasHorizontal = dragMode === 'horizontal';
      const movedDist = Math.hypot(e.clientX - downX, e.clientY - downY);

      if (wasHorizontal) {
        try {
          container.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        if (!cancelled) {
          let step = 0;
          if (dragProgress > 0.28 || velocityPxMs < -0.35) {
            step = dragProgress > 1.15 ? 2 : 1;
          } else if (dragProgress < -0.28 || velocityPxMs > 0.35) {
            step = dragProgress < -1.15 ? -2 : -1;
          }
          if (step !== 0) {
            onIndexChangeRef.current(wrapMod(activeIndexRef.current + step, FRAME_COUNT));
          }
        }
      } else if (!cancelled && movedDist < 8) {
        // Tap / click directly on a 3D card
        const hit = raycastAt(e.clientX, e.clientY);
        if (hit !== null) {
          if (hit === activeIndexRef.current) {
            onIndexChangeRef.current(wrapMod(activeIndexRef.current + 1, FRAME_COUNT));
          } else {
            onIndexChangeRef.current(hit);
          }
        }
      }

      pointerDown = false;
      pointerId = null;
      dragMode = 'none';
      dragProgress = 0;
      velocityPxMs = 0;
      setIsDraggingUi(false);
    };

    const handleContainerPointerUp = (e: PointerEvent) => finishPointer(e, false);
    const handleContainerPointerCancel = (e: PointerEvent) => finishPointer(e, true);
    const handleContainerPointerLeave = () => {
      if (!pointerDown && hoveredIndex !== null) {
        hoveredIndex = null;
        setIsHoveringCard(false);
      }
    };
    const handleGlobalPointerLeave = () => {
      targetPtrX = 0;
      targetPtrY = 0;
    };

    window.addEventListener('pointermove', handleGlobalPointerMove, { passive: true });
    window.addEventListener('pointerleave', handleGlobalPointerLeave);
    container.addEventListener('pointerdown', handleContainerPointerDown);
    container.addEventListener('pointermove', handleContainerPointerMove);
    container.addEventListener('pointerup', handleContainerPointerUp);
    container.addEventListener('pointercancel', handleContainerPointerCancel);
    container.addEventListener('pointerleave', handleContainerPointerLeave);

    const handleResize = () => {
      if (disposed || !container) return;
      const nextW = Math.max(container.clientWidth, 280);
      const nextH = Math.max(container.clientHeight, 320);
      camera.aspect = nextW / nextH;
      camera.position.z = nextW < 420 ? 7.9 : 6.35;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH, false);
    };
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    handleResize();

    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        isVisible = Boolean(entries[0]?.isIntersecting);
      },
      { threshold: 0.02 }
    );
    visibilityObserver.observe(container);

    const handleVisibilityChange = () => {
      isDocHidden = document.hidden;
      if (!isDocHidden) {
        lastTime = performance.now();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    }

    const updateTexturesForMode = (nextMode: ScenePreviewMode) => {
      const metas = nextMode === 'video' ? VIDEO_FRAMES : IMAGE_FRAMES;
      for (let i = 0; i < frameGroups.length; i++) {
        drawFrameTexture(faceCanvases[i], metas[i], nextMode);
        faceTextures[i].needsUpdate = true;
      }
    };

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.045);
      lastTime = now;

      if (!isVisible || isDocHidden) {
        frameId = window.setTimeout(tick, 180);
        return;
      }

      elapsed += dt;
      const activeMode = modeRef.current;
      if (activeMode !== lastRenderedMode) {
        lastRenderedMode = activeMode;
        updateTexturesForMode(activeMode);
      }

      const scrollP = THREE.MathUtils.clamp(scrollProgressRef.current || 0, 0, 1);
      const isFanned = fannedRef.current;
      const isVideo = activeMode === 'video';

      curPtrX = THREE.MathUtils.damp(curPtrX, targetPtrX, 6.0, dt);
      curPtrY = THREE.MathUtils.damp(curPtrY, targetPtrY, 6.0, dt);
      smoothedDragProgress = THREE.MathUtils.damp(
        smoothedDragProgress,
        dragProgress,
        pointerDown ? 18 : 10,
        dt
      );
      fanProgress = THREE.MathUtils.damp(fanProgress, isFanned ? 1 : 0, 6.5, dt);

      // Sweeping studio key light following cursor & drag for live anodized sheen
      keyLight.position.x = THREE.MathUtils.damp(
        keyLight.position.x,
        2.8 + curPtrX * 4.0 + smoothedDragProgress * 1.4,
        5.0,
        dt
      );
      keyLight.position.y = THREE.MathUtils.damp(
        keyLight.position.y,
        4.6 - curPtrY * 2.4,
        5.0,
        dt
      );

      // Master rig orbit + breathing + fan inspect tilt
      const orbitAmpX = isFanned ? 0.42 : 0.24;
      const orbitAmpY = isFanned ? 0.22 : 0.14;
      const targetRigRotY =
        (isVideo ? -0.06 : -0.18) * (1 - fanProgress * 0.5) +
        curPtrX * orbitAmpX +
        scrollP * 0.28;
      const targetRigRotX = 0.08 - curPtrY * orbitAmpY + scrollP * 0.1;
      const targetRigY = Math.sin(elapsed * 0.72) * 0.04 + scrollP * 0.14;

      rig.rotation.y = THREE.MathUtils.damp(rig.rotation.y, targetRigRotY, 5.0, dt);
      rig.rotation.x = THREE.MathUtils.damp(rig.rotation.x, targetRigRotX, 5.0, dt);
      rig.position.y = THREE.MathUtils.damp(rig.position.y, targetRigY, 4.5, dt);

      // Continuous active index including live swipe offset
      const activeFloat = activeIndexRef.current + smoothedDragProgress;
      const expandFactor = 1 + scrollP * 0.36;

      for (let i = 0; i < FRAME_COUNT; i++) {
        const g = frameGroups[i];
        const sp = springs[i];
        const rel = circularOffset(i, activeFloat); // -2 .. +2
        const absRel = Math.abs(rel);
        const isHovered = hoveredIndex === i && !pointerDown;
        const isFront = absRel < 0.45;

        let tx: number;
        let ty: number;
        let tz: number;
        let trx: number;
        let try_: number;
        let tScale: number;

        if (isVideo) {
          // Curved horizontal filmstrip carousel
          const spread = (1.18 + fanProgress * 0.34) * (0.94 + scrollP * 0.12);
          tx = rel * spread;
          ty = (isFront ? 0.14 : -absRel * 0.04) + Math.sin(elapsed * 0.9 + i * 0.55) * 0.028;
          tz = (1.15 - absRel * 0.62) - fanProgress * 0.22;
          trx = 0.02 - (isHovered ? 0.05 : 0);
          try_ = -rel * (0.24 - fanProgress * 0.08);
          tScale = (isFront ? 1.04 : 0.86) * (1 - fanProgress * 0.06);
        } else {
          // Circular layered obsidian deck (fanned spreads wide into exploded view)
          const deckSpreadX = THREE.MathUtils.lerp(0.68, 1.38, fanProgress) * expandFactor;
          const deckSpreadZ = THREE.MathUtils.lerp(0.58, 0.46, fanProgress) * expandFactor;
          tx = rel * deckSpreadX;
          ty =
            (isFront ? 0.12 : -absRel * 0.09) +
            Math.sin(elapsed * 0.85 + i * 0.6) * 0.024 +
            fanProgress * (i % 2 === 0 ? 0.14 : -0.1);
          tz = 1.25 - absRel * deckSpreadZ;
          trx = isFront ? 0.01 : -0.02;
          try_ = -rel * THREE.MathUtils.lerp(0.14, 0.08, fanProgress) + (isFront ? 0.05 : 0);
          tScale = THREE.MathUtils.lerp(isFront ? 1.05 : 0.92 - absRel * 0.04, 0.88, fanProgress);
        }

        // Tactile hover lift
        if (isHovered) {
          ty += 0.18;
          tz += 0.28;
          tScale += 0.035;
        }

        // Smooth spring integration
        const stiffness = pointerDown && dragMode === 'horizontal' ? 140 : 95;
        const damping = pointerDown && dragMode === 'horizontal' ? 16 : 12.5;

        const px = stepSpring(sp.x, tx, stiffness, damping, dt);
        const py = stepSpring(sp.y, ty, stiffness, damping, dt);
        const pz = stepSpring(sp.z, tz, stiffness, damping, dt);
        const rx = stepSpring(sp.rx, trx, stiffness, damping, dt);
        const ry = stepSpring(sp.ry, try_, stiffness, damping, dt);
        // Natural banking tilt proportional to horizontal velocity during swipes
        const targetBank = THREE.MathUtils.clamp(-sp.x.velocity * 0.055, -0.22, 0.22);
        const rz = stepSpring(sp.rz, targetBank, 110, 14, dt);
        const sc = stepSpring(sp.s, tScale, stiffness, damping, dt);

        g.position.set(px, py, pz);
        g.rotation.set(rx, ry, rz);
        g.scale.setScalar(sc);

        // Edge accent strip lights up cleanly for front/hovered card
        const aMat = accentMaterials[i];
        if (isHovered) {
          _colorTarget.copy(_brightWhite);
          aMat.emissiveIntensity = THREE.MathUtils.damp(aMat.emissiveIntensity, 1.35, 8, dt);
        } else if (isVideo) {
          _colorTarget.copy(isFront ? _amberColor : absRel < 1.2 ? _emeraldColor : _ivoryColor);
          aMat.emissiveIntensity = THREE.MathUtils.damp(
            aMat.emissiveIntensity,
            isFront ? 0.95 : 0.22,
            6,
            dt
          );
        } else {
          _colorTarget.copy(isFront ? _emeraldColor : _ivoryColor);
          aMat.emissiveIntensity = THREE.MathUtils.damp(
            aMat.emissiveIntensity,
            isFront ? 0.95 : 0.18,
            6,
            dt
          );
        }
        aMat.color.lerp(_colorTarget, 1 - Math.exp(-7 * dt));
        aMat.emissive.lerp(_colorTarget, 1 - Math.exp(-7 * dt));
      }

      // Smoothly deploy Video timeline sprocket rail
      railProgress = THREE.MathUtils.damp(railProgress, isVideo ? 1 : 0, 5.5, dt);
      railGroup.visible = railProgress > 0.02;
      if (railGroup.visible) {
        railGroup.scale.set(
          Math.max(0.001, railProgress),
          Math.max(0.001, railProgress),
          Math.max(0.001, railProgress)
        );
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pointermove', handleGlobalPointerMove);
      window.removeEventListener('pointerleave', handleGlobalPointerLeave);
      container.removeEventListener('pointerdown', handleContainerPointerDown);
      container.removeEventListener('pointermove', handleContainerPointerMove);
      container.removeEventListener('pointerup', handleContainerPointerUp);
      container.removeEventListener('pointercancel', handleContainerPointerCancel);
      container.removeEventListener('pointerleave', handleContainerPointerLeave);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);

      frameGeo.dispose();
      plateGeo.dispose();
      backPlateGeo.dispose();
      cornerHGeo.dispose();
      cornerVGeo.dispose();
      accentBarGeo.dispose();
      sideNotchGeo.dispose();
      railBarGeo.dispose();
      tickGeo.dispose();
      shadowPlane.geometry.dispose();
      (shadowPlane.material as THREE.Material).dispose();
      shadowTex.dispose();

      bodyMat.dispose();
      backMat.dispose();
      bracketMat.dispose();
      railMat.dispose();
      tickMat.dispose();
      for (const tex of faceTextures) tex.dispose();
      for (const mat of faceMaterials) mat.dispose();
      for (const mat of accentMaterials) mat.dispose();

      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [scrollProgressRef]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onActiveIndexChange(wrapMod(activeIndex + 1, FRAME_COUNT));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onActiveIndexChange(wrapMod(activeIndex - 1, FRAME_COUNT));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onActiveIndexChange(wrapMod(activeIndex + 1, FRAME_COUNT));
    }
  };

  if (fallbackActive) {
    return (
      <div className={`relative w-full h-full ${className}`}>
        <StaticFallback
          mode={mode}
          activeIndex={activeIndex}
          onSelect={onActiveIndexChange}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      role="region"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      style={{
        touchAction: 'pan-y',
        cursor: isDraggingUi ? 'grabbing' : isHoveringCard ? 'pointer' : 'grab',
      }}
      className={`relative w-full h-full select-none rounded-[3px] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/50 ${className}`}
      aria-label="Interactive 3D Storyboard Frame Stack. Swipe, drag, click cards, or use Left and Right arrow keys."
    />
  );
}
