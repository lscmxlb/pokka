import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { ClientTableState } from '@poker/protocol';
import { cardRank, cardSuit, isRedCard } from '../lib/format';

interface Table3DProps {
  state: ClientTableState;
  felt: string;
  feltDark: string;
  onFallback: (reason: string) => void;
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
      grad.addColorStop(0, '#fffdf6');
      grad.addColorStop(1, '#efe7d4');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#c9bd9e';
      ctx.lineWidth = 4;
      ctx.stroke();
      const red = isRedCard(card!);
      const ink = red ? '#c0392b' : '#1d2321';
      ctx.fillStyle = ink;
      const rank = cardRank(card!);
      const suit = cardSuit(card!);
      ctx.font = 'bold 72px Georgia, serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(rank, 24, 20);
      ctx.font = 'bold 62px Georgia, serif';
      ctx.fillText(suit, 30, 92);
      ctx.font = 'bold 148px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(suit, 128, 218);
    }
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
    chipMats: THREE.MeshStandardMaterial[];
    turnMat: THREE.MeshStandardMaterial;
    foldedMat: THREE.MeshStandardMaterial;
  } | null>(null);
  const textureCache = useRef(new Map<string, THREE.CanvasTexture>());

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
    const chipMats = [
      new THREE.MeshStandardMaterial({ color: 0xd4a853, roughness: 0.35, metalness: 0.55 }),
      new THREE.MeshStandardMaterial({ color: 0x2f9e6e, roughness: 0.45, metalness: 0.25 }),
      new THREE.MeshStandardMaterial({ color: 0xb84a40, roughness: 0.45, metalness: 0.25 }),
      new THREE.MeshStandardMaterial({ color: 0x4477cc, roughness: 0.45, metalness: 0.25 }),
    ];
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
    const render = () => {
      const t = (performance.now() - started) / 1000;
      camera.position.y = 4.2 + Math.sin(t * 0.55) * 0.06;
      camera.lookAt(0, 0, 0.05);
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
    const foldColor = new THREE.Color(feltDark || '#0a2a20');

    for (let i = 0; i < 5; i += 1) {
      const card = state.communityCards[i] ?? null;
      const mat = ctx.cardMeshes[i].material as THREE.MeshBasicMaterial;
      mat.map = card ? getTexture(`c:${card}`, () => cardTexture(card)) : emptyTex;
      mat.opacity = 1;
      mat.needsUpdate = true;
      ctx.cardMeshes[i].visible = state.phase !== 'waiting';
    }
    const holes = state.viewer?.holeCards ?? [];
    for (let i = 0; i < 2; i += 1) {
      const mesh = ctx.holeMeshes[i];
      const card = holes[i];
      const mat = mesh.material as THREE.MeshBasicMaterial;
      if (card) {
        mat.map = getTexture(`c:${card}`, () => cardTexture(card));
        mat.needsUpdate = true;
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    }

    // Rebuild seat chip stacks and center pot stack.
    while (ctx.seatGroup.children.length > 0) ctx.seatGroup.remove(ctx.seatGroup.children[0]);
    while (ctx.potGroup.children.length > 0) ctx.potGroup.remove(ctx.potGroup.children[0]);
    const maxPlayers = Math.max(2, state.maxPlayers);
    for (const p of state.players) {
      const theta = Math.PI / 2 + (2 * Math.PI * p.seatIndex) / maxPlayers;
      const x = 1.3 * Math.cos(theta);
      const z = 0.84 * Math.sin(theta);
      const isTurn = state.currentTurnPlayerId === p.id && state.phase !== 'waiting' && state.phase !== 'showdown';
      const base = new THREE.Mesh(ctx.baseGeo, p.folded ? ctx.foldedMat : isTurn ? ctx.turnMat : ctx.chipMats[0]);
      base.position.set(x, 0.085, z);
      base.scale.set(1, 1, 1.1);
      ctx.seatGroup.add(base);
      if (!p.folded && p.stack > 0) {
        const chips = Math.max(1, Math.min(5, Math.ceil((p.stack / Math.max(1, state.startingChips)) * 5)));
        for (let c = 0; c < chips; c += 1) {
          const chip = new THREE.Mesh(ctx.chipGeo, ctx.chipMats[(p.seatIndex + c) % ctx.chipMats.length]);
          chip.position.set(x + (c % 2 === 0 ? 0.015 : -0.015), 0.12 + c * 0.04, z + (c % 3 === 0 ? 0.01 : -0.01));
          ctx.seatGroup.add(chip);
        }
      }
    }
    if (state.pot > 0) {
      const chips = Math.max(1, Math.min(4, Math.ceil(state.pot / Math.max(1, state.startingChips * 2) * 4)));
      for (let c = 0; c < chips; c += 1) {
        const chip = new THREE.Mesh(ctx.chipGeo, ctx.chipMats[(c + 1) % ctx.chipMats.length]);
        chip.scale.set(1.25, 1, 1.25);
        chip.position.set(0.74 + (c % 2) * 0.02, 0.105 + c * 0.042, 0.2 + (c % 2) * 0.015);
        ctx.potGroup.add(chip);
      }
    }
  }, [state, felt, feltDark]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" data-testid="table-3d" />;
}
