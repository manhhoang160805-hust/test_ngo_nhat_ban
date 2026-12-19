import * as THREE from 'three';
import {
  PLAYER_SPAWN,
  CAR_POSE,
  ROAD_HALF_WIDTH,
  getCenterX,
  getCenterDX,
  getRightNormal,
  alleyToWorld,
  getRoadHeight
} from '../core/alleyCurve.js';

const Z_MIN = -30.2;
const Z_MAX = 29.0;
const LATERAL_LIMIT = ROAD_HALF_WIDTH - 0.14;
const WALK_SPEED = 1.45;
const FAST_SPEED = 2.65;
const PITCH_MIN = -1.22;
const PITCH_MAX = 1.28;
const PLAYER_COLLIDER_RADIUS = 0.28;

/**
 * Shortest signed angular difference (to - from) wrapped to [-PI, +PI].
 */
function wrapAngleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function walkingFov(aspect) {
  return THREE.MathUtils.lerp(73, 60, THREE.MathUtils.smoothstep(aspect, 0.80, 1.75));
}

// Retain physical WASD on alternate keyboard layouts. Some virtual keyboards
// and accessibility tools only provide a character, with no physical code.
function inputCode({ code, key }) {
  if (/^Numpad[1-5]$/.test(code) && /^[1-5]$/.test(key)) return 'Digit' + key;
  if (code && code !== 'Unidentified' && code !== 'Process') return code;
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase();
  if (/^[1-5]$/.test(key)) return 'Digit' + key;
  if (key === ' ' || key === 'Spacebar') return 'Space';
  if (key === 'Shift') return 'ShiftLeft';
  return key;
}

/**
 * Project a world-space (x, z) point onto the curving alley centerline via 4 Newton steps.
 * Returns { z, u } where z is the spine coordinate and u is signed lateral offset.
 */
function projectToAlley(worldX, worldZ) {
  let s = THREE.MathUtils.clamp(worldZ, Z_MIN - 4, Z_MAX + 4);
  for (let i = 0; i < 4; i++) {
    const cx = getCenterX(s);
    const dx = getCenterDX(s);
    const f1 = (cx - worldX) * dx + (s - worldZ);
    const f2 = dx * dx + 1.0;
    s -= f1 / f2;
  }
  const cx = getCenterX(s);
  const right = getRightNormal(s);
  const u = (worldX - cx) * right.x + (worldZ - s) * right.z;
  return { z: s, u };
}

/**
 * Build the 5 curated first-person inspection viewpoints.
 */
function buildViewPresets() {
  // Compute exact aim toward the idling car's blazing headlights for Preset 4 (index 3)
  const p4World = alleyToWorld(-23.7, -0.22, 1.54);
  const dxCar = CAR_POSE.position.x - p4World.x;
  const dzCar = CAR_POSE.position.z - p4World.z;
  const distCar = Math.hypot(dxCar, dzCar);
  const carYaw = Math.atan2(-dxCar, -dzCar);
  const carPitch = Math.atan2(1.08 - 1.54, Math.max(1.0, distCar));

  return [
    {
      name: 'Hero Entrance Establishing View',
      ...PLAYER_SPAWN, y: PLAYER_SPAWN.eyeHeight
    },
    {
      name: 'Low Puddle & Gutter Material Close-Up',
      z: 12.2,
      u: 0.46,
      y: 1.14,
      yaw: -0.23,
      pitch: -0.145
    },
    {
      name: 'Mid-Alley Overhead Wires, Pines & Dusk Clouds',
      z: 4.4,
      u: 0.18,
      y: 1.59,
      yaw: 0.035,
      pitch: 0.375
    },
    {
      name: 'Far-Curve Approach Facing Car Headlights',
      z: -23.7,
      u: -0.22,
      y: 1.54,
      yaw: carYaw,
      pitch: carPitch
    },
    {
      name: 'Reverse View Looking Back Up Alley',
      z: -16.0,
      u: 0.2,
      y: 1.58,
      yaw: Math.PI - 0.08,
      pitch: 0.04
    }
  ];
}

/**
 * Create an authentic first-person body-mounted camera controller with pointer-lock & drag look,
 * damped WASD/Arrow walking, realistic body-cam gait bob/roll/sway, idle breathing micro-motion,
 * curving alley & pole collision clamping, HUD toggle (H), and 5 curated viewpoints (1-5).
 */
