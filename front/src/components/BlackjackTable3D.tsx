import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ClientBlackjackPlayer, ClientBlackjackState } from '@poker/protocol';
import { cardRank, cardSuit, isRedCard } from '../lib/format';
import { cardPips, FACE_RANK_NAME, isFaceRank } from '../lib/cards';
import { breakdownChips } from '../lib/chips';
import type { DealerAction } from './DealerFigure';

interface BlackjackTable3DProps {
  state: ClientBlackjackState;
  felt: string;
  feltDark: string;
  dealerAction: DealerAction;
  onFallback: (reason: string) => void;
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

const CARD_W = 0.34;
const CARD_H = 0.476;
const CARD_Y = 0.108;
const DEALER_SCALE = 1.04;
const PLAYER_SCALE = 0.74;
const MAX_SEATS = 7;
const MAX_HANDS = 2;
const MAX_HAND_CARDS = 10;
const MAX_DEALER_CARDS = 12;
const CAM_LOOK = new THREE.Vector3(0, 0.5, -0.16);

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function cardTexture(card: string | null, faceDown = false): THREE.CanvasTexture {
  const W = 420;
  const H = 588;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const cx = 12;
    const cy = 10;
    const cw = W - 24;
    const ch = H - 20;
    const cr = 36;
    if (faceDown) {
      roundedRect(ctx, cx, cy, cw, ch, cr);
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, '#1b4d42');
      grad.addColorStop(1, '#0b2620');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(212,168,83,0.75)';
      ctx.lineWidth = 12;
      ctx.stroke();
      const ew = W * 0.58;
      const eh = H * 0.7;
      roundedRect(ctx, (W - ew) / 2, (H - eh) / 2, ew, eh, 26);
      ctx.fillStyle = 'rgba(6,20,15,0.5)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(212,168,83,0.55)';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(240,217,166,0.9)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 132px Georgia, "Times New Roman", serif';
      ctx.fillText('♠', W / 2, H / 2 + 2);
    } else if (card) {
      const red = isRedCard(card);
      const ink = red ? '#c62828' : '#14181c';
      const rank = cardRank(card);
      const suit = cardSuit(card);
      roundedRect(ctx, cx, cy, cw, ch, cr);
      ctx.fillStyle = '#fffdf7';
      ctx.fill();
      ctx.strokeStyle = 'rgba(15,24,20,0.5)';
      ctx.lineWidth = 7;
      ctx.stroke();
      const serif = 'Georgia, "Times New Roman", serif';
      const scale = W / 52;
      ctx.fillStyle = ink;
      const drawCorner = (mirror: boolean) => {
        const left = W * 0.06;
        const top = H * 0.045;
        const rankFont = 15 * scale;
        const suitFont = 12.4 * scale;
        ctx.save();
        ctx.font = `900 ${rankFont}px ${serif}`;
        const rankW = ctx.measureText(rank).width;
        ctx.font = `900 ${suitFont}px ${serif}`;
        const suitW = ctx.measureText(suit).width;
        const blockW = Math.max(rankW, suitW);
        if (mirror) {
          ctx.translate(W - left, H - top);
          ctx.rotate(Math.PI);
        } else {
          ctx.translate(left, top);
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 ${rankFont}px ${serif}`;
        ctx.fillText(rank, blockW / 2, rankFont * 0.48);
        ctx.font = `900 ${suitFont}px ${serif}`;
        ctx.fillText(suit, blockW / 2, rankFont * 0.9 + suitFont * 0.5);
        ctx.restore();
      };
      drawCorner(false);
      drawCorner(true);
      if (rank === 'A') {
        ctx.font = `900 ${Math.round(33 * scale)}px ${serif}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(suit, W / 2, H / 2);
      } else if (isFaceRank(rank)) {
        roundedRect(ctx, W * 0.11, H * 0.08, W * 0.78, H * 0.84, 8);
        ctx.fillStyle = 'rgba(212,168,83,0.08)';
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = 8;
        ctx.stroke();
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const suitFont = 32;
        const rankFont = 90;
        const nameFont = 18;
        const gap = 14;
        const total = suitFont + rankFont + nameFont + gap * 2;
        let y = H / 2 - total / 2;
        ctx.font = `900 ${suitFont}px ${serif}`;
        ctx.fillText(suit, W / 2, y + suitFont / 2);
        y += suitFont + gap;
        ctx.font = `900 ${rankFont}px ${serif}`;
        ctx.fillText(rank, W / 2, y + rankFont / 2);
        y += rankFont + gap;
        ctx.font = `800 ${nameFont}px ${serif}`;
        ctx.fillText(FACE_RANK_NAME[rank], W / 2, y + nameFont / 2);
      } else {
        const insetX = W * 0.18;
        const insetY = H * 0.12;
        const areaW = W - insetX * 2;
        const areaH = H - insetY * 2;
        const pipFont = rank === '10' ? 66 : rank === '9' ? 74 : 82;
        ctx.font = `800 ${pipFont}px ${serif}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const pip of cardPips(card)) {
          ctx.save();
          ctx.translate(insetX + (pip.x / 100) * areaW, insetY + (pip.y / 100) * areaH);
          if (pip.invert) ctx.rotate(Math.PI);
          ctx.fillStyle = ink;
          ctx.fillText(suit, 0, 0);
          ctx.restore();
        }
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function feltTexture(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(S, S);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = 80 + Math.random() * 55;
      img.data[i] = n * 0.55;
      img.data[i + 1] = n;
      img.data[i + 2] = n * 0.78;
      img.data[i + 3] = 24;
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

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
}: BlackjackTable3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onFallbackRef = useRef(onFallback);
  onFallbackRef.current = onFallback;

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    camDir: THREE.Vector3;
    camDist: number;
    feltMat: THREE.MeshStandardMaterial;
    dealerGroup: THREE.Group;
    dealerArm: THREE.Group;
    dealerLight: THREE.PointLight;
    dealerTag: THREE.Sprite;
    seatGroup: THREE.Group;
    chipGroup: THREE.Group;
    chipMats: Map<number, THREE.Material[]>;
    cardGeo: THREE.PlaneGeometry;
    dealerCardMeshes: THREE.Mesh[];
    playerCardMeshes: THREE.Mesh[][][];
    dealAnims: DealAnim[];
  } | null>(null);

  const textureCache = useRef(new Map<string, THREE.CanvasTexture>());
  const prevCardsRef = useRef<{ round: number; cards: Map<string, string> }>({
    round: -1,
    cards: new Map(),
  });
  const actionRef = useRef<{ action: DealerAction; since: number }>({ action: 'idle', since: 0 });
  useEffect(() => {
    actionRef.current = { action: dealerAction, since: performance.now() };
  }, [dealerAction]);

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
    const camDir = new THREE.Vector3(0, 1.52, 3.42).normalize();
    let camDist = 3.82;
    camera.position.copy(CAM_LOOK).addScaledVector(camDir, camDist);
    camera.lookAt(CAM_LOOK);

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
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.35,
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

    // Dealer character group.
    const dealerGroup = new THREE.Group();
    dealerGroup.position.set(0, 0, -1.06);
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xf8cdb4, roughness: 0.55, metalness: 0.02 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x2c1717, roughness: 0.4, metalness: 0.12 });
    const dressMat = new THREE.MeshStandardMaterial({ color: 0x6e1b2e, roughness: 0.62, metalness: 0.08 });
    const vestMat = new THREE.MeshStandardMaterial({ color: 0x121219, roughness: 0.55, metalness: 0.18, side: THREE.DoubleSide });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xfff8ee, roughness: 0.65, metalness: 0.02 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4a853, roughness: 0.24, metalness: 0.9, envMapIntensity: 1.2 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0x9c2038, roughness: 0.42, metalness: 0.1 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0b0a10, roughness: 0.5, metalness: 0.2 });

    const dress = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 0.86, 28), dressMat);
    dress.position.y = 0.5;
    dealerGroup.add(dress);
    const shirt = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.21, 0.56, 22), whiteMat);
    shirt.position.y = 0.96;
    dealerGroup.add(shirt);
    const vest = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.24, 0.58, 28, 1, true, 0.62, Math.PI * 2 - 1.24),
      vestMat,
    );
    vest.position.y = 0.96;
    dealerGroup.add(vest);
    const lapelL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.45, 0.03), darkMat);
    lapelL.position.set(-0.085, 1.0, 0.195);
    lapelL.rotation.z = -0.22;
    dealerGroup.add(lapelL);
    const lapelR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.45, 0.03), darkMat);
    lapelR.position.set(0.085, 1.0, 0.195);
    lapelR.rotation.z = 0.22;
    dealerGroup.add(lapelR);
    for (let i = 0; i < 3; i += 1) {
      const btn = new THREE.Mesh(new THREE.SphereGeometry(0.022, 14, 10), goldMat);
      btn.position.set(0, 0.84 + i * 0.14, 0.225 - i * 0.012);
      dealerGroup.add(btn);
    }
    const bowL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.062, 0.04), redMat);
    bowL.position.set(-0.07, 1.22, 0.15);
    bowL.rotation.z = -0.32;
    dealerGroup.add(bowL);
    const bowR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.062, 0.04), redMat);
    bowR.position.set(0.07, 1.22, 0.15);
    bowR.rotation.z = 0.32;
    dealerGroup.add(bowR);
    const bowKnot = new THREE.Mesh(new THREE.SphereGeometry(0.033, 14, 10), goldMat);
    bowKnot.position.set(0, 1.22, 0.17);
    dealerGroup.add(bowKnot);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.068, 0.16, 18), skinMat);
    neck.position.set(0, 1.3, 0.02);
    dealerGroup.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 28, 22), skinMat);
    head.scale.set(0.96, 1.08, 0.94);
    head.position.set(0, 1.47, 0.035);
    dealerGroup.add(head);

    const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.19, 26, 20), hairMat);
    hairBack.scale.set(1.08, 1.22, 1.0);
    hairBack.position.set(0, 1.45, -0.06);
    dealerGroup.add(hairBack);
    const hairSideL = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.38, 4, 12), hairMat);
    hairSideL.position.set(-0.17, 1.24, -0.03);
    hairSideL.rotation.z = -0.08;
    dealerGroup.add(hairSideL);
    const hairSideR = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.38, 4, 12), hairMat);
    hairSideR.position.set(0.17, 1.24, -0.03);
    hairSideR.rotation.z = 0.08;
    dealerGroup.add(hairSideR);
    const bangs = new THREE.Mesh(new THREE.SphereGeometry(0.166, 26, 18), hairMat);
    bangs.scale.set(1.03, 0.56, 0.9);
    bangs.position.set(0.015, 1.57, 0.075);
    bangs.rotation.z = -0.1;
    dealerGroup.add(bangs);

    const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xfffdf8, roughness: 0.35 });
    const irisMat = new THREE.MeshStandardMaterial({ color: 0x36544b, roughness: 0.25, metalness: 0.1 });
    for (const side of [-1, 1]) {
      const white = new THREE.Mesh(new THREE.SphereGeometry(0.034, 16, 12), eyeWhiteMat);
      white.scale.set(1.15, 0.78, 0.5);
      white.position.set(side * 0.063, 1.48, 0.148);
      dealerGroup.add(white);
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.017, 14, 10), irisMat);
      iris.position.set(side * 0.063, 1.48, 0.166);
      dealerGroup.add(iris);
      const earring = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 10), goldMat);
      earring.position.set(side * 0.17, 1.36, 0.03);
      dealerGroup.add(earring);
    }
    const lips = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0xc54558, roughness: 0.4 }),
    );
    lips.scale.set(1.6, 0.55, 0.55);
    lips.position.set(0, 1.385, 0.172);
    dealerGroup.add(lips);

    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.02), goldMat);
    badge.position.set(0.12, 0.83, 0.208);
    badge.rotation.y = 0.1;
    dealerGroup.add(badge);

    const shoe = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.18, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x231b19, roughness: 0.45, metalness: 0.35 }),
    );
    shoe.position.set(-0.46, 0.42, 0.28);
    shoe.rotation.y = 0.18;
    dealerGroup.add(shoe);
    const shoeTop = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.04, 0.18),
      new THREE.MeshStandardMaterial({ color: 0x2f5d4e, roughness: 0.6, metalness: 0.1 }),
    );
    shoeTop.position.set(-0.46, 0.52, 0.28);
    shoeTop.rotation.y = 0.18;
    dealerGroup.add(shoeTop);

    const makeArm = (side: 1 | -1) => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.2, 1.12, 0.05);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.34, 16), vestMat);
      sleeve.position.y = -0.17;
      arm.add(sleeve);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 12), skinMat);
      hand.position.y = -0.37;
      arm.add(hand);
      return arm;
    };
    const leftArm = makeArm(-1);
    leftArm.rotation.z = -0.42;
    leftArm.rotation.x = 0.16;
    dealerGroup.add(leftArm);
    const dealerArm = makeArm(1);
    dealerArm.rotation.z = -0.4;
    dealerArm.rotation.x = 0.2;
    dealerGroup.add(dealerArm);

    const heldCardTex = cardTexture('Ah');
    textureCache.current.set('c:Ah', heldCardTex);
    const heldCard = new THREE.Mesh(
      new THREE.PlaneGeometry(CARD_W * 0.55, CARD_H * 0.55),
      new THREE.MeshBasicMaterial({ map: heldCardTex, transparent: true, side: THREE.DoubleSide, toneMapped: false }),
    );
    heldCard.position.set(0.01, -0.44, 0.1);
    heldCard.rotation.set(-0.35, 0.1, 0.08);
    dealerArm.add(heldCard);

    const dealerLight = new THREE.PointLight(0xffd58a, 2.0, 4.2, 2);
    dealerLight.position.set(0, 1.86, 0.55);
    dealerGroup.add(dealerLight);

    const dealerTagTex = dealerTagTexture();
    textureCache.current.set('dealer-tag', dealerTagTex);
    const dealerTag = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: dealerTagTex, transparent: true, depthWrite: false }),
    );
    dealerTag.scale.set(0.95, 0.22, 1);
    dealerTag.position.set(0, 1.88, 0.2);
    dealerGroup.add(dealerTag);
    scene.add(dealerGroup);

    const seatGroup = new THREE.Group();
    scene.add(seatGroup);
    const chipGroup = new THREE.Group();
    scene.add(chipGroup);

    const chipGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.025, 40);
    const chipMats = new Map<number, THREE.Material[]>();
    const denoms = [
      { value: 1000, color: 0xa9843f, ring: 0xf3e3b8 },
      { value: 500, color: 0x2a557d, ring: 0xcfe1f2 },
      { value: 100, color: 0x1f2228, ring: 0xd6d9e0 },
      { value: 25, color: 0x226346, ring: 0xc9eeda },
      { value: 5, color: 0x9f2f2c, ring: 0xf3cfc9 },
      { value: 1, color: 0xd8d2c1, ring: 0x8d846e },
    ];
    for (const d of denoms) {
      const side = new THREE.MeshStandardMaterial({ color: d.color, roughness: 0.38, metalness: 0.25 });
      const face = new THREE.MeshStandardMaterial({ color: d.ring, roughness: 0.5, metalness: 0.15 });
      chipMats.set(d.value, [side, face, face]);
    }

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
      const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
      const needWidth = 1.72 / (tanHalf * Math.max(0.45, camera.aspect));
      camDist = Math.max(3.82, needWidth);
      if (sceneRef.current) sceneRef.current.camDist = camDist;
      camera.position.copy(CAM_LOOK).addScaledVector(camDir, camDist);
      camera.lookAt(CAM_LOOK);
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    sceneRef.current = {
      renderer,
      scene,
      camera,
      camDir,
      camDist,
      feltMat,
      dealerGroup,
      dealerArm,
      dealerLight,
      dealerTag,
      seatGroup,
      chipGroup,
      chipMats,
      cardGeo,
      dealerCardMeshes,
      playerCardMeshes,
      dealAnims: [],
    };

    let frameId = 0;
    const started = performance.now();
    const render = (nowMs: number) => {
      const ctx = sceneRef.current;
      if (!ctx) return;
      const t = (nowMs - started) / 1000;
      camera.position.copy(CAM_LOOK).addScaledVector(ctx.camDir, ctx.camDist);
      camera.position.x += Math.sin(t * 0.35) * 0.055;
      camera.position.y += Math.sin(t * 0.5) * 0.025;
      camera.lookAt(CAM_LOOK);

      const idle = Math.sin(t * 1.25) * 0.025;
      const act = actionRef.current;
      const elapsed = nowMs - act.since;
      let armRot = idle;
      let dealerScale = 1 + Math.sin(t * 1.15) * 0.006;
      let glow = 1.9 + Math.sin(t * 1.8) * 0.25;
      if (act.action === 'deal' && elapsed < 620) {
        const p = elapsed / 620;
        armRot = Math.sin(p * Math.PI * 2) * 0.55 - 0.2;
        glow = 2.2 + Math.sin(p * Math.PI) * 2.2;
      } else if (act.action === 'reveal' && elapsed < 950) {
        const p = Math.min(1, elapsed / 950);
        dealerScale = 1 + Math.sin(p * Math.PI) * 0.045;
        glow = 2.2 + Math.sin(p * Math.PI) * 4.2;
        armRot = Math.sin(p * Math.PI) * -0.35;
      } else if (act.action === 'payout' && elapsed < 950) {
        const p = Math.min(1, elapsed / 950);
        armRot = Math.sin(p * Math.PI * 2) * 0.32 - 0.15;
        glow = 2.2 + Math.sin(p * Math.PI) * 2.4;
      }
      ctx.dealerArm.rotation.z = -0.4 + armRot;
      ctx.dealerArm.rotation.x = 0.2 + Math.sin(t * 1.25 + 0.6) * 0.05;
      ctx.dealerGroup.scale.setScalar(dealerScale);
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
      cardGeo.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Update dynamic content whenever blackjack state or theme colors change.
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const cache = textureCache.current;
    const getTexture = (key: string, factory: () => THREE.CanvasTexture) => {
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
        const from = new THREE.Vector3(0.62, 0.72, -0.98);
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
    const dealerItems: Array<{ key: string; card: string; faceDown: boolean }> = [];
    if (state.phase !== 'waiting' && state.phase !== 'betting') {
      state.dealerCards.forEach((card, i) => {
        dealerItems.push({ key: `d:${i}`, card, faceDown: false });
      });
      if (state.dealerHoleHidden && state.dealerCards.length >= 1) {
        dealerItems.push({ key: 'd:1', card: '', faceDown: true });
      }
    }
    const dealerStep = 0.34 * DEALER_SCALE;
    dealerItems.forEach((item, i) => {
      const mesh = ctx.dealerCardMeshes[i];
      if (!mesh) return;
      const x = (i - (dealerItems.length - 1) / 2) * dealerStep;
      const target = new THREE.Vector3(x, dealerY + i * 0.002, dealerZ);
      scheduleDeal(mesh, item.key, item.card, item.faceDown, target, (i - (dealerItems.length - 1) / 2) * 0.02, DEALER_SCALE, 60 + i * 70);
      nextMap.set(item.key, item.faceDown ? '__back__' : item.card);
    });

    // Player cards.
    const seatCount = Math.max(2, state.maxPlayers);
    for (const p of state.players) {
      if (p.seatIndex < 0 || p.seatIndex >= MAX_SEATS) continue;
      const pos = seatPosition(p.seatIndex, state.maxPlayers, seatCount);
      const showCards = state.phase !== 'waiting' && state.phase !== 'betting';
      const baseX = pos.x * 0.83;
      const baseZ = pos.z * 0.8;
      const handCount = p.hands.length;
      p.hands.forEach((hand, hi) => {
        if (hi >= MAX_HANDS) return;
        if (!showCards) return;
        const len = Math.min(hand.cards.length, MAX_HAND_CARDS);
        const step = 0.135 * PLAYER_SCALE * 1.55;
        const handShift = handCount > 1 ? (hi === 0 ? -0.23 : 0.23) : 0;
        hand.cards.slice(0, len).forEach((card, ci) => {
          const mesh = ctx.playerCardMeshes[p.seatIndex][hi][ci];
          if (!mesh) return;
          const x = baseX + handShift + (ci - (len - 1) / 2) * step;
          const target = new THREE.Vector3(x, CARD_Y + 0.004 + ci * 0.0022 + hi * 0.01, baseZ);
          const rotZ = (ci - (len - 1) / 2) * 0.028;
          const key = `p:${p.seatIndex}:${hi}:${ci}`;
          scheduleDeal(mesh, key, card, false, target, rotZ, PLAYER_SCALE, 70 + ci * 55 + hi * 40);
          nextMap.set(key, card);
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

    const baseGeo = new THREE.CylinderGeometry(0.155, 0.168, 0.032, 40);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x10251c, roughness: 0.58, metalness: 0.2 });
    const turnMat = new THREE.MeshStandardMaterial({ color: 0x1a3a2c, roughness: 0.45, metalness: 0.3, emissive: 0x4a3a12, emissiveIntensity: 0.6 });
    const trimGeo = new THREE.TorusGeometry(0.154, 0.006, 8, 48);
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xd4a853, roughness: 0.26, metalness: 0.9, envMapIntensity: 1.1 });
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false });

    for (const p of state.players) {
      if (p.seatIndex < 0 || p.seatIndex >= MAX_SEATS) continue;
      const pos = seatPosition(p.seatIndex, state.maxPlayers, seatCount);
      const isTurn =
        state.phase === 'player_turns' && state.currentTurnPlayerId === p.id;
      const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.25, 28), shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.scale.set(1.0, 1.16, 1);
      shadow.position.set(pos.x, 0.092, pos.z);
      seatGroup.add(shadow);
      const base = new THREE.Mesh(baseGeo, isTurn ? turnMat : baseMat);
      base.position.set(pos.x, 0.105, pos.z);
      base.scale.set(1, 1, 1.1);
      seatGroup.add(base);
      const trim = new THREE.Mesh(trimGeo, trimMat);
      trim.rotation.x = Math.PI / 2;
      trim.position.set(pos.x, 0.123, pos.z);
      trim.scale.set(1, 1.1, 1);
      seatGroup.add(trim);

      const labelTex = playerLabelTexture(p, state.phase, isTurn);
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthWrite: false }),
      );
      sprite.position.set(pos.x, 0.24, pos.z + 0.22);
      sprite.scale.set(0.46, 0.176, 1);
      seatGroup.add(sprite);

      if (p.bet > 0) {
        const groups = breakdownChips(p.bet, 3);
        const bx = pos.x * 0.5;
        const bz = pos.z * 0.52;
        groups.forEach((g, col) => {
          const mats = ctx.chipMats.get(g.value) ?? ctx.chipMats.get(1);
          if (!mats) return;
          const visible = Math.min(g.count, 5);
          for (let i = 0; i < visible; i += 1) {
            const chip = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.022, 28), mats);
            chip.position.set(bx + (col - (groups.length - 1) / 2) * 0.16, 0.112 + i * 0.024, bz);
            chipGroup.add(chip);
          }
        });
      }
    }
  }, [state, felt, feltDark]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 h-full w-full"
      data-testid="blackjack-table-3d"
    />
  );
}
