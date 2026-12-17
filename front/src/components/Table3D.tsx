import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ClientTableState } from '@poker/protocol';
import { cardRank, cardSuit, isRedCard } from '../lib/format';
import { cardPips, FACE_RANK_NAME, isFaceRank } from '../lib/cards';
import { breakdownChips, CHIP_DENOMS } from '../lib/chips';

interface Table3DProps {
  state: ClientTableState;
  felt: string;
  feltDark: string;
  onFallback: (reason: string) => void;
}

interface DealAnim {
  mesh: THREE.Mesh;
  start: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  rotZFrom: number;
  rotZTo: number;
  scaleFrom: number;
  scaleTo: number;
}

interface DropAnim {
  mesh: THREE.Mesh;
  baseY: number;
  start: number;
}

const CARD_W = 0.38;
const CARD_H = 0.532;
const CARD_STEP = 0.43;
const CARD_Y = 0.108;
const HOLE_X = 0.23;
const HOLE_Z = 0.58;
const POT_X = 0.86;
const POT_Z = 0.34;
const CHIP_R = 0.095;
const CHIP_H = 0.026;
const CHIP_Y_STEP = 0.028;
const CHIP_COL_STEP = 0.17;
const CAM_ELEV = (42 * Math.PI) / 180;
const CAM_LOOK_Z = 0.06;
const CAM_FOV = 38;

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
  const W = 512;
  const H = 720;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const cardX = 16;
    const cardY = 14;
    const cardW = W - 32;
    const cardH = H - 28;
    const cardR = 46;
    if (!card && !faceDown) {
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      ctx.fillStyle = 'rgba(6, 18, 13, 0.34)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.45)';
      ctx.lineWidth = 6;
      ctx.setLineDash([18, 14]);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (faceDown) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, '#16433a');
      grad.addColorStop(1, '#0b2620');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.65)';
      ctx.lineWidth = 14;
      ctx.stroke();
      const emblemW = W * 0.58;
      const emblemH = H * 0.72;
      roundedRect(ctx, (W - emblemW) / 2, (H - emblemH) / 2, emblemW, emblemH, 34);
      ctx.fillStyle = 'rgba(6, 20, 15, 0.5)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.5)';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(240, 217, 166, 0.86)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 140px Georgia, "Times New Roman", serif';
      ctx.fillText('♠', W / 2, H / 2 + 2);
    } else {
      const red = isRedCard(card!);
      const ink = red ? '#c62828' : '#14181c';
      const rank = cardRank(card!);
      const suit = cardSuit(card!);
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      ctx.fillStyle = '#fffdf7';
      ctx.fill();
      ctx.restore();
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      ctx.strokeStyle = 'rgba(15, 24, 20, 0.5)';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.fillStyle = ink;

      const scale = W / 58;
      const serif = 'Georgia, "Times New Roman", serif';
      const drawCorner = (mirror: boolean) => {
        const left = W * 0.05;
        const top = H * 0.04;
        const rankFont = 18 * scale;
        const suitFont = 14.76 * scale;
        const rankLh = rankFont * 0.86;
        const suitLh = suitFont * 0.86;
        const suitGap = suitFont * 0.05;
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
        ctx.fillText(rank, blockW / 2, rankLh / 2);
        ctx.font = `900 ${suitFont}px ${serif}`;
        ctx.fillText(suit, blockW / 2, rankLh + suitGap + suitLh / 2);
        ctx.restore();
      };
      drawCorner(false);
      drawCorner(true);

      if (rank === 'A') {
        ctx.font = `900 ${Math.round(38 * scale)}px ${serif}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(suit, W / 2, H / 2);
      } else if (isFaceRank(rank)) {
        roundedRect(ctx, W * 0.1, H * 0.07, W * 0.8, H * 0.86, 6 * scale);
        ctx.fillStyle = 'rgba(212, 168, 83, 0.08)';
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const suitFont = 14 * scale;
        const rankFont = 35 * scale;
        const nameFont = 7.5 * scale;
        const gap = 0.64 * scale;
        const total = suitFont + rankFont + nameFont + gap * 2;
        let y = H / 2 - total / 2;
        ctx.font = `900 ${suitFont}px ${serif}`;
        ctx.fillText(suit, W / 2, y + suitFont / 2);
        y += suitFont + gap;
        ctx.font = `900 ${rankFont}px ${serif}`;
        ctx.fillText(rank, W / 2, y + rankFont / 2);
        y += rankFont + gap;
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.font = `800 ${nameFont}px ${serif}`;
        ctx.fillText(FACE_RANK_NAME[rank], W / 2, y + nameFont / 2);
        ctx.restore();
      } else {
        const insetX = W * 0.17;
        const insetY = H * 0.11;
        const areaW = W - insetX * 2;
        const areaH = H - insetY * 2;
        const pipFont =
          rank === '10' ? 96 : rank === '9' ? 104 : rank === '8' || rank === '7' ? 112 : 124;
        ctx.font = `800 ${pipFont}px ${serif}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const pip of cardPips(card!)) {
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

function chipSpotColor(value: number): string {
  if (value === 1000) return '#2b2115';
  if (value === 1) return '#554f42';
  return '#f5eddb';
}

function chipFaceTexture(denomValue: number): THREE.CanvasTexture {
  const denom = CHIP_DENOMS.find((d) => d.value === denomValue) ?? CHIP_DENOMS[CHIP_DENOMS.length - 1];
  const S = 512;
  const c = S / 2;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, S, S);
    const spot = chipSpotColor(denom.value);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, 250, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = denom.color;
    ctx.fillRect(0, 0, S, S);
    const depth = ctx.createRadialGradient(c - 70, c - 90, 30, c, c, 256);
    depth.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    depth.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    depth.addColorStop(1, 'rgba(0, 0, 0, 0.24)');
    ctx.fillStyle = depth;
    ctx.fillRect(0, 0, S, S);

    ctx.save();
    ctx.translate(c, c);
    for (let k = 0; k < 6; k += 1) {
      ctx.save();
      ctx.rotate((k * Math.PI) / 3);
      roundedRect(ctx, 196, -19, 58, 38, 9);
      ctx.fillStyle = spot;
      ctx.fill();
      const sg = ctx.createLinearGradient(0, -19, 0, 19);
      sg.addColorStop(0, 'rgba(255, 255, 255, 0.35)');
      sg.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
      sg.addColorStop(1, 'rgba(0, 0, 0, 0.2)');
      ctx.fillStyle = sg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(c, c, 246, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 238, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(c, c, 170, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.24)';
    ctx.lineWidth = 16;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 170, 0, Math.PI * 2);
    ctx.strokeStyle = '#c9a45c';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 165, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 244, 214, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(c, c, 146, 0, Math.PI * 2);
    const labelGrad = ctx.createRadialGradient(c - 40, c - 48, 10, c, c, 150);
    labelGrad.addColorStop(0, '#fffdf7');
    labelGrad.addColorStop(0.75, '#f6f0e2');
    labelGrad.addColorStop(1, '#e9dfcb');
    ctx.fillStyle = labelGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 135, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(176, 138, 74, 0.5)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    let seed = denom.value * 9301 + 49297;
    for (let i = 0; i < 260; i += 1) {
      seed = (seed * 9301 + 49297) % 233280;
      const a = (seed / 233280) * Math.PI * 2;
      seed = (seed * 9301 + 49297) % 233280;
      const r = Math.sqrt(seed / 233280) * 126;
      seed = (seed * 9301 + 49297) % 233280;
      const alpha = 0.025 + (seed / 233280) * 0.035;
      ctx.fillStyle = `rgba(80, 64, 40, ${alpha.toFixed(3)})`;
      ctx.fillRect(c + Math.cos(a) * r, c + Math.sin(a) * r, 2, 2);
    }

    const label = denom.label;
    const fontSize = label.length >= 3 ? 128 : label.length === 2 ? 190 : 200;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${fontSize}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.fillText(label, c, c + 8);
    ctx.fillStyle = denom.ink;
    ctx.fillText(label, c, c + 3);
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function chipSideTexture(denomValue: number): THREE.CanvasTexture {
  const denom = CHIP_DENOMS.find((d) => d.value === denomValue) ?? CHIP_DENOMS[CHIP_DENOMS.length - 1];
  const W = 1024;
  const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = denom.color;
    ctx.fillRect(0, 0, W, H);
    const shade = ctx.createLinearGradient(0, 0, 0, H);
    shade.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
    shade.addColorStop(0.16, 'rgba(255, 255, 255, 0.04)');
    shade.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
    shade.addColorStop(0.82, 'rgba(0, 0, 0, 0.18)');
    shade.addColorStop(1, 'rgba(0, 0, 0, 0.48)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);

    const spot = chipSpotColor(denom.value);
    const count = 6;
    const slot = W / count;
    const sw = 52;
    for (let k = 0; k < count; k += 1) {
      const x = (k + 0.5) * slot - sw / 2;
      ctx.fillStyle = spot;
      ctx.fillRect(x, 0, sw, H);
      const sg = ctx.createLinearGradient(0, 0, 0, H);
      sg.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
      sg.addColorStop(0.3, 'rgba(255, 255, 255, 0)');
      sg.addColorStop(0.8, 'rgba(0, 0, 0, 0.16)');
      sg.addColorStop(1, 'rgba(0, 0, 0, 0.36)');
      ctx.fillStyle = sg;
      ctx.fillRect(x, 0, sw, H);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(x, 0, 3, H);
      ctx.fillRect(x + sw - 3, 0, 3, H);
    }

    let seed = denom.value * 7919 + 17;
    for (let i = 0; i < 420; i += 1) {
      seed = (seed * 9301 + 49297) % 233280;
      const x = (seed / 233280) * W;
      seed = (seed * 9301 + 49297) % 233280;
      const y = (seed / 233280) * H;
      seed = (seed * 9301 + 49297) % 233280;
      const light = seed / 233280 > 0.5;
      ctx.fillStyle = light ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(x, y, 2, 2);
    }

    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fillRect(0, 0, W, 6);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.fillRect(0, H - 8, W, 8);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

function radialShadowTexture(): THREE.CanvasTexture {
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S / 2 - 2);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
    g.addColorStop(0.55, 'rgba(0, 0, 0, 0.34)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function feltTexture(): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(S, S);
    let seed = 1337;
    for (let i = 0; i < S * S; i += 1) {
      seed = (seed * 9301 + 49297) % 233280;
      const v = 236 + Math.floor((seed / 233280) * 19);
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 4);
  texture.needsUpdate = true;
  return texture;
}

function labelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 1024, 512);
    ctx.fillStyle = 'rgba(230, 214, 170, 0.95)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 120px Georgia, serif';
    ctx.fillText(text, 512, 230);
    ctx.font = '44px Georgia, serif';
    ctx.fillStyle = 'rgba(230, 214, 170, 0.7)';
    ctx.fillText('TEXAS HOLD’EM', 512, 340);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export default function Table3D({ state, felt, feltDark, onFallback }: Table3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onFallbackRef = useRef(onFallback);
  onFallbackRef.current = onFallback;

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    camBase: THREE.Vector3;
    feltMat: THREE.MeshStandardMaterial;
    seatGroup: THREE.Group;
    potGroup: THREE.Group;
    cardMeshes: THREE.Mesh[];
    holeMeshes: THREE.Mesh[];
    chipGeo: THREE.CylinderGeometry;
    baseGeo: THREE.CylinderGeometry;
    baseMat: THREE.MeshStandardMaterial;
    baseTrimGeo: THREE.TorusGeometry;
    baseTrimMat: THREE.MeshStandardMaterial;
    shadowGeo: THREE.PlaneGeometry;
    shadowMat: THREE.MeshBasicMaterial;
    chipMats: Map<number, THREE.Material[]>;
    turnMat: THREE.MeshStandardMaterial;
    foldedMat: THREE.MeshStandardMaterial;
    dealAnims: DealAnim[];
    fallingChips: DropAnim[];
  } | null>(null);
  const textureCache = useRef(new Map<string, THREE.CanvasTexture>());
  const prevCardsRef = useRef<{ community: Array<string | null>; holes: Array<string | null> }>({
    community: [null, null, null, null, null],
    holes: [null, null],
  });
  const prevPotRef = useRef<number | null>(null);

  // Initialize scene once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      onFallbackRef.current('3D 渲染初始化失败，已自动切换为 2D 牌桌');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.domElement.className = 'block h-full w-full';
    renderer.domElement.setAttribute('aria-label', '3D 牌桌');
    renderer.domElement.dataset.testid = 'table-3d-canvas';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(CAM_FOV, 16 / 9, 0.1, 80);
    const camBase = new THREE.Vector3(0, 2.4, 2.6);
    camera.position.copy(camBase);
    camera.lookAt(0, 0, CAM_LOOK_Z);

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

    scene.add(new THREE.HemisphereLight(0xfff5e4, 0x0a1813, 0.78));
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.1);
    keyLight.position.set(-2.2, 5.4, 3.2);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xa9c7ff, 0.42);
    fillLight.position.set(3.0, 2.6, -2.2);
    scene.add(fillLight);
    const goldLight = new THREE.PointLight(0xffd58a, 4.5, 9, 2);
    goldLight.position.set(-2.4, 2.0, 1.8);
    scene.add(goldLight);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(6.5, 56),
      new THREE.MeshStandardMaterial({ color: 0x020a07, roughness: 1, metalness: 0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.16;
    scene.add(floor);

    const table = new THREE.Group();
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 0.2, 72),
      new THREE.MeshStandardMaterial({
        color: 0x33200f,
        roughness: 0.42,
        metalness: 0.35,
        envMapIntensity: 0.6,
      }),
    );
    rail.scale.set(1.72, 1, 1.14);
    rail.position.y = -0.06;
    table.add(rail);

    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.045, 14, 120),
      new THREE.MeshStandardMaterial({
        color: 0xc9a45c,
        roughness: 0.24,
        metalness: 0.9,
        envMapIntensity: 1.1,
      }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.scale.set(1.6, 1.02, 1);
    trim.position.y = 0.05;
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
      new THREE.MeshStandardMaterial({
        color: 0xd9b768,
        roughness: 0.5,
        metalness: 0.4,
        envMapIntensity: 0.6,
      }),
    );
    innerLine.rotation.x = Math.PI / 2;
    innerLine.scale.set(1.4, 0.86, 1);
    innerLine.position.y = 0.095;
    table.add(innerLine);

    const labelMat = new THREE.MeshBasicMaterial({
      map: labelTexture('POKER HALL'),
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    });
    const label = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.62), labelMat);
    label.rotation.x = -Math.PI / 2;
    label.position.set(0, 0.094, 0.26);
    table.add(label);

    const cardGeo = new THREE.PlaneGeometry(CARD_W, CARD_H);
    const cardMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < 5; i += 1) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, toneMapped: false });
      const mesh = new THREE.Mesh(cardGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set((i - 2) * CARD_STEP, CARD_Y, -0.06);
      mesh.renderOrder = 2;
      table.add(mesh);
      cardMeshes.push(mesh);
    }
    const holeMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < 2; i += 1) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, toneMapped: false });
      const mesh = new THREE.Mesh(cardGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = i === 0 ? 0.08 : -0.08;
      mesh.position.set(i === 0 ? -HOLE_X : HOLE_X, CARD_Y + 0.004, HOLE_Z);
      mesh.renderOrder = 3;
      mesh.visible = false;
      table.add(mesh);
      holeMeshes.push(mesh);
    }

    const seatGroup = new THREE.Group();
    const potGroup = new THREE.Group();
    table.add(seatGroup);
    table.add(potGroup);
    scene.add(table);

    const chipGeo = new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, 48);
    const baseGeo = new THREE.CylinderGeometry(0.155, 0.168, 0.032, 48);
    const shadowTex = radialShadowTexture();
    textureCache.current.set('shadow', shadowTex);
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x16261f,
      roughness: 0.55,
      metalness: 0.2,
      envMapIntensity: 0.4,
    });
    const baseTrimGeo = new THREE.TorusGeometry(0.154, 0.0055, 8, 64);
    const baseTrimMat = new THREE.MeshStandardMaterial({
      color: 0xc9a45c,
      roughness: 0.28,
      metalness: 0.9,
      envMapIntensity: 1.1,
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
    const turnMat = new THREE.MeshStandardMaterial({
      color: 0xffd978,
      emissive: 0xd4a853,
      emissiveIntensity: 0.85,
      roughness: 0.3,
      metalness: 0.5,
    });
    const foldedMat = new THREE.MeshStandardMaterial({
      color: 0x24332c,
      roughness: 0.9,
      metalness: 0.05,
      transparent: true,
      opacity: 0.45,
    });

    sceneRef.current = {
      renderer,
      scene,
      camera,
      camBase,
      feltMat,
      seatGroup,
      potGroup,
      cardMeshes,
      holeMeshes,
      chipGeo,
      baseGeo,
      baseMat,
      baseTrimGeo,
      baseTrimMat,
      shadowGeo,
      shadowMat,
      chipMats,
      turnMat,
      foldedMat,
      dealAnims: [],
      fallingChips: [],
    };

    const resize = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      const tanHalf = Math.tan((CAM_FOV * Math.PI) / 360);
      const frontZ = 1.18;
      const needDepth =
        (frontZ * Math.sin(CAM_ELEV)) / (0.93 * tanHalf) + frontZ * Math.cos(CAM_ELEV);
      const needWidth = 1.86 / (tanHalf * Math.max(0.4, camera.aspect));
      const dist = Math.max(needDepth, needWidth, 2.8);
      camBase.set(0, Math.sin(CAM_ELEV) * dist, CAM_LOOK_Z + Math.cos(CAM_ELEV) * dist);
      camera.position.copy(camBase);
      camera.lookAt(0, 0, CAM_LOOK_Z);
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let frameId = 0;
    const started = performance.now();
    const render = (nowMs: number) => {
      const ctx = sceneRef.current;
      if (!ctx) return;
      const t = (nowMs - started) / 1000;
      camera.position.set(
        ctx.camBase.x,
        ctx.camBase.y + Math.sin(t * 0.55) * 0.035,
        ctx.camBase.z,
      );
      camera.lookAt(0, 0, CAM_LOOK_Z);

      for (let i = ctx.dealAnims.length - 1; i >= 0; i -= 1) {
        const anim = ctx.dealAnims[i];
        if (nowMs < anim.start) {
          anim.mesh.visible = false;
          continue;
        }
        anim.mesh.visible = true;
        const p = Math.max(0, Math.min(1, (nowMs - anim.start) / 360));
        const ease = 1 - Math.pow(1 - p, 3);
        anim.mesh.position.set(
          anim.from.x + (anim.to.x - anim.from.x) * ease,
          anim.from.y + (anim.to.y - anim.from.y) * ease,
          anim.from.z + (anim.to.z - anim.from.z) * ease,
        );
        anim.mesh.rotation.z = anim.rotZFrom + (anim.rotZTo - anim.rotZFrom) * ease;
        const scale = anim.scaleFrom + (anim.scaleTo - anim.scaleFrom) * ease;
        anim.mesh.scale.setScalar(scale);
        if (p >= 1) {
          anim.mesh.position.copy(anim.to);
          anim.mesh.rotation.z = anim.rotZTo;
          anim.mesh.scale.setScalar(anim.scaleTo);
          ctx.dealAnims.splice(i, 1);
        }
      }

      for (let i = ctx.fallingChips.length - 1; i >= 0; i -= 1) {
        const anim = ctx.fallingChips[i];
        if (nowMs < anim.start) {
          anim.mesh.visible = false;
          continue;
        }
        anim.mesh.visible = true;
        const p = Math.max(0, Math.min(1, (nowMs - anim.start) / 420));
        let offset: number;
        if (p < 0.72) {
          const k = p / 0.72;
          offset = (1 - k * k) * 0.34;
        } else {
          const k = (p - 0.72) / 0.28;
          offset = Math.sin(k * Math.PI) * 0.022 * (1 - k);
        }
        anim.mesh.position.y = anim.baseY + offset;
        if (p >= 1) {
          anim.mesh.position.y = anim.baseY;
          ctx.fallingChips.splice(i, 1);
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
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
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
      baseMat.dispose();
      baseTrimGeo.dispose();
      baseTrimMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Update dynamic content whenever table state or theme colors change.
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
    const emptyTex = getTexture('empty', () => cardTexture(null));
    const backTex = getTexture('back', () => cardTexture(null, true));

    ctx.feltMat.color.set(felt || '#0f3b2d');

    const nowMs = performance.now();
    const prevCards = prevCardsRef.current;
    const nextDealAnims = ctx.dealAnims.filter(
      (anim) => ctx.cardMeshes.includes(anim.mesh) || ctx.holeMeshes.includes(anim.mesh),
    );
    const deckFrom = new THREE.Vector3(-1.02, 0.46, 0.18);
    const scheduleDeal = (
      mesh: THREE.Mesh,
      to: THREE.Vector3,
      rotZTo: number,
      delay: number,
    ) => {
      mesh.visible = false;
      mesh.position.copy(deckFrom);
      mesh.rotation.z = 0.65;
      mesh.scale.setScalar(0.8);
      const filtered = nextDealAnims.filter((a) => a.mesh !== mesh);
      filtered.push({
        mesh,
        start: nowMs + delay,
        from: deckFrom.clone(),
        to,
        rotZFrom: 0.65,
        rotZTo,
        scaleFrom: 0.8,
        scaleTo: 1,
      });
      nextDealAnims.length = 0;
      nextDealAnims.push(...filtered);
    };

    const nextCommunity: Array<string | null> = [null, null, null, null, null];
    for (let i = 0; i < 5; i += 1) {
      const card = state.communityCards[i] ?? null;
      nextCommunity[i] = card;
      const mesh = ctx.cardMeshes[i];
      const mat = mesh.material as THREE.MeshBasicMaterial;
      const target = new THREE.Vector3((i - 2) * CARD_STEP, CARD_Y, -0.06);
      const animating = nextDealAnims.some((a) => a.mesh === mesh);
      mat.map = card ? getTexture(`c:${card}`, () => cardTexture(card)) : emptyTex;
      mat.opacity = 1;
      mat.needsUpdate = true;
      mesh.visible = state.phase !== 'waiting';
      if (card && prevCards.community[i] !== card) {
        scheduleDeal(mesh, target, 0, 90 + i * 80);
      } else if (!animating) {
        mesh.position.copy(target);
        mesh.rotation.set(-Math.PI / 2, 0, 0);
        mesh.scale.setScalar(1);
        mesh.visible = state.phase !== 'waiting';
      }
    }
    const holes = state.viewer?.holeCards ?? [];
    const nextHoles: Array<string | null> = [null, null];
    for (let i = 0; i < 2; i += 1) {
      const mesh = ctx.holeMeshes[i];
      const card = holes[i] ?? null;
      nextHoles[i] = card;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      const rotZTo = i === 0 ? 0.08 : -0.08;
      const target = new THREE.Vector3(i === 0 ? -HOLE_X : HOLE_X, CARD_Y + 0.004, HOLE_Z);
      const animating = nextDealAnims.some((a) => a.mesh === mesh);
      if (card) {
        mat.map = getTexture(`c:${card}`, () => cardTexture(card));
        mat.needsUpdate = true;
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
      if (card && prevCards.holes[i] !== card) {
        scheduleDeal(mesh, target, rotZTo, i * 110);
      } else if (card && !animating) {
        mesh.position.copy(target);
        mesh.rotation.set(-Math.PI / 2, 0, rotZTo);
        mesh.scale.setScalar(1);
        mesh.visible = true;
      }
    }
    prevCardsRef.current = { community: nextCommunity, holes: nextHoles };
    ctx.dealAnims = nextDealAnims;

    // Rebuild seat chip stacks and center pot stack using denomination breakdowns.
    while (ctx.seatGroup.children.length > 0) ctx.seatGroup.remove(ctx.seatGroup.children[0]);
    while (ctx.potGroup.children.length > 0) ctx.potGroup.remove(ctx.potGroup.children[0]);
    ctx.fallingChips = [];

    const addChipColumns = (
      group: THREE.Group,
      cx: number,
      cz: number,
      amount: number,
      options: {
        scale: number;
        baseY: number;
        maxCols: number;
        animateDrop: boolean;
        baseDelay?: number;
      },
    ) => {
      const groups = breakdownChips(amount, options.maxCols);
      const maxVisible = 5;
      groups.forEach((denom, col) => {
        const mats = ctx.chipMats.get(denom.value) ?? ctx.chipMats.get(1);
        if (!mats) return;
        const colX = cx + (col - (groups.length - 1) / 2) * CHIP_COL_STEP * options.scale;
        const shadow = new THREE.Mesh(ctx.shadowGeo, ctx.shadowMat);
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.set(colX, 0.096, cz);
        shadow.scale.set(CHIP_R * options.scale * 3.4, CHIP_R * options.scale * 3.1, 1);
        shadow.renderOrder = 0;
        group.add(shadow);
        const visible = Math.min(denom.count, maxVisible);
        for (let i = 0; i < visible; i += 1) {
          const chip = new THREE.Mesh(ctx.chipGeo, mats);
          chip.scale.setScalar(options.scale);
          chip.rotation.y = col * 0.35 + i * 0.21;
          const baseY = options.baseY + i * CHIP_Y_STEP * options.scale;
          chip.position.set(colX, baseY, cz);
          group.add(chip);
          if (options.animateDrop) {
            chip.position.y = baseY + 0.34;
            chip.visible = false;
            ctx.fallingChips.push({
              mesh: chip,
              baseY,
              start: nowMs + (options.baseDelay ?? 0) + col * 70 + i * 38,
            });
          }
        }
      });
    };

    const maxPlayers = Math.max(2, state.maxPlayers);
    for (const p of state.players) {
      const theta = Math.PI / 2 + (2 * Math.PI * p.seatIndex) / maxPlayers;
      const x = 1.3 * Math.cos(theta);
      const z = 0.84 * Math.sin(theta);
      const isTurn =
        state.currentTurnPlayerId === p.id && state.phase !== 'waiting' && state.phase !== 'showdown';
      const seatShadow = new THREE.Mesh(ctx.shadowGeo, ctx.shadowMat);
      seatShadow.rotation.x = -Math.PI / 2;
      seatShadow.position.set(x, 0.0915, z);
      seatShadow.scale.set(0.47, 0.53, 1);
      seatShadow.renderOrder = 0;
      ctx.seatGroup.add(seatShadow);
      const base = new THREE.Mesh(
        ctx.baseGeo,
        p.folded ? ctx.foldedMat : isTurn ? ctx.turnMat : ctx.baseMat,
      );
      base.position.set(x, 0.092, z);
      base.scale.set(1, 1, 1.12);
      ctx.seatGroup.add(base);
      if (!p.folded) {
        const trim = new THREE.Mesh(ctx.baseTrimGeo, ctx.baseTrimMat);
        trim.rotation.x = Math.PI / 2;
        trim.position.set(x, 0.1085, z);
        trim.scale.set(1, 1.12, 1);
        ctx.seatGroup.add(trim);
      }
      if (!p.folded && p.stack > 0) {
        addChipColumns(ctx.seatGroup, x, z, p.stack, {
          scale: 0.86,
          baseY: 0.118,
          maxCols: 3,
          animateDrop: false,
        });
      }
    }

    const prevPot = prevPotRef.current;
    const potDropped = prevPot !== null && state.pot > prevPot;
    prevPotRef.current = state.pot;
    if (state.pot > 0) {
      addChipColumns(ctx.potGroup, POT_X, POT_Z, state.pot, {
        scale: 1.12,
        baseY: 0.112,
        maxCols: 3,
        animateDrop: potDropped,
        baseDelay: 120,
      });
    }
  }, [state, felt, feltDark]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" data-testid="table-3d" />;
}