export function createBodyCamController(camera, domElement, options = {}) {
  const poleColliders = Array.isArray(options.poleColliders) ? options.poleColliders : [];
  const onToggleHud = typeof options.onToggleHud === 'function' ? options.onToggleHud : null;
  const onPresetChange = typeof options.onPresetChange === 'function' ? options.onPresetChange : null;
  const onStep = typeof options.onStep === 'function' ? options.onStep : null;
  const onToggleAudio = typeof options.onToggleAudio === 'function' ? options.onToggleAudio : null;

  // Wide body-mounted lens. Allow a little more sky on a tall handset.
  camera.fov = walkingFov(camera.aspect);
  camera.near = 0.08;
  camera.far = 420;
  camera.rotation.order = 'YXZ';
  camera.updateProjectionMatrix();

  const presets = buildViewPresets();

  // Internal controller state
  const worldPos = alleyToWorld(
    PLAYER_SPAWN.z,
    PLAYER_SPAWN.u,
    getRoadHeight(PLAYER_SPAWN.u)
  );
  let spineZ = PLAYER_SPAWN.z;
  let lateralU = PLAYER_SPAWN.u;
  let eyeHeight = PLAYER_SPAWN.eyeHeight;
  let yaw = PLAYER_SPAWN.yaw;
  let pitch = PLAYER_SPAWN.pitch;

  const velocity = new THREE.Vector3();
  let stridePhase = 0;
  let lastStepIndex = 0;
  let groundSpeed = 0;
  let walkBlend = 0;
  let idleSwayEnabled = options.idleSway !== undefined ? Boolean(options.idleSway) : true;
  let activePresetIndex = 0;
  let hudVisible = true;
  let lastTime = 0;
  let walkingTour = false;
  let paused = false;
  let travelSign = -1;
  let walkPointer = null;
  let lookPointer = null;
  const stick = new THREE.Vector2();
  const stickOrigin = new THREE.Vector2();
  const stickUI = document.getElementById('stick');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) idleSwayEnabled = false;

  function setTour(active) {
    if(active&&options.zone?.active)return;
    if (active === walkingTour) return;
    walkingTour = active;
    if (walkingTour) {
      transition = null;
      // Walk in the current viewing direction, avoiding dead ends.
      travelSign = spineZ < Z_MIN + 1.4 ? 1 :
        spineZ > Z_MAX - 1.4 ? -1 : Math.cos(yaw) >= 0 ? -1 : 1;
    }
    options.onTour?.(walkingTour);
  }

  // Smooth transition state for keyboard 1-5 shortcuts
  let transition = null;

  // Input state
  const keys = new Set();
  // Optional one-tap walking in the village uses the same damped movement,
  // collisions and footsteps as holding a key. Never carry it out of a menu.
  let walkingKey='';
  const moving=code=>keys.has(code)||walkingKey===code;
  let isPointerLocked = false;
  let isDragging = false;
  let didDrag = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;

  // Reusable math scratch vectors
  const _fwd = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _wish = new THREE.Vector3();

  /**
   * Clamp worldPos inside the curving alley bounds and smoothly push out of pole colliders.
   */
  function clampWorldPosition(pos) {
    if(options.zone?.active){
      options.zone.slide(pos,lateralU,spineZ);
      spineZ=pos.z;lateralU=pos.x;
      return;
    }
    const proj = projectToAlley(pos.x, pos.z);
    const cz = THREE.MathUtils.clamp(proj.z, Z_MIN, Z_MAX);
    const cu = THREE.MathUtils.clamp(proj.u, -LATERAL_LIMIT, LATERAL_LIMIT);
    alleyToWorld(cz, cu, getRoadHeight(cu), pos);

    // Push smoothly out of utility pole colliders
    if (poleColliders.length > 0) {
      let pushed = false;
      for (const col of poleColliders) {
        const dx = pos.x - col.x;
        const dz = pos.z - col.z;
        const minDist = (col.radius || 0.24) + PLAYER_COLLIDER_RADIUS;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist && distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const push = (minDist - dist) / dist;
          pos.x += dx * push;
          pos.z += dz * push;
          pushed = true;
        }
      }
      if (pushed) {
        const p2 = projectToAlley(pos.x, pos.z);
        spineZ = THREE.MathUtils.clamp(p2.z, Z_MIN, Z_MAX);
        lateralU = THREE.MathUtils.clamp(p2.u, -LATERAL_LIMIT, LATERAL_LIMIT);
        alleyToWorld(spineZ, lateralU, getRoadHeight(lateralU), pos);
        return;
      }
    }

    spineZ = cz;
    lateralU = cu;
  }

  /**
   * Apply current pose + body-cam gait/idle micro-motion to the Three.js camera.
   */
  function applyCameraTransform(time) {
    // Camera right vector on horizontal plane for lateral shoulder sway
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    // Walking body-cam gait (double-frequency vertical head-bob + shoulder sway + roll + pitch nod)
    const gait = reduceMotion ? 0 : walkBlend;
    const walkBobY = -Math.cos(stridePhase * 2.0) * 0.020 * gait;
    const walkSwayX = Math.sin(stridePhase) * 0.016 * gait;
    const walkRoll = Math.sin(stridePhase) * 0.0065 * gait;
    const walkPitch = Math.cos(stridePhase * 2.0 + 0.28) * 0.0036 * gait;

    // Standing organic breathing & chest/hand micro-sway
    const idleWeight = idleSwayEnabled ? (1.0 - walkBlend) : 0.0;
    const idleBobY = (Math.sin(time * 1.48) * 0.0036 + Math.sin(time * 0.63) * 0.0010) * idleWeight;
    const idleSwayX = Math.sin(time * 0.86 + 1.1) * 0.0028 * idleWeight;
    const idleRoll = Math.sin(time * 0.74 + 0.4) * 0.0019 * idleWeight;
    const idlePitch = Math.sin(time * 1.48 - 0.55) * 0.0015 * idleWeight;

    const totalSway = walkSwayX + idleSwayX;
    camera.position.set(
      worldPos.x + rightX * totalSway,
      worldPos.y + eyeHeight + walkBobY + idleBobY,
      worldPos.z + rightZ * totalSway
    );

    camera.rotation.set(
      THREE.MathUtils.clamp(pitch + walkPitch + idlePitch, PITCH_MIN, PITCH_MAX),
      yaw,
      walkRoll + idleRoll,
      'YXZ'
    );
  }

  /**
   * Immediately position camera at explicit alley coordinates & orientation.
   */
  function setView(z, u, y, newYaw, newPitch) {
    setTour(false);
    transition = null;
    walkingKey='';
    velocity.set(0, 0, 0);
    groundSpeed = walkBlend = 0;

    const free=options.zone?.active;
    spineZ = free?z:THREE.MathUtils.clamp(z, Z_MIN, Z_MAX);
    lateralU = free?u:THREE.MathUtils.clamp(u, -LATERAL_LIMIT, LATERAL_LIMIT);
    eyeHeight = typeof y === 'number' ? y : PLAYER_SPAWN.eyeHeight;
    if (typeof newYaw === 'number') yaw = newYaw;
    if (typeof newPitch === 'number') pitch = THREE.MathUtils.clamp(newPitch, PITCH_MIN, PITCH_MAX);

    if(free)worldPos.set(lateralU,0,spineZ);
    else alleyToWorld(spineZ, lateralU, getRoadHeight(lateralU), worldPos);
    clampWorldPosition(worldPos);
    applyCameraTransform(lastTime);
  }

  /**
   * Jump to one of the 5 curated viewpoints (0-based index 0..4).
   * Programmatic calls jump immediately by default; pass smooth=true for damped glide.
   */
  function gotoPreset(index, smooth = false) {
    if(options.zone?.active)return;
    setTour(false);
    const idx = THREE.MathUtils.clamp(Math.floor(index), 0, presets.length - 1);
    const preset = presets[idx];
    activePresetIndex = idx;
    velocity.set(0, 0, 0);
    groundSpeed = 0;

    if (!smooth || reduceMotion) {
      setView(preset.z, preset.u, preset.y, preset.yaw, preset.pitch);
    } else {
      transition = {
        elapsed: 0,
        duration: 0.56 + Math.min(0.6, Math.abs(spineZ-preset.z) * 0.022),
        fromZ: spineZ,
        fromU: lateralU,
        fromY: eyeHeight,
        fromYaw: yaw,
        fromPitch: pitch,
        to: preset
      };
    }

    if (onPresetChange) onPresetChange(idx, preset);
  }

  function toggleHud(visible = !hudVisible) {
    hudVisible = visible;
    if (onToggleHud) onToggleHud(hudVisible);
  }

  // ---------------- Event Handlers ----------------
  const onPointerLockChange = () => {
    isPointerLocked = document.pointerLockElement === domElement;
    if (isPointerLocked) {
      isDragging = false;
    }
  };

  const onPointerDown = (e) => {
    if (paused || e.button !== 0) return;
    if (e.pointerType === 'touch') {
      domElement.setPointerCapture(e.pointerId);
      if (e.clientX < innerWidth * 0.42 && walkPointer === null) {
        walkPointer = e.pointerId;
        stickOrigin.set(e.clientX, e.clientY);
        stickUI.style.left = e.clientX + 'px';
        stickUI.style.top = e.clientY + 'px';
        stickUI.hidden = false;
        return;
      }
      if (lookPointer !== null) return;
    }
    lookPointer = e.pointerId;
    isDragging = true;
    didDrag = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  };

  const onPointerMove = (e) => {
    if (paused) return;
    if (e.pointerId === walkPointer) {
      stick.set(e.clientX-stickOrigin.x, e.clientY-stickOrigin.y).multiplyScalar(1/48).clampLength(0,1);
      stickUI.firstElementChild.style.transform = 'translate('+(stick.x*28)+'px,'+(stick.y*28)+'px)';
      return;
    }
    if (isPointerLocked) {
      transition = null;
      if (e.movementX || e.movementY) setTour(false);
      yaw -= e.movementX * 0.0021;
      pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0021, PITCH_MIN, PITCH_MAX);
      return;
    }
    if (!isDragging || e.pointerId !== lookPointer) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;

    if (!didDrag && Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) > 4) {
      didDrag = true;
    }

    if (didDrag) { transition = null; setTour(false); }
    // Natural drag-to-look (pulling mouse left pans view right or direct mouse-look feel)
    yaw -= dx * 0.0032;
    pitch = THREE.MathUtils.clamp(pitch - dy * 0.0032, PITCH_MIN, PITCH_MAX);
  };

  const onPointerUp = (e) => {
    if (paused) return;
    if (e.pointerId === walkPointer) {
      walkPointer = null;
      stick.set(0,0);
      stickUI.hidden = true;
      stickUI.firstElementChild.style.transform = '';
      return;
    }
    if (e.pointerId !== lookPointer) return;
    lookPointer = null;
    const wasClick = isDragging && !didDrag && e.type !== 'pointercancel';
    isDragging = false;
    if (e.pointerType === 'touch') {
      if (wasClick && !hudVisible) toggleHud(true);
      return;
    }
    if (wasClick && hudVisible && options.studying?.()) return;
    if (wasClick && !isPointerLocked && domElement && typeof domElement.requestPointerLock === 'function') {
      try {
        const res = domElement.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {
        // Pointer lock may be unavailable in headless or restricted contexts; drag-look remains active
      }
    }
  };

  const onKeyDown = (e) => {
    if (paused || e.defaultPrevented) return;
    // Ignore shortcuts when typing inside an input element
    if (e.altKey || e.ctrlKey || e.metaKey || e.target?.matches?.('input, textarea, [contenteditable=true]')) return;
    const code = inputCode(e);
    if (!code || (code === 'Space' && e.target?.tagName === 'BUTTON')) return;
    if(options.zone?.active&&options.zone.tapWalk&&/^Key[WASD]$/.test(code)){
      if(!e.repeat)walkingKey=walkingKey===code?'':code;
      e.preventDefault();
      return;
    }
    if(code==='Escape'||code.startsWith('Arrow'))walkingKey='';
    keys.add(code);

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (e.repeat) return;

    if (code === 'Digit1') gotoPreset(0, true);
    else if (code === 'Digit2') gotoPreset(1, true);
    else if (code === 'Digit3') gotoPreset(2, true);
    else if (code === 'Digit4') gotoPreset(3, true);
    else if (code === 'Digit5') gotoPreset(4, true);
    else if (code === 'KeyH') toggleHud();
    else if (code === 'Space') setTour(!walkingTour);
    else if (code === 'KeyP') options.onPhoto?.();
    else if (code === 'KeyF') options.onFullscreen?.();
    else if (code === 'KeyG') options.onDiagnostics?.();
    else if (code === 'Escape') setTour(false);
    else if (code === 'KeyM' && onToggleAudio) onToggleAudio();
  };

  const onKeyUp = (e) => {
    keys.delete(inputCode(e));
  };

  const onWindowBlur = () => {
    keys.clear();walkingKey='';
    isDragging = false;
    lookPointer = walkPointer = null;
    stick.set(0,0);
    if (stickUI) stickUI.hidden = true;
    setTour(false);
  };

  if (domElement) {
    domElement.addEventListener('pointerdown', onPointerDown);
  }
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('pointerlockchange', onPointerLockChange);

  // Initialize camera to spawn immediately
  clampWorldPosition(worldPos);
  applyCameraTransform(0);

  /**
   * Per-frame update: handles preset transitions, damped WASD movement, collision clamping,
   * and body-cam gait / breathing micro-motion.
   */
  function update(dt = 0.016, time = 0) {
    if (paused) return;
    const safeDt = Math.min(Math.max(dt, 0.0001), 0.1);
    lastTime = time;

    // 1. Check directional walk intent
    let moveFwd = 0;
    let moveRight = 0;
    const pan=Number(keys.has('KeyJ'))-Number(keys.has('KeyL'));
    const tilt=Number(keys.has('KeyI'))-Number(keys.has('KeyK'));
    if(pan||tilt){
      transition=null;
      setTour(false);
      yaw+=pan*safeDt*1.05;
      pitch=THREE.MathUtils.clamp(pitch+tilt*safeDt*.84,PITCH_MIN,PITCH_MAX);
    }
    if (moving('KeyW') || keys.has('ArrowUp')) moveFwd += 1;
    if (moving('KeyS') || keys.has('ArrowDown')) moveFwd -= 1;
    if (moving('KeyD') || keys.has('ArrowRight')) moveRight += 1;
    if (moving('KeyA') || keys.has('ArrowLeft')) moveRight -= 1;

    moveFwd -= stick.y;
    moveRight += stick.x;
    if (moveFwd || moveRight) setTour(false);
    if (walkingTour) {
      const remaining = travelSign > 0 ? Z_MAX-spineZ : spineZ-Z_MIN;
      const look = spineZ + travelSign * 5.8;
      const xAhead = getCenterX(look) - worldPos.x;
      const aim = Math.atan2(-xAhead,worldPos.z-look);
      const turn = wrapAngleDelta(yaw,aim);
      yaw += turn * (1-Math.exp(-safeDt*3.0));
      const endTilt = travelSign < 0 ? 0.24 * (1 - THREE.MathUtils.smoothstep(remaining,0,9)) : 0;
      pitch += (0.078+0.029*Math.sin(spineZ*0.32)-endTilt-pitch)*(1-Math.exp(-safeDt*2.5));
      moveFwd = 0.92 * THREE.MathUtils.smoothstep(remaining,0.2,1.9) * Math.max(0,Math.cos(turn));
      if (remaining < 0.38) setTour(false);
    }
    const hasMoveInput = moveFwd !== 0 || moveRight !== 0;

    // Cancel any active preset glide as soon as player manually walks
    if (hasMoveInput && transition) {
      transition = null;
    }

    // 2. Active smooth preset glide (triggered by keyboard 1-5)
    if (transition) {
      transition.elapsed += safeDt;
      const rawT = Math.min(1, transition.elapsed / transition.duration);
      const t = rawT*rawT*(3-2*rawT);
      spineZ = THREE.MathUtils.lerp(transition.fromZ, transition.to.z, t);
      lateralU = THREE.MathUtils.lerp(transition.fromU, transition.to.u, t);
      eyeHeight = THREE.MathUtils.lerp(transition.fromY, transition.to.y, t);
      yaw = transition.fromYaw + wrapAngleDelta(transition.fromYaw, transition.to.yaw) * t;
      pitch = THREE.MathUtils.lerp(transition.fromPitch, transition.to.pitch, t);
      alleyToWorld(spineZ, lateralU, getRoadHeight(lateralU), worldPos);
      if (rawT >= 1) transition = null;
      walkBlend = THREE.MathUtils.lerp(walkBlend, 0, 1 - Math.exp(-safeDt * 12));
      applyCameraTransform(time);
      return;
    }

    // 3. Gently return eye height to natural standing height when walking away from low preset
    if (hasMoveInput && Math.abs(eyeHeight - PLAYER_SPAWN.eyeHeight) > 0.002) {
      eyeHeight = THREE.MathUtils.lerp(eyeHeight, PLAYER_SPAWN.eyeHeight, 1 - Math.exp(-safeDt * 5.0));
    }

    // 4. Compute damped ground-plane walking velocity relative to camera yaw
    _fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    _right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    _wish.set(0, 0, 0);
    if (hasMoveInput) {
      _wish.addScaledVector(_fwd, moveFwd).addScaledVector(_right, moveRight);
      if (_wish.lengthSq() > 1) _wish.normalize();
      const targetSpeed = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? FAST_SPEED : WALK_SPEED;
      _wish.multiplyScalar(targetSpeed);
    }

    const damp = 1 - Math.exp(-safeDt * 9.0);
    velocity.lerp(_wish, damp);

    let speed = Math.hypot(velocity.x, velocity.z);
    if (speed > 0.002) {
      const oldX = worldPos.x, oldZ = worldPos.z;
      worldPos.x += velocity.x * safeDt;
      worldPos.z += velocity.z * safeDt;
      clampWorldPosition(worldPos);
      // Cancel pressure against a wall. Residual sideways velocity must not
      // push the player into a door jamb when the corridor opens up.
      if(options.zone?.active){
        if(worldPos.x===oldX)velocity.x=0;
        if(worldPos.z===oldZ)velocity.z=0;
      }
      // Use actual displacement. A wall should stop both steps and head bob.
      speed = Math.min(speed, Math.hypot(worldPos.x-oldX, worldPos.z-oldZ) / safeDt);
      if(walkingKey&&speed<.002)walkingKey='';
    }

    // 5. Advance realistic body-cam stride phase & blend weight
    groundSpeed = speed;
    const targetWalkWeight = THREE.MathUtils.clamp(speed / WALK_SPEED, 0, 1.35);
    walkBlend = THREE.MathUtils.lerp(walkBlend, Math.min(1.15, targetWalkWeight), 1 - Math.exp(-safeDt * 10.0));
    if (speed > 0.04) {
      stridePhase += safeDt * Math.min(9.6, 4.45 * speed);
      const stepIdx = Math.floor(stridePhase / Math.PI);
      if (stepIdx > lastStepIndex) {
        lastStepIndex = stepIdx;
        if (onStep) {
          const footU = lateralU + ((stepIdx & 1) ? 0.085 : -0.085);
          const isPuddle = options.zone?.active?options.zone.wet(footU,spineZ):options.isPuddle?.(spineZ, footU)??false;
          onStep(speed / WALK_SPEED, isPuddle);
        }
      }
    }

    applyCameraTransform(time);
  }

  function setIdleSway(enabled) {
    idleSwayEnabled = Boolean(enabled);
    applyCameraTransform(lastTime);
  }

  function getState() {
    const speed = groundSpeed;
    return {
      z: spineZ,
      u: lateralU,
      y: eyeHeight,
      yaw,
      pitch,
      speed,
      isWalking: speed > 0.05,
      tour: walkingTour,
      pointerLocked: isPointerLocked,
      presetIndex: activePresetIndex,
      hudVisible,
      worldPosition: worldPos.clone()
    };
  }

  function dispose() {
    if (domElement) {
      domElement.removeEventListener('pointerdown', onPointerDown);
    }
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    keys.clear();
  }

  return {
    update,
    setPaused(value) {
      paused=value;
      if(value) {
        onWindowBlur();
        transition=null;
        velocity.set(0,0,0);
        groundSpeed=walkBlend=0;
        if(isPointerLocked) document.exitPointerLock?.();
      }
    },
    setView,
    gotoPreset,
    toggleHud,
    toggleTour: () => setTour(!walkingTour),
    setIdleSway,
    getState,
    dispose
  };
}
