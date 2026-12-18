import * as THREE from 'three';
import { generateAllTextures } from './core/textures.js';
import { createSkyAndGI } from './core/skyAndGI.js';
import { createPostProcessing } from './core/postProcess.js';
import { buildRoadAndGutters } from './world/roadAndGutters.js';
import { buildArchitecture } from './world/architecture.js';
import { buildFoliage } from './world/foliage.js';
import { buildUtilities } from './props/utilities.js';
import { buildStreetProps } from './props/streetProps.js';
import { buildCar } from './props/car.js';
import { createBodyCamController, walkingFov } from './player/bodyCamController.js';
import { createInterface } from './player/interface.js';
import { createAlleyAudio } from './core/audio.js';
import { createVillageWorld } from './village/world.js';
import { buildResidents } from './props/residents.js';
import { buildLessonProps } from './props/lessonProps.js';
import { loadLesson } from './study/data.js';
import { getPreferences } from './study/wordPanel.js';
import { enableExploration } from './interaction/explore.js';

const runtimeErrors = [];
window.addEventListener('error', (e) => {
  runtimeErrors.push(`Error: ${e.message} (${e.filename}:${e.lineno})`);
});
window.addEventListener('unhandledrejection', (e) => {
  runtimeErrors.push(`PromiseRejection: ${e.reason?.message || String(e.reason)}`);
});

const loadingOverlay = document.getElementById('loading-overlay');
const loadingStatus = document.getElementById('loading-status');
const loadingBar = document.getElementById('loading-bar');

const hudTimecode = document.getElementById('hud-timecode');
const hudExposure = document.getElementById('hud-exposure');
const hudFps = document.getElementById('hud-fps');

