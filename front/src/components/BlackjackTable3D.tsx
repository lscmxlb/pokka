import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ClientBlackjackPlayer, ClientBlackjackState } from '@poker/protocol';
import { breakdownChips, CHIP_DENOMS } from '../lib/chips';
import {
  cardTexture,
  chipFaceTexture,
  chipSideTexture,
  feltTexture,
  radialShadowTexture,
  roundedRect,
} from '../lib/tableTextures3d';
import type { DealerAction } from './DealerFigure';
import { cartoonAvatarTexture } from '../lib/cartoonAvatars3d';
import dealerIdleUrl from '../assets/dealer-idle.webp';
import dealerDealUrl from '../assets/dealer-deal.webp';

interface BlackjackTable3DProps {
  state: ClientBlackjackState;
  felt: string;
  feltDark: string;
  dealerAction: DealerAction;
  onFallback: (reason: string) => void;
  compact?: boolean;
  landscape?: boolean;
}

interface DealAnim {
  mesh: THREE.Mesh;
  start: number;
  duration: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  rotZFrom: number;
  rotZTo: number;
  rotXFrom: number;
  scaleFrom: number;
  scaleTo: number;
}

const CARD_W = 0.36;
const CARD_H = 0.504;
const CARD_Y = 0.108;
const DEALER_SCALE = 1.04;
const PLAYER_SCALE = 0.58;
const DEALER_SCALE_COMPACT = 1.3;
const PLAYER_SCALE_COMPACT = 0.9;
const CHIP_R = 0.095;
const CHIP_H = 0.026;
const CHIP_Y_STEP = 0.028;
const CHIP_COL_STEP = 0.17;
const DEALER_Z = -1.0;
const DEALER_PHOTO_W = 1.12;
const DEALER_PHOTO_H = DEALER_PHOTO_W * (1008 / 800);
const DEALER_BASE_Y = 0.04 + DEALER_PHOTO_H / 2;
const MAX_SEATS = 7;
const MAX_HANDS = 2;
const MAX_HAND_CARDS = 10;
const MAX_DEALER_CARDS = 12;
const CAM_LOOK = new THREE.Vector3(0, 0.5, -0.16);
const CAM_DIR_HOME = new THREE.Vector3(0, 1.52, 3.42).normalize();
const CAM_DIST_HOME = 3.82;
const CAM_LOOK_COMPACT = new THREE.Vector3(0, 0.52, -0.12);
const CAM_DIR_COMPACT = new THREE.Vector3(0, 1.9, 3.15).normalize();
const CAM_DIST_COMPACT = 4.75;
const CAM_LOOK_LANDSCAPE = new THREE.Vector3(0, 0.45, -0.14);
const CAM_DIR_LANDSCAPE = new THREE.Vector3(0, 1.75, 3.25).normalize();
const CAM_DIST_LANDSCAPE = 3.5;
const LANDSCAPE_SEAT_SLOTS: Record<number, Array<{ x: number; z: number }>> = {
  1: [{ x: 0, z: 0.62 }],
  2: [
    { x: 0, z: 0.62 },
    { x: -1.28, z: -0.05 },
  ],
  3: [
    { x: 0, z: 0.62 },
    { x: -1.36, z: -0.08 },
    { x: 1.36, z: -0.08 },
  ],
  4: [
    { x: 0, z: 0.62 },
    { x: -1.36, z: -0.38 },
    { x: 1.36, z: -0.38 },
    { x: -1.26, z: 0.58 },
  ],
  5: [
    { x: 0, z: 0.62 },
    { x: -1.36, z: -0.38 },
    { x: 1.36, z: -0.38 },
    { x: -1.26, z: 0.58 },
    { x: 1.26, z: 0.58 },
  ],
  6: [
    { x: 0, z: 0.62 },
    { x: -1.36, z: -0.42 },
    { x: 1.36, z: -0.42 },
    { x: -1.5, z: 0.1 },
    { x: 1.5, z: 0.1 },
    { x: 1.2, z: 0.6 },
  ],
  7: [
    { x: 0, z: 0.62 },
    { x: -1.36, z: -0.42 },
    { x: 1.36, z: -0.42 },
    { x: -1.5, z: 0.1 },
    { x: 1.5, z: 0.1 },
    { x: -1.2, z: 0.6 },
    { x: 1.2, z: 0.6 },
  ],
};

function gameLabelTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 384;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, W, H);
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, 'rgba(255,232,170,0.95)');
    grad.addColorStop(0.5, 'rgba(212,168,83,0.85)');
    grad.addColorStop(1, 'rgba(255,232,170,0.95)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 8;
    roundedRect(ctx, 36, 132, W - 72, 120, 60);
    ctx.stroke();
    ctx.fillStyle = grad;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 74px Georgia, "Times New Roman", serif';
    ctx.fillText('BLACKJACK · 21', W / 2, 176);
    ctx.font = '600 30px Georgia, "Times New Roman", serif';
    ctx.fillStyle = 'rgba(240,217,166,0.9)';
    ctx.fillText('BLACKJACK PAYS 3 TO 2  ·  DEALER STANDS ON 17', W / 2, 232);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function dealerHaloTexture(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, S, S);
    const g = ctx.createRadialGradient(S / 2, S * 0.42, 20, S / 2, S * 0.5, S * 0.5);
    g.addColorStop(0, 'rgba(255, 224, 170, 0.42)');
    g.addColorStop(0.45, 'rgba(212, 168, 83, 0.16)');
    g.addColorStop(1, 'rgba(212, 168, 83, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function seatPosition(seatIndex: number, maxPlayers: number, seatCount = maxPlayers): { x: number; z: number } {
  const count = Math.max(1, seatCount);
  const idx = Math.min(Math.max(0, seatIndex), count - 1);
  const t = count === 1 ? 0.5 : idx / (count - 1);
  const x = -1.24 + 2.48 * t;
  const z = 0.94 - 0.52 * Math.pow(2 * t - 1, 2);
  return { x, z };
}

function playerLabelTexture(
  player: ClientBlackjackPlayer,
  phase: ClientBlackjackState['phase'],
  isTurn: boolean,
): THREE.CanvasTexture {
  const W = 512;
  const H = 196;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, W, H);
    roundedRect(ctx, 10, 10, W - 20, H - 20, 38);
    ctx.fillStyle = isTurn ? 'rgba(18,44,34,0.94)' : 'rgba(7,20,15,0.82)';
    ctx.fill();
    ctx.strokeStyle = isTurn ? '#d4a853' : phase === 'settled' && (player.net > 0) ? '#5fbf8f' : 'rgba(212,168,83,0.4)';
    ctx.lineWidth = isTurn ? 7 : 4;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#eef3ec';
    ctx.font = '700 50px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
    const shortName = player.name.length > 9 ? `${player.name.slice(0, 8)}…` : player.name;
    ctx.fillText(shortName, W / 2, 66);
    ctx.fillStyle = '#f0d9a6';
    ctx.font = '700 42px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`◉ ${Math.round(player.stack).toLocaleString('zh-CN')}`, W / 2, 124);
    if (phase === 'settled' && player.net !== 0) {
      ctx.fillStyle = player.net > 0 ? '#5fbf8f' : '#e06c5f';
      ctx.font = '800 36px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
      const netText = `${player.net > 0 ? '+' : ''}${Math.round(player.net).toLocaleString('zh-CN')}`;
      ctx.fillText(netText, W / 2, 166);
    } else if (player.isBot) {
      ctx.fillStyle = '#b79cff';
      ctx.font = '600 30px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('电脑陪玩', W / 2, 166);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function dealerTagTexture(): THREE.CanvasTexture {
  const W = 512;
  const H = 120;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    roundedRect(ctx, 12, 18, W - 24, H - 36, 42);
    ctx.fillStyle = 'rgba(7,19,14,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(212,168,83,0.65)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#f0d9a6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 44px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('荷官 · 小雅', W / 2, H / 2 + 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export default function BlackjackTable3D({
  state,
  felt,
  feltDark,
  dealerAction,
  onFallback,
  compact = false,
  landscape = false,
}: BlackjackTable3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onFallbackRef = useRef(onFallback);
  onFallbackRef.current = onFallback;

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    camDir: THREE.Vector3;
    camLook: THREE.Vector3;
    camDist: number;
    feltMat: THREE.MeshStandardMaterial;
    dealerGroup: THREE.Group;
    dealerIdle: THREE.Mesh;
    dealerDeal: THREE.Mesh;
    dealerBlend: number;
    dealerLight: THREE.PointLight;
    dealerTag: THREE.Sprite;
    seatGroup: THREE.Group;
    chipGroup: THREE.Group;
    chipGeo: THREE.CylinderGeometry;
    chipMats: Map<number, THREE.Material[]>;
    shadowGeo: THREE.PlaneGeometry;
    shadowMat: THREE.MeshBasicMaterial;
    baseGeo: THREE.CylinderGeometry;
    baseTrimGeo: THREE.TorusGeometry;
    baseMat: THREE.MeshStandardMaterial;
    turnMat: THREE.MeshStandardMaterial;
    trimMat: THREE.MeshStandardMaterial;
    cardGeo: THREE.PlaneGeometry;
    dealerCardMeshes: THREE.Mesh[];
    playerCardMeshes: THREE.Mesh[][][];
    dealAnims: DealAnim[];
  } | null>(null);

  const textureCache = useRef(new Map<string, THREE.Texture>());
  const prevCardsRef = useRef<{ round: number; cards: Map<string, string> }>({
    round: -1,
    cards: new Map(),
  });
  const actionRef = useRef<{ action: DealerAction; since: number }>({ action: 'idle', since: 0 });
  useEffect(() => {
    actionRef.current = { action: dealerAction, since: performance.now() };
  }, [dealerAction]);

  const compactRef = useRef(compact);
  const landscapeRef = useRef(landscape);
  const resizeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    compactRef.current = compact;
    landscapeRef.current = landscape;
    resizeRef.current?.();
  }, [compact, landscape]);

  // Initialize scene once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch {
      onFallbackRef.current('3D 渲染初始化失败，已自动切换为 2D 牌桌');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.className = 'block h-full w-full';
    renderer.domElement.setAttribute('aria-label', '3D 21点牌桌与荷官');
    renderer.domElement.dataset.testid = 'blackjack-table-3d-canvas';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 90);
    const camDir = CAM_DIR_HOME.clone();
    const camLook = CAM_LOOK.clone();
    let camDist = CAM_DIST_HOME;
    camera.position.copy(camLook).addScaledVector(camDir, camDist);
    camera.lookAt(camLook);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new RoomEnvironment();
    const envTarget = pmrem.fromScene(envScene, 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();
    (envScene as unknown as { dispose?: () => void }).dispose?.();

    const onContextLost = (event: Event) => {
      event.preventDefault();
      onFallbackRef.current('3D 渲染上下文丢失，已自动切换为 2D 牌桌');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    scene.add(new THREE.HemisphereLight(0xfff5e4, 0x0a1813, 0.82));
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    keyLight.position.set(-2.4, 5.8, 3.4);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xa9c7ff, 0.48);
    fillLight.position.set(3.2, 2.8, -2.4);
    scene.add(fillLight);
    const goldLight = new THREE.PointLight(0xffd58a, 4.2, 10, 2);
    goldLight.position.set(-2.6, 2.2, 1.6);
    scene.add(goldLight);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(7, 60),
      new THREE.MeshStandardMaterial({ color: 0x020a07, roughness: 1, metalness: 0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.17;
    scene.add(floor);

    const table = new THREE.Group();
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 0.2, 72),
      new THREE.MeshStandardMaterial({ color: 0x33200f, roughness: 0.42, metalness: 0.35, envMapIntensity: 0.6 }),
    );
    rail.scale.set(1.72, 1, 1.14);
    rail.position.y = -0.06;
    table.add(rail);

    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.045, 14, 120),
      new THREE.MeshStandardMaterial({ color: 0xc9a45c, roughness: 0.24, metalness: 0.9, envMapIntensity: 1.1 }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.scale.set(1.64, 1.06, 1);
    trim.position.y = 0.045;
    table.add(trim);

    const feltTex = feltTexture();
    textureCache.current.set('felt', feltTex);
    const feltMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(felt || '#0f3b2d'),
      map: feltTex,
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.15,
    });
    const feltMesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.09, 72), feltMat);
    feltMesh.scale.set(1.57, 1, 1.0);
    feltMesh.position.y = 0.045;
    table.add(feltMesh);

    const innerLine = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.012, 8, 120),
      new THREE.MeshStandardMaterial({ color: 0xd4a853, roughness: 0.35, metalness: 0.8 }),
    );
    innerLine.rotation.x = Math.PI / 2;
    innerLine.scale.set(1.48, 0.9, 1);
    innerLine.position.y = 0.096;
    table.add(innerLine);

    const labelTex = gameLabelTexture();
    textureCache.current.set('game-label', labelTex);
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 0.47),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, opacity: 0.62, depthWrite: false, toneMapped: false }),
    );
    label.rotation.x = -Math.PI / 2;
    label.position.set(0, 0.098, 0.24);
    table.add(label);
    scene.add(table);

    // Realistic photo-cutout dealer (face cropped out of frame, original artwork).
    const dealerGroup = new THREE.Group();
    dealerGroup.position.set(0, 0, DEALER_Z);

    const textureLoader = new THREE.TextureLoader();
    const loadDealerTexture = (url: string) => {
      const tex = textureLoader.load(url);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      return tex;
    };
    const idleTex = loadDealerTexture(dealerIdleUrl);
    const dealTex = loadDealerTexture(dealerDealUrl);
    textureCache.current.set('dealer-idle', idleTex);
    textureCache.current.set('dealer-deal', dealTex);

    const haloCanvasTex = dealerHaloTexture();
    textureCache.current.set('dealer-halo', haloCanvasTex);
    const halo = new THREE.Mesh(
      new THREE.PlaneGeometry(2.7, 2.35),
      new THREE.MeshBasicMaterial({
        map: haloCanvasTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    halo.position.set(0, 0.98, -0.06);
    halo.renderOrder = 1;
    dealerGroup.add(halo);

    const dealerPhotoGeo = new THREE.PlaneGeometry(DEALER_PHOTO_W, DEALER_PHOTO_H);
    const makeDealerPhoto = (map: THREE.Texture) =>
      new THREE.Mesh(
        dealerPhotoGeo,
        new THREE.MeshBasicMaterial({
          map,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
          side: THREE.DoubleSide,
        }),
      );
    const dealerIdle = makeDealerPhoto(idleTex);
    dealerIdle.position.set(0, DEALER_BASE_Y, 0);
    dealerIdle.renderOrder = 4;
    dealerGroup.add(dealerIdle);
    const dealerDeal = makeDealerPhoto(dealTex);
    dealerDeal.position.set(0, DEALER_BASE_Y, 0.002);
    dealerDeal.material.opacity = 0;
    dealerDeal.renderOrder = 5;
    dealerGroup.add(dealerDeal);

    const dealerLight = new THREE.PointLight(0xffd9a0, 2.2, 4.8, 2);
    dealerLight.position.set(0, 1.55, 0.75);
    dealerGroup.add(dealerLight);

    const dealerTagTex = dealerTagTexture();
    textureCache.current.set('dealer-tag', dealerTagTex);
    const dealerTag = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: dealerTagTex, transparent: true, depthWrite: false }),
    );
    dealerTag.scale.set(0.92, 0.215, 1);
    dealerTag.position.set(0, 1.71, 0.3);
    dealerGroup.add(dealerTag);
    scene.add(dealerGroup);

    const seatGroup = new THREE.Group();
    scene.add(seatGroup);
    const chipGroup = new THREE.Group();
    scene.add(chipGroup);

    // Shared classic four-color PBR chips with textured faces and rim (same as Hold'em 3D).
    const chipGeo = new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, 48);
    const shadowTex = radialShadowTexture();
    textureCache.current.set('shadow', shadowTex);
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const chipMats = new Map<number, THREE.Material[]>();
    for (const denom of CHIP_DENOMS) {
      const sideTex = chipSideTexture(denom.value);
      textureCache.current.set(`chip-side:${denom.value}`, sideTex);
      const faceTex = chipFaceTexture(denom.value);
      textureCache.current.set(`chip:${denom.value}`, faceTex);
      const isGold = denom.value === 1000;
      const side = new THREE.MeshStandardMaterial({
        map: sideTex,
        roughness: isGold ? 0.34 : 0.58,
        metalness: isGold ? 0.42 : 0.06,
        envMapIntensity: isGold ? 0.9 : 0.35,
      });
      const face = new THREE.MeshStandardMaterial({
        map: faceTex,
        roughness: isGold ? 0.36 : 0.52,
        metalness: isGold ? 0.32 : 0.05,
        envMapIntensity: isGold ? 0.9 : 0.3,
      });
      chipMats.set(denom.value, [side, face, face]);
    }
    const baseGeo = new THREE.CylinderGeometry(0.155, 0.168, 0.032, 48);
    const baseTrimGeo = new THREE.TorusGeometry(0.154, 0.0055, 8, 64);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x16261f,
      roughness: 0.55,
      metalness: 0.2,
      envMapIntensity: 0.4,
    });
    const turnMat = new THREE.MeshStandardMaterial({
      color: 0xffd978,
      emissive: 0xd4a853,
      emissiveIntensity: 0.85,
      roughness: 0.3,
      metalness: 0.5,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xc9a45c,
      roughness: 0.28,
      metalness: 0.9,
      envMapIntensity: 1.1,
    });

    const cardGeo = new THREE.PlaneGeometry(CARD_W, CARD_H);
    const makeCardMesh = () =>
      new THREE.Mesh(
        cardGeo,
        new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, toneMapped: false }),
      );
    const dealerCardMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < MAX_DEALER_CARDS; i += 1) {
      const mesh = makeCardMesh();
      mesh.visible = false;
      scene.add(mesh);
      dealerCardMeshes.push(mesh);
    }
    const playerCardMeshes: THREE.Mesh[][][] = [];
    for (let s = 0; s < MAX_SEATS; s += 1) {
      const hands: THREE.Mesh[][] = [];
      for (let h = 0; h < MAX_HANDS; h += 1) {
        const cards: THREE.Mesh[] = [];
        for (let c = 0; c < MAX_HAND_CARDS; c += 1) {
          const mesh = makeCardMesh();
          mesh.visible = false;
          scene.add(mesh);
          cards.push(mesh);
        }
        hands.push(cards);
      }
      playerCardMeshes.push(hands);
    }

    const resize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      const isCompact = compactRef.current;
      const isLandscape = landscapeRef.current && camera.aspect > 1.35;
      const look = isLandscape ? CAM_LOOK_LANDSCAPE : isCompact ? CAM_LOOK_COMPACT : CAM_LOOK;
      const dir = isLandscape ? CAM_DIR_LANDSCAPE : isCompact ? CAM_DIR_COMPACT : CAM_DIR_HOME;
      camLook.copy(look);
      camDir.copy(dir);
      const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
      const needWidth = 1.72 / (tanHalf * Math.max(0.45, camera.aspect));
      camDist = Math.max(
        isLandscape ? CAM_DIST_LANDSCAPE : isCompact ? CAM_DIST_COMPACT : CAM_DIST_HOME,
        needWidth,
      );
      if (sceneRef.current) {
        sceneRef.current.camDist = camDist;
        sceneRef.current.camLook.copy(camLook);
        sceneRef.current.camDir.copy(camDir);
      }
      camera.position.copy(look).addScaledVector(dir, camDist);
      camera.lookAt(look);
      camera.updateProjectionMatrix();
    };
    resizeRef.current = resize;
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    sceneRef.current = {
      renderer,
      scene,
      camera,
      camDir,
      camLook,
      camDist,
      feltMat,
      dealerGroup,
      dealerIdle,
      dealerDeal,
      dealerBlend: 0,
      dealerLight,
      dealerTag,
      seatGroup,
      chipGroup,
      chipGeo,
      chipMats,
      shadowGeo,
      shadowMat,
      baseGeo,
      baseTrimGeo,
      baseMat,
      turnMat,
      trimMat,
      cardGeo,
      dealerCardMeshes,
      playerCardMeshes,
      dealAnims: [],
    };

    let frameId = 0;
    const started = performance.now();
    let lastFrame = started;
    const render = (nowMs: number) => {
      const ctx = sceneRef.current;
      if (!ctx) return;
      const dt = Math.min(0.06, Math.max(0.001, (nowMs - lastFrame) / 1000));
      lastFrame = nowMs;
      const t = (nowMs - started) / 1000;
      camera.position.copy(ctx.camLook).addScaledVector(ctx.camDir, ctx.camDist);
      camera.position.x += Math.sin(t * 0.35) * 0.055;
      camera.position.y += Math.sin(t * 0.5) * 0.025;
      camera.lookAt(ctx.camLook);

      const act = actionRef.current;
      const elapsed = nowMs - act.since;
      let lean = 0;
      let scalePulse = 0;
      let glow = 2.0 + Math.sin(t * 1.8) * 0.22;
      let targetBlend = 0;
      if (act.action === 'deal' && elapsed < 620) {
        const p = Math.min(1, elapsed / 620);
        targetBlend = 1;
        lean = Math.sin(p * Math.PI) * 0.07;
        glow = 2.2 + Math.sin(p * Math.PI) * 2.0;
      } else if (act.action === 'reveal' && elapsed < 950) {
        const p = Math.min(1, elapsed / 950);
        targetBlend = 0;
        scalePulse = Math.sin(p * Math.PI) * 0.028;
        glow = 2.2 + Math.sin(p * Math.PI) * 3.6;
      } else if (act.action === 'payout' && elapsed < 950) {
        const p = Math.min(1, elapsed / 950);
        targetBlend = 1;
        lean = Math.sin(p * Math.PI * 2) * 0.035;
        glow = 2.2 + Math.sin(p * Math.PI) * 2.2;
      }
      ctx.dealerBlend += (targetBlend - ctx.dealerBlend) * Math.min(1, dt * 11);
      (ctx.dealerDeal.material as THREE.MeshBasicMaterial).opacity = ctx.dealerBlend;
      (ctx.dealerIdle.material as THREE.MeshBasicMaterial).opacity = 1 - ctx.dealerBlend;
      const breathe = Math.sin(t * 1.25) * 0.006;
      ctx.dealerIdle.position.y = DEALER_BASE_Y + breathe;
      ctx.dealerDeal.position.y = DEALER_BASE_Y + breathe + 0.012;
      ctx.dealerGroup.position.z = DEALER_Z + lean;
      ctx.dealerGroup.scale.setScalar(1 + scalePulse + Math.sin(t * 1.1) * 0.0035);
      ctx.dealerTag.visible = !landscapeRef.current;
      ctx.dealerLight.intensity = glow;

      for (let i = ctx.dealAnims.length - 1; i >= 0; i -= 1) {
        const anim = ctx.dealAnims[i];
        if (nowMs < anim.start) {
          anim.mesh.visible = false;
          continue;
        }
        anim.mesh.visible = true;
        const p = Math.max(0, Math.min(1, (nowMs - anim.start) / anim.duration));
        const ease = 1 - Math.pow(1 - p, 3);
        anim.mesh.position.set(
          anim.from.x + (anim.to.x - anim.from.x) * ease,
          anim.from.y + (anim.to.y - anim.from.y) * ease + Math.sin(p * Math.PI) * 0.24,
          anim.from.z + (anim.to.z - anim.from.z) * ease,
        );
        anim.mesh.rotation.x = anim.rotXFrom + (-Math.PI / 2 - anim.rotXFrom) * ease;
        anim.mesh.rotation.z = anim.rotZFrom + (anim.rotZTo - anim.rotZFrom) * ease;
        const scale = anim.scaleFrom + (anim.scaleTo - anim.scaleFrom) * ease;
        anim.mesh.scale.setScalar(scale);
        if (p >= 1) {
          anim.mesh.position.copy(anim.to);
          anim.mesh.rotation.x = -Math.PI / 2;
          anim.mesh.rotation.z = anim.rotZTo;
          anim.mesh.scale.setScalar(anim.scaleTo);
          ctx.dealAnims.splice(i, 1);
        }
      }

      renderer.render(scene, camera);
      frameId = requestAnimationFrame(render);
    };
    frameId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
      resizeRef.current = null;
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
      for (const tex of textureCache.current.values()) tex.dispose();
      textureCache.current.clear();
      envTarget.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
      chipGeo.dispose();
      baseGeo.dispose();
      baseTrimGeo.dispose();
      shadowGeo.dispose();
      dealerPhotoGeo.dispose();
      cardGeo.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Update dynamic content whenever blackjack state or theme colors change.
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const cache = textureCache.current;
    const getTexture = (key: string, factory: () => THREE.Texture) => {
      let tex = cache.get(key);
      if (!tex) {
        tex = factory();
        cache.set(key, tex);
      }
      return tex;
    };
    ctx.feltMat.color.set(felt || '#0f3b2d');
    void feltDark;

    const nowMs = performance.now();
    const prev = prevCardsRef.current;
    const sameRound = prev.round === state.roundNumber;
    const prevMap = sameRound ? prev.cards : new Map<string, string>();
    const nextMap = new Map<string, string>();
    const desiredMeshes = new Set<THREE.Mesh>();
    const nextAnims = ctx.dealAnims.filter((a) => a.mesh.visible);

    const offscreen = new THREE.Vector3(0, -10, 0);
    for (const mesh of ctx.dealerCardMeshes) {
      if (!desiredMeshes.has(mesh)) {
        mesh.visible = false;
      }
    }
    for (const seat of ctx.playerCardMeshes) {
      for (const hand of seat) {
        for (const mesh of hand) {
          if (!desiredMeshes.has(mesh)) mesh.visible = false;
        }
      }
    }

    const scheduleDeal = (
      mesh: THREE.Mesh,
      key: string,
      card: string,
      faceDown: boolean,
      target: THREE.Vector3,
      rotZTo: number,
      scaleTo: number,
      delay: number,
    ) => {
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map = faceDown
        ? getTexture('back', () => cardTexture(null, true))
        : getTexture(`c:${card}`, () => cardTexture(card));
      mat.needsUpdate = true;
      desiredMeshes.add(mesh);
      mesh.rotation.order = 'XYZ';
      const cardChanged = prevMap.get(key) !== (faceDown ? '__back__' : card);
      const existingIdx = nextAnims.findIndex((a) => a.mesh === mesh);
      if (cardChanged) {
        if (existingIdx >= 0) nextAnims.splice(existingIdx, 1);
        const from = new THREE.Vector3(-0.14, 0.74, -0.92);
        mesh.visible = false;
        mesh.position.copy(from);
        mesh.scale.setScalar(scaleTo * 0.72);
        nextAnims.push({
          mesh,
          start: nowMs + delay,
          duration: 360,
          from,
          to: target.clone(),
          rotZFrom: rotZTo - 0.75,
          rotZTo,
          rotXFrom: -0.4,
          scaleFrom: scaleTo * 0.72,
          scaleTo,
        });
      } else if (existingIdx < 0) {
        mesh.visible = true;
        mesh.position.copy(target);
        mesh.rotation.set(-Math.PI / 2, 0, rotZTo);
        mesh.scale.setScalar(scaleTo);
      }
    };

    // Dealer cards.
    const dealerY = CARD_Y + 0.008;
    const dealerZ = -0.24;
    const dealerScale = compact ? DEALER_SCALE_COMPACT : DEALER_SCALE;
    const dealerItems: Array<{ key: string; card: string; faceDown: boolean }> = [];
    if (state.phase !== 'waiting' && state.phase !== 'betting') {
      state.dealerCards.forEach((card, i) => {
        dealerItems.push({ key: `d:${i}`, card, faceDown: false });
      });
      if (state.dealerHoleHidden && state.dealerCards.length >= 1) {
        dealerItems.push({ key: 'd:1', card: '', faceDown: true });
      }
    }
    const dealerStep = 0.36 * dealerScale;
    dealerItems.forEach((item, i) => {
      const mesh = ctx.dealerCardMeshes[i];
      if (!mesh) return;
      const x = (i - (dealerItems.length - 1) / 2) * dealerStep;
      const target = new THREE.Vector3(x, dealerY + i * 0.002, dealerZ);
      scheduleDeal(mesh, item.key, item.card, item.faceDown, target, (i - (dealerItems.length - 1) / 2) * 0.02, dealerScale, 60 + i * 70);
      nextMap.set(item.key, item.faceDown ? '__back__' : item.card);
    });

    // Player cards.
    const seatedPlayers = state.players
      .filter((p) => p.seatIndex >= 0 && p.seatIndex < MAX_SEATS)
      .sort((a, b) => a.seatIndex - b.seatIndex);
    const seatedCount = Math.max(1, seatedPlayers.length);
    const seatOrder = new Map(seatedPlayers.map((p, i) => [p.id, i]));
    const landSlots = LANDSCAPE_SEAT_SLOTS[Math.min(7, Math.max(1, seatedCount))];
    const landAssign = seatedPlayers.map((_, i) => i);
    const viewerSeatOrder = state.viewer
      ? seatedPlayers.findIndex((p) => p.id === state.viewer?.playerId)
      : -1;
    if (viewerSeatOrder >= 0) {
      let centerSlot = 0;
      for (let i = 1; i < landSlots.length; i += 1) {
        if (Math.abs(landSlots[i].x) < Math.abs(landSlots[centerSlot].x)) centerSlot = i;
      }
      [landAssign[viewerSeatOrder], landAssign[centerSlot]] = [
        landAssign[centerSlot],
        landAssign[viewerSeatOrder],
      ];
    }
    const seatWorld = (p: ClientBlackjackState['players'][number]): { x: number; z: number } => {
      const idx = seatOrder.get(p.id) ?? Math.max(0, p.seatIndex);
      if (landscape) return landSlots[landAssign[idx] % landSlots.length];
      return seatPosition(idx, state.maxPlayers, seatedCount);
    };
    const playerScale = landscape ? 0.62 : compact ? PLAYER_SCALE_COMPACT : PLAYER_SCALE;
    for (const p of state.players) {
      if (p.seatIndex < 0 || p.seatIndex >= MAX_SEATS) continue;
      const pos = seatWorld(p);
      const showCards = state.phase !== 'waiting' && state.phase !== 'betting';
      const baseX = pos.x * (landscape ? 0.92 : compact ? 0.84 : 0.86);
      const baseZ = pos.z * (landscape ? 0.86 : compact ? 0.64 : 0.8);
      const handCount = p.hands.length;
      const hideOwnCards = landscape && state.viewer?.playerId === p.id;
      p.hands.forEach((hand, hi) => {
        if (hi >= MAX_HANDS) return;
        if (!showCards) return;
        const len = Math.min(hand.cards.length, MAX_HAND_CARDS);
        const step = CARD_W * playerScale * (compact ? 0.7 : 0.62);
        const handShift =
          handCount > 1 ? (hi === 0 ? -1 : 1) * CARD_W * playerScale * (compact ? 0.95 : 1.1) : 0;
        hand.cards.slice(0, len).forEach((card, ci) => {
          const mesh = ctx.playerCardMeshes[p.seatIndex][hi][ci];
          if (!mesh) return;
          const key = `p:${p.seatIndex}:${hi}:${ci}`;
          nextMap.set(key, card);
          if (hideOwnCards) {
            mesh.visible = false;
            const ai = nextAnims.findIndex((a) => a.mesh === mesh);
            if (ai >= 0) nextAnims.splice(ai, 1);
            return;
          }
          const x = baseX + handShift + (ci - (len - 1) / 2) * step;
          const target = new THREE.Vector3(x, CARD_Y + 0.004 + ci * 0.0022 + hi * 0.01, baseZ);
          const rotZ = (ci - (len - 1) / 2) * (compact ? 0.018 : 0.028);
          scheduleDeal(mesh, key, card, false, target, rotZ, playerScale, 70 + ci * 55 + hi * 40);
        });
      });
    }
    prevCardsRef.current = { round: state.roundNumber, cards: nextMap };
    ctx.dealAnims = nextAnims;
    void offscreen;

    // Rebuild seat bases, labels and bet chips.
    const seatGroup = ctx.seatGroup;
    while (seatGroup.children.length > 0) {
      const child = seatGroup.children[0];
      seatGroup.remove(child);
      const sprite = child as THREE.Sprite;
      const spriteMat = sprite.material as THREE.SpriteMaterial | undefined;
      if (spriteMat?.map && spriteMat.map !== cache.get('dealer-tag')) {
        const tex = spriteMat.map;
        let used = false;
        for (const t of cache.values()) if (t === tex) used = true;
        if (!used) tex.dispose();
      }
    }
    const chipGroup = ctx.chipGroup;
    while (chipGroup.children.length > 0) chipGroup.remove(chipGroup.children[0]);

    for (const p of state.players) {
      if (p.seatIndex < 0 || p.seatIndex >= MAX_SEATS) continue;
      const pos = seatWorld(p);
      const isTurn =
        state.phase === 'player_turns' && state.currentTurnPlayerId === p.id;
      const shadow = new THREE.Mesh(ctx.shadowGeo, ctx.shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.scale.set(0.5, 0.58, 1);
      shadow.position.set(pos.x, 0.0915, pos.z);
      shadow.renderOrder = 0;
      seatGroup.add(shadow);
      const base = new THREE.Mesh(ctx.baseGeo, isTurn ? ctx.turnMat : ctx.baseMat);
      base.position.set(pos.x, 0.105, pos.z);
      base.scale.set(1, 1, 1.1);
      seatGroup.add(base);
      const trim = new THREE.Mesh(ctx.baseTrimGeo, ctx.trimMat);
      trim.rotation.x = Math.PI / 2;
      trim.position.set(pos.x, 0.123, pos.z);
      trim.scale.set(1, 1.1, 1);
      seatGroup.add(trim);

      const hideOwnSeat = landscape && state.viewer?.playerId === p.id;
      if (!hideOwnSeat) {
        const avatarSize = landscape ? 0.42 : compact ? 0.5 : 0.62;
        const avatarTex = getTexture(
          `avatar:${p.avatar}:${isTurn ? 1 : 0}`,
          () => cartoonAvatarTexture(p.avatar, isTurn),
        );
        const avatarSprite = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: avatarTex, transparent: true, depthWrite: false }),
        );
        avatarSprite.position.set(
          pos.x * (landscape ? 0.98 : compact ? 0.94 : 0.96),
          avatarSize * 0.5 + 0.12,
          pos.z + (landscape ? 0.08 : compact ? 0.16 : 0.12),
        );
        avatarSprite.scale.set(avatarSize, avatarSize, 1);
        avatarSprite.renderOrder = 6;
        seatGroup.add(avatarSprite);

        const labelTex = playerLabelTexture(p, state.phase, isTurn);
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthWrite: false }),
        );
        sprite.position.set(pos.x, 0.2, pos.z + (landscape ? 0.2 : compact ? 0.34 : 0.28));
        sprite.scale.set(
          landscape ? 0.4 : compact ? 0.44 : 0.48,
          landscape ? 0.154 : compact ? 0.168 : 0.184,
          1,
        );
        sprite.renderOrder = 7;
        seatGroup.add(sprite);
      }

      if (p.bet > 0) {
        const groups = breakdownChips(p.bet, 3);
        const bx = pos.x * 0.68;
        const bz = pos.z * 0.58;
        const chipScale = groups.length >= 3 ? 0.9 : 1.08;
        const colStep = CHIP_COL_STEP * chipScale;
        const yStep = CHIP_Y_STEP * chipScale;
        groups.forEach((g, col) => {
          const mats = ctx.chipMats.get(g.value) ?? ctx.chipMats.get(1);
          if (!mats) return;
          const colX = bx + (col - (groups.length - 1) / 2) * colStep;
          const shadow = new THREE.Mesh(ctx.shadowGeo, ctx.shadowMat);
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.set(colX, 0.096, bz);
          shadow.scale.set(CHIP_R * chipScale * 3.2, CHIP_R * chipScale * 2.9, 1);
          shadow.renderOrder = 0;
          chipGroup.add(shadow);
          const visible = Math.min(g.count, 5);
          for (let i = 0; i < visible; i += 1) {
            const chip = new THREE.Mesh(ctx.chipGeo, mats);
            chip.scale.setScalar(chipScale);
            chip.rotation.y = Math.PI / 2;
            chip.position.set(colX, 0.112 + i * yStep, bz);
            chipGroup.add(chip);
          }
        });
      }
    }
  }, [state, felt, feltDark, compact, landscape]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 h-full w-full"
      data-testid="blackjack-table-3d"
    />
  );
}
