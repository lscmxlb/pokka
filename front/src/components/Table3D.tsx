import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ClientTableState } from '@poker/protocol';
import { breakdownChips, CHIP_DENOMS } from '../lib/chips';
import {
  cardTexture,
  chipFaceTexture,
  chipSideTexture,
  feltTexture,
  radialShadowTexture,
} from '../lib/tableTextures3d';

interface Table3DProps {
  state: ClientTableState;
  felt: string;
  feltDark: string;
  landscape?: boolean;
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

export default function Table3D({ state, felt, feltDark, landscape = false, onFallback }: Table3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onFallbackRef = useRef(onFallback);
  onFallbackRef.current = onFallback;
  const landscapeRef = useRef(landscape);
  const resizeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    landscapeRef.current = landscape;
    resizeRef.current?.();
  }, [landscape]);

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
      let dist: number;
      if (landscapeRef.current && camera.aspect > 1.35) {
        const needWidth = 1.5 / (tanHalf * Math.max(0.45, camera.aspect));
        dist = Math.max(2.62, needWidth);
      } else {
        const frontZ = 1.18;
        const needDepth =
          (frontZ * Math.sin(CAM_ELEV)) / (0.93 * tanHalf) + frontZ * Math.cos(CAM_ELEV);
        const needWidth = 1.86 / (tanHalf * Math.max(0.4, camera.aspect));
        dist = Math.max(needDepth, needWidth, 2.8);
      }
      camBase.set(0, Math.sin(CAM_ELEV) * dist, CAM_LOOK_Z + Math.cos(CAM_ELEV) * dist);
      camera.position.copy(camBase);
      camera.lookAt(0, 0, CAM_LOOK_Z);
      camera.updateProjectionMatrix();
    };
    resizeRef.current = resize;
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
      resizeRef.current = null;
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
      (anim) =>
        ctx.cardMeshes.includes(anim.mesh) ||
        (!landscape && ctx.holeMeshes.includes(anim.mesh)),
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
      if (landscape) {
        mesh.visible = false;
        continue;
      }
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
          chip.rotation.y = Math.PI / 2;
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
  }, [state, felt, feltDark, landscape]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" data-testid="table-3d" />;
}