function setProgress(pct, text) {
  if (loadingBar) loadingBar.style.width = `${Math.round(pct * 100)}%`;
  if (loadingStatus && text) loadingStatus.textContent = text;
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function boot() {
  const canvas = document.getElementById('scene-canvas');
  const lesson = await loadLesson();
  const preferences = getPreferences();

  // Linear HDR WebGLRenderer (postProcess.js performs AgX filmic tone mapping + sRGB encode)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
    depth: true
  });
  if (!renderer.extensions.has('EXT_color_buffer_float')) {
    throw new Error('Cần hỗ trợ bộ đệm HDR (EXT_color_buffer_float). Hãy thử Edge hoặc Chrome có tăng tốc đồ họa.');
  }
  let gpuLost = false;
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    gpuLost = true;
    setProgress(0, 'Đang chờ khôi phục kết nối với GPU…');
    loadingOverlay.classList.remove('hidden');
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  const quality = new URLSearchParams(location.search).get('quality') || 'auto';
  const mobile = matchMedia('(pointer:coarse)').matches;
  const pixelBudget = quality === 'high' ? 4000000 : quality === 'low' ? 850000 : mobile ? 1100000 : 2400000;
  let renderScale = 1;
  function pixelRatio() {
    const pixels = Math.max(window.innerWidth * window.innerHeight, 1);
    return renderScale * Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(pixelBudget/pixels));
  }
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // The default reset at every draw reports just the final full-screen triangle.
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(
    66,
    window.innerWidth / window.innerHeight,
    0.08,
    420
  );

  // 1. Procedural PBR Textures
  setProgress(0.05, 'Phủ vật liệu lên mặt đường và mái ngói…');
  await nextFrame();
  const textures = await generateAllTextures(renderer, frac => setProgress(0.05 + frac * 0.42), nextFrame);

  // 2. HDR Sky, Volumetric 3D Cumulus Clouds, PMREM IBL & Global Illumination
  setProgress(0.50, 'Đón ánh chiều lên những đám mây…');
  await nextFrame();
  const skyAndGI = createSkyAndGI(renderer, scene);
  const { applyAlleyGI } = skyAndGI;

  // 3. Linear HDR Post-Processing & Real-Time Planar Puddle Reflections
  setProgress(0.58, 'Tạo phản chiếu trên mặt nước…');
  await nextFrame();
  const postProcess = createPostProcessing(renderer, scene, camera, {
    samples: quality === 'low' ? 0 : mobile && quality !== 'high' ? 2 : 4,
  });

  // 4. Curved Wet Asphalt Road & U-Shaped Roadside Drainage Channels
  setProgress(0.65, 'Lát đường và đặt rãnh thoát nước…');
  await nextFrame();
  const roadSystem = buildRoadAndGutters(
    textures,
    postProcess.reflectionUniforms,
    applyAlleyGI
  );
  scene.add(roadSystem.group);

  // 5. Japanese Residential Architecture, Walls, Fences & Gateposts
  setProgress(0.73, 'Dựng từng dãy nhà…');
  await nextFrame();
  const archSystem = buildArchitecture(textures, applyAlleyGI);
  scene.add(archSystem.group);

  // 6. Overhanging Japanese Black Pines, Broadleaf Trees & Garden Shrubs
  setProgress(0.81, 'Trồng cây dọc ngõ…');
  await nextFrame();
  const foliageSystem = buildFoliage(textures, applyAlleyGI);
  scene.add(foliageSystem.group);

  // 7. Utility Poles, Overhead Power-Line Web & Retro Streetlights
  setProgress(0.87, 'Mắc dây điện và bật đèn đường…');
  await nextFrame();
  const utilitiesSystem = buildUtilities(textures, archSystem.eaveAnchors, applyAlleyGI);
  scene.add(utilitiesSystem.group);

  // 8. Street Props (AC Units, Potted Plants, Bicycles, Meters, Fallen Leaves)
  setProgress(0.92, 'Đặt chậu cây và xe đạp…');
  await nextFrame();
  const propsSystem = buildStreetProps(
    textures,
    archSystem.acSpots,
    archSystem.plantSpots,
    applyAlleyGI
  );
  scene.add(propsSystem.group);
  const lessonProps = buildLessonProps(applyAlleyGI);
  scene.add(lessonProps.group);
  const residents=buildResidents(lesson.residents,applyAlleyGI);
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  scene.add(residents.group);

  // 9. Distant Compact Car with Headlights On
  setProgress(0.96, 'Bật đèn xe…');
  await nextFrame();
  const carSystem = buildCar(textures, applyAlleyGI);
  scene.add(carSystem.group);

  // 10. Feed Warm HDR Ground-Bounce GI Sources (Streetlights + Headlights + Lit Entrances)
  const warmBounceVecs = [];
  // Streetlights (highest ground-bounce reach)
  for (const sl of utilitiesSystem.streetLights) {
    warmBounceVecs.push(new THREE.Vector4(sl.pos.x, 0.12, sl.pos.z, 1.35));
  }
  // Car headlights (strong bright bounce down the far wet curve!)
  if (carSystem.headlightPositions && carSystem.headlightPositions.length >= 2) {
    const midHead = carSystem.headlightPositions[0]
      .clone()
      .add(carSystem.headlightPositions[1])
      .multiplyScalar(0.5);
    // Project bounce slightly forward onto the wet asphalt in front of the car
    warmBounceVecs.push(new THREE.Vector4(midHead.x, 0.08, midHead.z + 3.2, 2.1));
  }
  // The irradiance volume covers the whole street, including behind the observer.
  for (const {pos, isDoor, intensity} of archSystem.warmLights) {
    const gain = isDoor ? 0.70 : pos.y > 2.9 ? 0.31 : 0.57;
    warmBounceVecs.push(new THREE.Vector4(pos.x, pos.y, pos.z, gain * intensity));
  }
  skyAndGI.setWarmBounces(warmBounceVecs);

  // 11. Procedural Post-Rain Dusk Audio + First-Person Body-Mounted Camera Controller
  const audio = createAlleyAudio();
  const unlockAudioOnce = () => audio.unlock();
  window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
  window.addEventListener('keydown', unlockAudioOnce, { passive: true });

  const viewUI = createInterface(canvas, audio);
  const zone=createVillageWorld({scene,camera,lesson,textures,applyGI:applyAlleyGI,reflection:postProcess.reflectionUniforms,
    alley:[roadSystem,archSystem,foliageSystem,utilitiesSystem,propsSystem,lessonProps,residents,carSystem].map(system=>system.group),
    sky:skyAndGI,originalBounces:warmBounceVecs});
  const controller = createBodyCamController(camera, canvas, {
    zone,
    ...viewUI.hooks,
    poleColliders: [...utilitiesSystem.poleColliders, ...propsSystem.colliders, ...lessonProps.colliders, ...residents.colliders],
    studying: () => preferences.enabled,
    isPuddle: roadSystem.isPuddle,
    onStep: (speedNorm, isPuddle) => audio.triggerFootstep(speedNorm, isPuddle)
  });
  viewUI.bind(controller);
  const exploration = enableExploration({scene,camera,canvas,lesson,residents,zone,road:roadSystem,controller,preferences});

  // Resize handler
  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / Math.max(1,h);
    camera.fov = walkingFov(camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(w, h, false);
    postProcess.resize(w, h);
  }
  window.addEventListener('resize', onResize);

  // Main real-time render loop
  let lastTime = performance.now();
  let elapsed = 0;
  let frameCount = 0;
  let fpsAccum = 0;
  let fpsFrames = 0;
  let smoothedFps = 0;
  let slowPeriods = 0, fastPeriods = 0;
  document.addEventListener('visibilitychange', () => {
    lastTime = performance.now();
    fpsFrames = fpsAccum = slowPeriods = fastPeriods = 0;
    if (document.hidden) audio.suspend();
    else audio.resume();
  });
  let hudUpdateTimer = 0;
  let isReady = false;

  function updateHud(dt, totalTime) {
    hudUpdateTimer += dt;
    if (hudUpdateTimer < 0.08) return;
    hudUpdateTimer = 0;

    viewUI.sync();
    if (hudTimecode) {
      const baseSec = 18 * 3600 + 42 * 60 + 14 + totalTime;
      const hh = Math.floor(baseSec / 3600) % 24;
      const mm = Math.floor((baseSec % 3600) / 60);
      const ss = Math.floor(baseSec % 60);
      const pad = (n) => String(n).padStart(2, '0');
      hudTimecode.textContent = `${pad(hh)}:${pad(mm)}:${pad(ss)}`;
    }
    if (hudExposure) {
      const ev = postProcess.getCurrentEV();
      const sign = ev >= 0 ? '+' : '';
      hudExposure.textContent = `EV ${sign}${ev.toFixed(1)}`;
    }
    if (hudFps) {
      hudFps.textContent = `${Math.round(smoothedFps)} FPS`;
    }
  }

  function animate(now) {
    if (gpuLost) return;
    requestAnimationFrame(animate);
    if (document.hidden) return;
    const frameSeconds = Math.max(0.0001, (now - lastTime) * 0.001);
    const dt = Math.min(0.10, frameSeconds);
    lastTime = now;
    elapsed += dt;
    frameCount++;

    fpsAccum += frameSeconds;
    fpsFrames++;
    if (!isReady) {
      fpsAccum = fpsFrames = 0;
    } else if (fpsAccum >= 0.7) {
      smoothedFps = fpsFrames / fpsAccum;
      fpsAccum = fpsFrames = 0;
      // Use long windows and a wide dead band to avoid chasing one slow frame.
      if (quality === 'auto') {
        slowPeriods = smoothedFps < 33 ? slowPeriods+1 : 0;
        fastPeriods = smoothedFps > 54 ? fastPeriods+1 : 0;
        if (slowPeriods >= 3 && renderScale > 0.61) {
          renderScale = Math.max(0.6,renderScale - 0.14);
          slowPeriods = 0;
          onResize();
        } else if (fastPeriods >= 9 && renderScale < 1) {
          renderScale = Math.min(1,renderScale + 0.10);
          fastPeriods = 0;
          onResize();
        }
      }
    }

    controller.update(dt, elapsed);
    audio.update(dt, camera.position);
    if(zone.active)zone.update(elapsed,reducedMotion.matches);
    else{
      roadSystem.update(elapsed);
      foliageSystem.update(elapsed);
      carSystem.update(elapsed);
      residents.update(elapsed,camera,reducedMotion.matches);
    }
    exploration.update(dt);

    renderView(dt);
    viewUI.frame();
    updateHud(dt, elapsed);

    if (!isReady && frameCount >= 4) {
      isReady = true;
      setProgress(1.0, 'Đã sẵn sàng');
      if (loadingOverlay) loadingOverlay.classList.add('hidden');
    }
  }

  function renderView(dt) {
    renderer.info.reset();
    if(!zone.active){
      archSystem.update(camera);
      utilitiesSystem.update(camera);
    }
    skyAndGI.update(elapsed, camera);
    postProcess.render(dt, elapsed);
  }

  // Debug & Visual Lookdev API
  window.__alleyDebug = {
    get ready() { return isReady; },
    get errors() { return runtimeErrors; },
    gotoPreset(idx) {
      controller.gotoPreset(idx, false);
      controller.update(0.016, elapsed);
      renderView(0.016);
      return controller.getState();
    },
    setView(z, u, y, yaw, pitch) {
      controller.setView(z, u, y, yaw, pitch);
      controller.update(0.016, elapsed);
      renderView(0.016);
      return controller.getState();
    },
    setIdleSway(flag) { controller.setIdleSway(flag); },
    capture() {
      // The browser can discard the drawing buffer after presenting each frame.
      renderView(0.001);
      return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    },
    setHudVisible(flag) {
      controller.toggleHud(flag);
    },
    setExposureBias(ev) { postProcess.setExposureBias(ev); },
    setAutoExposure(flag) { postProcess.setAutoExposureEnabled(flag); },
    setDistortion(flag) { postProcess.setDistortionEnabled(flag); exploration.setDistortion(flag); },
    wordAt: exploration.targetAt,
    portable: exploration.targets,
    stats() {
      return {
        ready: isReady,
        frames: frameCount,
        fps: Math.round(smoothedFps),
        ev: Number(postProcess.getCurrentEV().toFixed(2)),
        resolution: [canvas.width,canvas.height],
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        camera: controller.getState(),
        errors: [...runtimeErrors]
      };
    }
  };

  // Start rendering
  setProgress(0.99, 'Chuẩn bị khung hình đầu tiên…');
  // Let the browser schedule compilation without blocking the whole loading screen.
  camera.updateMatrixWorld();
  await nextFrame();
  await renderer.compileAsync(scene,camera);
  lastTime = performance.now();
  requestAnimationFrame(animate);
}

boot().catch((err) => {
  runtimeErrors.push(`BootError: ${err?.stack || err?.message || String(err)}`);
  if (loadingStatus) {
    loadingStatus.textContent = `Lỗi khởi tạo · ${err?.message || err}`;
    loadingStatus.style.color = '#ff8070';
  }
  console.error(err);
});
