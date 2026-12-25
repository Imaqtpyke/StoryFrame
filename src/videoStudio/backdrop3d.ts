import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Backdrop3DMode } from './types';

function detectSoftwareWebGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const rendererStr = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

export class StudioBackdrop3DRenderer {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private canvas: HTMLCanvasElement;
  private isSoftwareGl = false;
  private disposed = false;

  private gridGroup: THREE.Group;
  private panelsGroup: THREE.Group;
  private ringsGroup: THREE.Group;
  private panels: THREE.Mesh[] = [];
  private rings: THREE.Mesh[] = [];

  private gridMat: THREE.LineBasicMaterial;
  private panelMat: THREE.MeshStandardMaterial;
  private ringMat: THREE.MeshStandardMaterial;
  private accentRingMat: THREE.MeshStandardMaterial;
  private currentAccentHex = '';
  private currentBgHex = '';

  constructor(width: number, height: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.max(64, Math.floor(width));
    this.canvas.height = Math.max(64, Math.floor(height));

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c0c0b');
    this.scene.fog = new THREE.FogExp2('#0c0c0b', 0.045);

    this.camera = new THREE.PerspectiveCamera(46, width / Math.max(1, height), 0.1, 100);
    this.camera.position.set(0, 2.2, 8.5);
    this.camera.lookAt(0, 0.2, 0);

    // Three-point light setup for crisp metallic/glass separation
    const hemi = new THREE.HemisphereLight('#c8d8f0', '#24201c', 1.1);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight('#fff2df', 2.0);
    key.position.set(6, 9, 7);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight('#8ab4f8', 0.9);
    rim.position.set(-7, 4, -6);
    this.scene.add(rim);

    // Mode 1: Neon perspective grid
    this.gridGroup = new THREE.Group();
    this.gridMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#22c55e'),
      transparent: true,
      opacity: 0.42,
    });
    const gridGeo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const extent = 26;
    const step = 1.6;
    for (let x = -extent; x <= extent; x += step) {
      verts.push(x, -2.1, -26, x, -2.1, 12);
    }
    for (let z = -26; z <= 12; z += step) {
      verts.push(-extent, -2.1, z, extent, -2.1, z);
    }
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const gridLines = new THREE.LineSegments(gridGeo, this.gridMat);
    this.gridGroup.add(gridLines);

    const floorGeo = new THREE.PlaneGeometry(60, 60);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#111211',
      roughness: 0.85,
      metalness: 0.25,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2.14;
    this.gridGroup.add(floor);
    this.scene.add(this.gridGroup);

    // Mode 2: Floating glass panels
    this.panelsGroup = new THREE.Group();
    this.panelMat = new THREE.MeshStandardMaterial({
      color: '#1e201e',
      roughness: 0.22,
      metalness: 0.72,
      transparent: true,
      opacity: 0.82,
    });
    const panelGeo = new THREE.BoxGeometry(2.1, 1.35, 0.08);
    const panelCoords: Array<[number, number, number]> = [
      [-3.2, 1.3, -2.2],
      [3.1, 1.1, -3.1],
      [-2.1, -0.9, -4.4],
      [2.6, -0.8, -1.6],
      [0.2, 2.2, -5.0],
      [0.0, -1.2, -3.4],
    ];
    panelCoords.forEach(([x, y, z], idx) => {
      const mesh = new THREE.Mesh(panelGeo, this.panelMat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(0.1 * (idx % 2 === 0 ? 1 : -1), 0.35 * (idx % 3 - 1), 0);
      this.panels.push(mesh);
      this.panelsGroup.add(mesh);
    });
    this.scene.add(this.panelsGroup);

    // Mode 3: Orbital rings
    this.ringsGroup = new THREE.Group();
    this.ringMat = new THREE.MeshStandardMaterial({
      color: '#2c3035',
      roughness: 0.3,
      metalness: 0.85,
    });
    this.accentRingMat = new THREE.MeshStandardMaterial({
      color: '#22c55e',
      roughness: 0.25,
      metalness: 0.7,
      emissive: '#22c55e',
      emissiveIntensity: 0.32,
    });
    const ringSpecs = [
      { r: 2.3, t: 0.045, accent: true },
      { r: 3.1, t: 0.035, accent: false },
      { r: 3.9, t: 0.028, accent: false },
    ];
    ringSpecs.forEach(({ r, t, accent }, idx) => {
      const geo = new THREE.TorusGeometry(r, t, 14, 72);
      const mesh = new THREE.Mesh(geo, accent ? this.accentRingMat : this.ringMat);
      mesh.rotation.set(Math.PI * 0.36 + idx * 0.24, idx * 0.45, 0);
      this.rings.push(mesh);
      this.ringsGroup.add(mesh);
    });
    this.scene.add(this.ringsGroup);

    this.initRenderer(width, height);
  }

  private initRenderer(width: number, height: number): void {
    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      const gl = renderer.getContext();
      this.isSoftwareGl = detectSoftwareWebGl(gl);
      renderer.setPixelRatio(1);
      renderer.setSize(Math.max(64, Math.floor(width)), Math.max(64, Math.floor(height)), false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = false;

      if (!this.isSoftwareGl) {
        this.pmrem = new THREE.PMREMGenerator(renderer);
        this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
        this.scene.environment = this.envRT.texture;
      }
      this.renderer = renderer;
    } catch (err) {
      console.warn('3D backdrop unavailable, using 2D gradient fallback:', err);
      this.renderer = null;
    }
  }

  public isAvailable(): boolean {
    return Boolean(this.renderer) && !this.disposed;
  }

  public resize(width: number, height: number): void {
    if (!this.renderer || this.disposed) return;
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  public renderToCanvas(
    mode: Backdrop3DMode,
    timeSec: number,
    bgHex: string,
    accentHex: string,
    width: number,
    height: number
  ): HTMLCanvasElement | null {
    if (!this.renderer || this.disposed || mode === 'none') return null;

    this.resize(width, height);

    if (this.currentBgHex !== bgHex) {
      this.currentBgHex = bgHex;
      const bg = new THREE.Color(bgHex);
      this.scene.background = bg;
      this.scene.fog = new THREE.FogExp2(bg, 0.048);
    }
    if (this.currentAccentHex !== accentHex) {
      this.currentAccentHex = accentHex;
      const ac = new THREE.Color(accentHex);
      this.gridMat.color.copy(ac);
      this.accentRingMat.color.copy(ac);
      this.accentRingMat.emissive.copy(ac);
    }

    this.gridGroup.visible = mode === 'neon_grid';
    this.panelsGroup.visible = mode === 'floating_panels';
    this.ringsGroup.visible = mode === 'orbital_rings';

    if (mode === 'neon_grid') {
      const driftZ = (timeSec * 1.1) % 1.6;
      this.gridGroup.position.z = driftZ;
      this.camera.position.set(Math.sin(timeSec * 0.25) * 0.7, 1.9 + Math.cos(timeSec * 0.2) * 0.15, 7.6);
      this.camera.lookAt(0, -0.35, -6);
    } else if (mode === 'floating_panels') {
      this.panels.forEach((mesh, idx) => {
        const phase = idx * 1.15;
        mesh.position.y += 0;
        mesh.rotation.y = 0.28 * Math.sin(timeSec * 0.45 + phase) + (idx % 3 - 1) * 0.22;
        mesh.rotation.x = 0.12 * Math.cos(timeSec * 0.35 + phase);
      });
      this.panelsGroup.position.y = Math.sin(timeSec * 0.38) * 0.24;
      this.camera.position.set(Math.sin(timeSec * 0.22) * 1.1, 0.4, 7.8);
      this.camera.lookAt(0, 0.1, -2.5);
    } else if (mode === 'orbital_rings') {
      this.rings.forEach((ring, idx) => {
        ring.rotation.z = timeSec * (0.18 + idx * 0.08) * (idx % 2 === 0 ? 1 : -1);
        ring.rotation.x = Math.PI * 0.34 + idx * 0.22 + Math.sin(timeSec * 0.28 + idx) * 0.1;
      });
      this.camera.position.set(Math.cos(timeSec * 0.2) * 0.65, Math.sin(timeSec * 0.22) * 0.45, 8.2);
      this.camera.lookAt(0, 0, 0);
    }

    this.renderer.render(this.scene, this.camera);
    return this.canvas;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
    this.envRT?.dispose();
    this.pmrem?.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }
}
