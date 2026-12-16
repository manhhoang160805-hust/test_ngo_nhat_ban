import { CAR_POSE } from './alleyCurve.js';

/**
 * Zero-dependency Web Audio API procedural soundscape for the post-rain Japanese alley:
 *  - Soft twilight suburban breeze & damp air hush
 *  - Sporadic stereo-panned rainwater droplets dripping off eaves into gutters & puddles
 *  - Distance-attenuated low idling compact car engine hum near the far curve
 *  - Synchronized wet-asphalt & occasional gentle puddle-splash footsteps
 */
export function createAlleyAudio() {
  let ctx = null;
  let masterGain = null;
  let engineGain = null;
  let noiseBuffer = null;
  let initialized = false;
  let muted = false;
  let dripTimer = 0.6;

  function buildNoiseBuffer(audioCtx) {
    const length = audioCtx.sampleRate * 3;
    const buf = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    // Soft pink-ish filtered noise via Paul Kellet's approximation
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }
    return buf;
  }

  function unlock() {
    if (initialized) {
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      ctx = new AudioCtx();
      noiseBuffer = buildNoiseBuffer(ctx);

      masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(muted ? 0.0 : 0.72, ctx.currentTime);
      masterGain.connect(ctx.destination);

      // 1. Soft damp evening air / distant suburban twilight ambience
      const ambSrc = ctx.createBufferSource();
      ambSrc.buffer = noiseBuffer;
      ambSrc.loop = true;

      const ambLow = ctx.createBiquadFilter();
      ambLow.type = 'lowpass';
      ambLow.frequency.value = 340;

      const ambGain = ctx.createGain();
      ambGain.gain.value = 0.20;

      ambSrc.connect(ambLow);
      ambLow.connect(ambGain);
      ambGain.connect(masterGain);
      ambSrc.start();

      // 2. Subtle high-frequency wet-gutter trickle hush
      const trickleSrc = ctx.createBufferSource();
      trickleSrc.buffer = noiseBuffer;
      trickleSrc.loop = true;

      const trickleBand = ctx.createBiquadFilter();
      trickleBand.type = 'bandpass';
      trickleBand.frequency.value = 2600;
      trickleBand.Q.value = 1.4;

      const trickleGain = ctx.createGain();
      trickleGain.gain.value = 0.022;

      trickleSrc.connect(trickleBand);
      trickleBand.connect(trickleGain);
      trickleGain.connect(masterGain);
      trickleSrc.start();

      // 3. Distant idling compact car engine hum (attenuated dynamically by player distance)
      engineGain = ctx.createGain();
      engineGain.gain.value = 0.008;
      engineGain.connect(masterGain);

      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 140;
      engineFilter.connect(engineGain);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 52;
      const g1 = ctx.createGain();
      g1.gain.value = 0.55;
      osc1.connect(g1);
      g1.connect(engineFilter);
      osc1.start();

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 104.5;
      const g2 = ctx.createGain();
      g2.gain.value = 0.25;
      osc2.connect(g2);
      g2.connect(engineFilter);
      osc2.start();

      initialized = true;
    } catch (_) {
      // Ignore if audio context cannot start in restricted environments
    }
  }

  function playRainDrip() {
    if (!ctx || !masterGain || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    const baseFreq = 950 + Math.random() * 1450;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 0.72, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.42, now + 0.048);

    const amp = 0.012 + Math.random() * 0.018;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(amp, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = (Math.random() - 0.5) * 1.6;
      osc.connect(gain);
      gain.connect(panner);
      panner.connect(masterGain);
    } else {
      osc.connect(gain);
      gain.connect(masterGain);
    }

    osc.start(now);
    osc.stop(now + 0.10);
  }

  function triggerFootstep(speedNorm = 1.0, isPuddle = false) {
    if (!ctx || !masterGain || !noiseBuffer || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const vol = Math.min(1.2, Math.max(0.35, speedNorm));

    // Soft rubber sole thud on wet asphalt
    const thudOsc = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(115 + Math.random() * 25, now);
    thudOsc.frequency.exponentialRampToValueAtTime(42, now + 0.065);
    thudGain.gain.setValueAtTime(0.085 * vol, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    thudOsc.connect(thudGain);
    thudGain.connect(masterGain);
    thudOsc.start(now);
    thudOsc.stop(now + 0.09);

    // Wet grit / subtle puddle splash burst
    const gritSrc = ctx.createBufferSource();
    gritSrc.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = isPuddle ? (1900 + Math.random() * 700) : (1200 + Math.random() * 450);
    filter.Q.value = isPuddle ? 0.85 : 1.5;

    const gritGain = ctx.createGain();
    const peak = (isPuddle ? 0.14 : 0.065) * vol;
    const dur = isPuddle ? 0.14 : 0.085;
    gritGain.gain.setValueAtTime(0.0001, now);
    gritGain.gain.linearRampToValueAtTime(peak, now + 0.012);
    gritGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    gritSrc.connect(filter);
    filter.connect(gritGain);
    gritGain.connect(masterGain);
    gritSrc.start(now, Math.random() * 2.0, dur + 0.02);
  }

  function update(dt, playerPos) {
    if (!initialized || !ctx || ctx.state !== 'running') return;

    // Proximity-based distant idling car rumble
    if (engineGain && playerPos) {
      const dx = playerPos.x - CAR_POSE.position.x;
      const dz = playerPos.z - CAR_POSE.position.z;
      const dist = Math.hypot(dx, dz);
      const target = Math.min(0.11, 1.25 / (8.0 + dist * dist * 0.16));
      engineGain.gain.setTargetAtTime(target, ctx.currentTime, 0.15);
    }

    // Periodic post-rain eave droplets
    dripTimer -= dt;
    if (dripTimer <= 0) {
      playRainDrip();
      dripTimer = 0.35 + Math.random() * 1.45;
    }
  }

  function toggleMute() {
    unlock();
    muted = !muted;
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(muted ? 0.0 : 0.72, ctx.currentTime, 0.06);
    }
    return !muted;
  }

  function isMuted() {
    return muted;
  }

  function dispose() {
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
  }

  function suspend() {
    if (ctx?.state === 'running') ctx.suspend().catch(() => {});
  }
  function resume() {
    if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
  }
  return { unlock, update, triggerFootstep, toggleMute, isMuted, suspend, resume, dispose };
}
