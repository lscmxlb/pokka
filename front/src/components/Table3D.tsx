import { useEffect, useRef } from 'react';
import * as THREE from 'three';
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

const CARD_W = 0.3;
const CARD_H = 0.42;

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
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 360);
    if (!card && !faceDown) {
      roundedRect(ctx, 8, 8, 240, 344, 26);
      ctx.fillStyle = 'rgba(6, 18, 13, 0.35)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.35)';
      ctx.lineWidth = 4;
      ctx.setLineDash([10, 8]);
      ctx.stroke();
    } else if (faceDown) {
      roundedRect(ctx, 6, 6, 244, 348, 26);
      const grad = ctx.createLinearGradient(0, 0, 256, 360);
      grad.addColorStop(0, '#1c3d5c');
      grad.addColorStop(1, '#0d2036');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#d4a853';
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.35)';
      ctx.lineWidth = 3;
      roundedRect(ctx, 24, 24, 208, 312, 16);
      ctx.stroke();
      ctx.fillStyle = 'rgba(212, 168, 83, 0.22)';
      for (let i = 0; i < 6; i += 1) {
        for (let j = 0; j < 8; j += 1) {
          ctx.beginPath();
          ctx.arc(44 + i * 32, 46 + j * 38, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      roundedRect(ctx, 6, 6, 244, 348, 26);
      const grad = ctx.createLinearGradient(0, 0, 0, 360);
      grad.addColorStop(0, '#fffdf8');
      grad.addColorStop(1, '#efe8d6');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#c9bd9e';
      ctx.lineWidth = 4;
      ctx.stroke();

      const red = isRedCard(card!);
      const ink = red ? '#c0392b' : '#1d2321';
      const rank = cardRank(card!);
      const suit = cardSuit(card!);
      ctx.fillStyle = ink;

      const drawCorner = (x: number, y: number, flip: boolean) => {
        ctx.save();
        ctx.translate(x, y);
        if (flip) ctx.rotate(Math.PI);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 40px Georgia, serif';
        ctx.fillText(rank, 0, -8);
        ctx.font = 'bold 34px Georgia, serif';
        ctx.fillText(suit, 0, 28);
        ctx.restore();
      };
      drawCorner(40, 46, false);
      drawCorner(216, 314, true);

      if (rank === 'A') {
        ctx.font = 'bold 136px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(suit, 128, 180);
      } else if (isFaceRank(rank)) {
        roundedRect(ctx, 58, 64, 140, 232, 16);
        ctx.fillStyle = red ? 'rgba(192, 57, 43, 0.07)' : 'rgba(29, 35, 33, 0.06)';
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = 3;
        ctx.stroke();
        roundedRect(ctx, 66, 72, 124, 216, 11);
        ctx.strokeStyle = 'rgba(212, 168, 83, 0.55)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 26px Georgia, serif';
        ctx.fillText(suit, 128, 100);
        ctx.font = 'bold 88px Georgia, serif';
        ctx.fillText(rank, 128, 176);
        ctx.font = 'bold 17px Georgia, serif';
        ctx.fillText(FACE_RANK_NAME[rank], 128, 232);
        ctx.font = 'bold 22px Georgia, serif';
        ctx.fillText(suit, 128, 264);
      } else {
        const left = 48;
        const right = 208;
        const top = 52;
        const bottom = 308;
        ctx.font = 'bold 44px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const pip of cardPips(card!)) {
          ctx.save();
          ctx.translate(
            left + (pip.x / 100) * (right - left),
            top + (pip.y / 100) * (bottom - top),
          );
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
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function chipFaceTexture(denomValue: number): THREE.CanvasTexture {
  const denom = CHIP_DENOMS.find((d) => d.value === denomValue) ?? CHIP_DENOMS[CHIP_DENOMS.length - 1];
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    ctx.beginPath();
    ctx.arc(64, 64, 60, 0, Math.PI * 2);
    ctx.fillStyle = denom.color;
    ctx.fill();
    ctx.save();
    ctx.setLineDash([12, 9]);
    ctx.lineWidth = 8;
    ctx.strokeStyle = denom.ring;
    ctx.beginPath();
    ctx.arc(64, 64, 52, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(64, 64, 34, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = denom.ring;
    ctx.stroke();
    ctx.fillStyle = denom.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontSize = denom.label.length >= 3 ? 23 : 28;
    ctx.font = `bold ${fontSize}px Arial, sans-serif`;
    ctx.fillText(denom.label, 64, 66);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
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
    feltMat: THREE.MeshStandardMaterial;
    seatGroup: THREE.Group;
    potGroup: THREE.Group;
    cardMeshes: THREE.Mesh[];
    holeMeshes: THREE.Mesh[];
    chipGeo: THREE.CylinderGeometry;
    baseGeo: THREE.CylinderGeometry;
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
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.className = 'block h-full w-full';
    renderer.domElement.setAttribute('aria-label', '3D 牌桌');
    renderer.domElement.dataset.testid = 'table-3d-canvas';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 80);
    camera.position.set(0, 4.2, 5.0);
    camera.lookAt(0, 0, 0.05);

    const onContextLost = (event: Event) => {
      event.preventDefault();
      onFallbackRef.current('3D 渲染上下文丢失，已自动切换为 2D 牌桌');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    scene.add(new THREE.AmbientLight(0xfff3dd, 1.35));
    const keyLight = new THREE.DirectionalLight(0xffe6b8, 2.1);
    keyLight.position.set(-2.5, 5.5, 3.5);
    scene.add(keyLight);
    const rimLight = new THREE.PointLight(0x5fe0b0, 18, 12);
    rimLight.position.set(3.2, 2.4, -2.6);
    scene.add(rimLight);
    const goldLight = new THREE.PointLight(0xf0c36b, 12, 10);
    goldLight.position.set(-3.0, 1.8, 1.6);
    scene.add(goldLight);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(6.5, 56),
      new THREE.MeshStandardMaterial({ color: 0x06110d, roughness: 1, metalness: 0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.16;
    scene.add(floor);

    const table = new THREE.Group();
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 0.2, 72),
      new THREE.MeshStandardMaterial({ color: 0x3d2515, roughness: 0.5, metalness: 0.35 }),
    );
    rail.scale.set(1.72, 1, 1.14);
    rail.position.y = -0.06;
    table.add(rail);

    const trim = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.045, 14, 120),
      new THREE.MeshStandardMaterial({ color: 0xc9a24b, roughness: 0.28, metalness: 0.85 }),
    );
    trim.rotation.x = Math.PI / 2;
    trim.scale.set(1.6, 1.02, 1);
    trim.position.y = 0.05;
    table.add(trim);

    const feltMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(felt || '#0f3b2d'),
      roughness: 0.94,
      metalness: 0.02,
    });
    const feltMesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.09, 72), feltMat);
    feltMesh.scale.set(1.57, 1, 1.0);
    feltMesh.position.y = 0.045;
    table.add(feltMesh);

    const innerLine = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.012, 8, 120),
      new THREE.MeshStandardMaterial({ color: 0xd9b768, roughness: 0.5, metalness: 0.4 }),
    );
    innerLine.rotation.x = Math.PI / 2;
    innerLine.scale.set(1.4, 0.86, 1);
    innerLine.position.y = 0.095;
    table.add(innerLine);

    const labelMat = new THREE.MeshBasicMaterial({
      map: labelTexture('POKER HALL'),
      transparent: true,
      opacity: 0.17,
      depthWrite: false,
    });
    const label = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.62), labelMat);
    label.rotation.x = -Math.PI / 2;
    label.position.set(0, 0.096, 0.28);
    table.add(label);

    const cardGeo = new THREE.PlaneGeometry(CARD_W, CARD_H);
    const cardMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < 5; i += 1) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(cardGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set((i - 2) * 0.34, 0.105, -0.02);
      mesh.renderOrder = 2;
      table.add(mesh);
      cardMeshes.push(mesh);
    }
    const holeMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < 2; i += 1) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(cardGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = i === 0 ? 0.10 : -0.10;
      mesh.position.set(i === 0 ? -0.19 : 0.19, 0.11, 0.66);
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

    const chipGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.036, 22);
    const baseGeo = new THREE.CylinderGeometry(0.135, 0.145, 0.03, 26);
    const chipMats = new Map<number, THREE.Material[]>();
    for (const denom of CHIP_DENOMS) {
      const side = new THREE.MeshStandardMaterial({
        color: new THREE.Color(denom.color),
        roughness: 0.4,
        metalness: 0.35,
      });
      const faceTex = chipFaceTexture(denom.value);
      textureCache.current.set(`chip:${denom.value}`, faceTex);
      const top = new THREE.MeshStandardMaterial({
        map: faceTex,
        roughness: 0.38,
        metalness: 0.25,
      });
      const bottom = new THREE.MeshStandardMaterial({
        color: new THREE.Color(denom.color),
        roughness: 0.5,
        metalness: 0.2,
      });
      chipMats.set(denom.value, [side, top, bottom]);
    }
    const turnMat = new THREE.MeshStandardMaterial({
      color: 0xffd978,
      emissive: 0xd4a853,
      emissiveIntensity: 0.9,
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
      feltMat,
      seatGroup,
      potGroup,
      cardMeshes,
      holeMeshes,
      chipGeo,
      baseGeo,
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
      camera.position.y = 4.2 + Math.sin(t * 0.55) * 0.06;
      camera.lookAt(0, 0, 0.05);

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
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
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
    const deckFrom = new THREE.Vector3(-0.95, 0.44, 0.12);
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
      const target = new THREE.Vector3((i - 2) * 0.34, 0.105, -0.02);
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
      const rotZTo = i === 0 ? 0.1 : -0.1;
      const target = new THREE.Vector3(i === 0 ? -0.19 : 0.19, 0.11, 0.66);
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
      const maxVisible = 4;
      groups.forEach((denom, col) => {
        const mats = ctx.chipMats.get(denom.value) ?? ctx.chipMats.get(1);
        if (!mats) return;
        const colX = cx + (col - (groups.length - 1) / 2) * 0.135 * options.scale;
        const visible = Math.min(denom.count, maxVisible);
        for (let i = 0; i < visible; i += 1) {
          const chip = new THREE.Mesh(ctx.chipGeo, mats);
          chip.scale.setScalar(options.scale);
          chip.rotation.y = col * 0.35;
          const baseY = options.baseY + i * 0.038 * options.scale;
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
      const base = new THREE.Mesh(
        ctx.baseGeo,
        p.folded ? ctx.foldedMat : isTurn ? ctx.turnMat : ctx.chipMats.get(1)![0],
      );
      base.position.set(x, 0.085, z);
      base.scale.set(1, 1, 1.1);
      ctx.seatGroup.add(base);
      if (!p.folded && p.stack > 0) {
        addChipColumns(ctx.seatGroup, x, z, p.stack, {
          scale: 0.85,
          baseY: 0.112,
          maxCols: 3,
          animateDrop: false,
        });
      }
    }

    const prevPot = prevPotRef.current;
    const potDropped = prevPot !== null && state.pot > prevPot;
    prevPotRef.current = state.pot;
    if (state.pot > 0) {
      addChipColumns(ctx.potGroup, 0.62, 0.22, state.pot, {
        scale: 1.08,
        baseY: 0.106,
        maxCols: 3,
        animateDrop: potDropped,
        baseDelay: 120,
      });
    }
  }, [state, felt, feltDark]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" data-testid="table-3d" />;
}
