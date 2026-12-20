// Lichess Standard acoustic chess sound player (pre-decoded Web Audio buffers for sub-1ms latency)

const SOUND_URLS = {
  move: '/sounds/Move.mp3',
  capture: '/sounds/Capture.mp3',
  notify: '/sounds/GenericNotify.mp3',
};

let audioCtx = null;
const decodedBuffers = {};
let preloadPromise = null;

function getContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function ensurePreloaded(ctx) {
  if (preloadPromise) return preloadPromise;
  preloadPromise = Promise.all(
    Object.entries(SOUND_URLS).map(async ([key, url]) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return;
        const arr = await res.arrayBuffer();
        decodedBuffers[key] = await ctx.decodeAudioData(arr);
      } catch {
        /* ignore decode errors */
      }
    })
  );
  return preloadPromise;
}

function triggerBuffer(ctx, key, delaySec = 0, volume = 0.85) {
  const buf = decodedBuffers[key];
  if (!buf) return false;
  const src = ctx.createBufferSource();
  const gain = ctx.createGain();
  src.buffer = buf;
  gain.gain.value = volume;
  src.connect(gain);
  gain.connect(ctx.destination);
  src.start(ctx.currentTime + delaySec);
  return true;
}

function fallbackHtmlAudio(key) {
  const url = SOUND_URLS[key];
  if (!url) return;
  try {
    const el = new Audio(url);
    el.volume = 0.85;
    el.play().catch(() => {});
  } catch {
    /* ignore */
  }
}

/**
 * Plays an authentic Lichess Standard move sound.
 * @param {'move' | 'capture' | 'castle' | 'check' | 'promote' | 'gameOver'} kind
 */
export function playChessSound(kind = 'move') {
  try {
    const ctx = getContext();
    if (!ctx) return;
    ensurePreloaded(ctx);

    if (kind === 'gameOver') {
      if (!triggerBuffer(ctx, 'notify', 0, 0.72)) fallbackHtmlAudio('notify');
      return;
    }

    if (kind === 'capture') {
      if (!triggerBuffer(ctx, 'capture', 0, 0.9)) fallbackHtmlAudio('capture');
      return;
    }

    if (kind === 'castle') {
      const ok = triggerBuffer(ctx, 'move', 0, 0.85);
      if (ok) {
        triggerBuffer(ctx, 'move', 0.085, 0.8);
      } else {
        fallbackHtmlAudio('move');
      }
      return;
    }

    // Standard move (and clean non-capture check/promotion)
    if (!triggerBuffer(ctx, 'move', 0, 0.88)) fallbackHtmlAudio('move');
  } catch {
    /* audio playback blocked or unavailable */
  }
}

/**
 * Classifies a chess.js move result (or tree node with SAN) into a sound kind.
 */
export function getSoundKindForMove(moveRes, chessAfter) {
  if (chessAfter?.isGameOver?.()) return 'gameOver';
  if (moveRes?.captured || (typeof moveRes?.san === 'string' && moveRes.san.includes('x'))) {
    return 'capture';
  }
  if (
    moveRes?.flags?.includes('k') ||
    moveRes?.flags?.includes('q') ||
    moveRes?.san === 'O-O' ||
    moveRes?.san === 'O-O-O'
  ) {
    return 'castle';
  }
  return 'move';
}
