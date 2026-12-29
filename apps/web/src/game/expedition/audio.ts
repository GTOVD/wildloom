import { useCallback, useEffect, useRef, useState } from "react";
import type { Duel, Move } from "@wildloom/protocol";

/** Browser keys for mute and volume. Values stay on this origin only. */
export const AUDIO_MUTE_KEY = "wildloom.audio.mute";
export const AUDIO_VOLUME_KEY = "wildloom.audio.volume";
export const DEFAULT_VOLUME = 0.65;

export type AudioCue = "footfall" | "water" | Move;

export const CUE_LABEL: Record<AudioCue, string> = {
  footfall: "Step",
  water: "Splash",
  strike: "Strike",
  guard: "Guard",
  setup: "Setup",
  switch: "Switch",
};

const MOVES: readonly Move[] = ["strike", "guard", "setup", "switch"];
const LAND_STEP_PX = 14;
const WATER_STEP_PX = 10;
const TELEPORT_PX = 80;
const CUE_MS = 800;

type Prefs = { mute: boolean; volume: number };

let ctx: AudioContext | undefined;
let master: GainNode | undefined;
let noise: AudioBuffer | undefined;
let unlocked = false;
let prefs: Prefs = { mute: true, volume: DEFAULT_VOLUME };
let visibilityBound = false;

export function parseMute(raw: string | null): boolean {
  if (raw === "0" || raw === "false") return false;
  return true;
}

export function parseVolume(raw: string | null): number {
  if (raw == null || raw.trim() === "") return DEFAULT_VOLUME;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.min(1, Math.max(0, value));
}

export function readAudioPrefs(): Prefs {
  if (typeof localStorage === "undefined") return { mute: true, volume: DEFAULT_VOLUME };
  try {
    return {
      mute: parseMute(localStorage.getItem(AUDIO_MUTE_KEY)),
      volume: parseVolume(localStorage.getItem(AUDIO_VOLUME_KEY)),
    };
  } catch {
    return { mute: true, volume: DEFAULT_VOLUME };
  }
}

export function writeAudioPrefs(next: Prefs) {
  prefs = { mute: next.mute, volume: Math.min(1, Math.max(0, next.volume)) };
  applyGain();
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(AUDIO_MUTE_KEY, prefs.mute ? "1" : "0");
    localStorage.setItem(AUDIO_VOLUME_KEY, String(prefs.volume));
  } catch { /* Guest storage may be blocked; keep the in-memory choice. */ }
}

function hidden() {
  return typeof document !== "undefined" && document.hidden;
}

function applyGain() {
  if (!master) return;
  master.gain.value = prefs.mute || hidden() ? 0 : prefs.volume;
}

function AudioCtor(): typeof AudioContext | undefined {
  if (typeof window === "undefined") return undefined;
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

function graph(context: AudioContext) {
  if (!master || master.context !== context) {
    master = context.createGain();
    master.connect(context.destination);
  }
  applyGain();
  return master;
}

function noiseBuffer(context: AudioContext) {
  if (noise && noise.sampleRate === context.sampleRate) return noise;
  const length = context.sampleRate;
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  noise = buffer;
  return buffer;
}

function tone(
  context: AudioContext, dest: AudioNode, type: OscillatorType,
  freq: number, dur: number, gain: number, when = 0, slide = 0,
) {
  const t = context.currentTime + when;
  const osc = context.createOscillator();
  const amp = context.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(amp).connect(dest);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function burst(
  context: AudioContext, dest: AudioNode, dur: number, freq: number, gain: number,
  filter: BiquadFilterType, when = 0,
) {
  const t = context.currentTime + when;
  const src = context.createBufferSource();
  const band = context.createBiquadFilter();
  const amp = context.createGain();
  src.buffer = noiseBuffer(context);
  band.type = filter;
  band.frequency.setValueAtTime(freq, t);
  band.Q.value = filter === "bandpass" ? 1.4 : 0.7;
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(band).connect(amp).connect(dest);
  src.start(t);
  src.stop(t + dur + 0.02);
}

/** Original oscillator and noise figures. No recorded or third-party samples. */
function synthesize(context: AudioContext, dest: AudioNode, cue: AudioCue) {
  switch (cue) {
    case "footfall":
      tone(context, dest, "sine", 92, 0.07, 0.22, 0, -28);
      burst(context, dest, 0.05, 280, 0.12, "lowpass");
      break;
    case "water":
      burst(context, dest, 0.16, 720, 0.16, "bandpass");
      tone(context, dest, "sine", 240, 0.12, 0.08, 0.01, 90);
      break;
    case "strike":
      tone(context, dest, "square", 520, 0.045, 0.09);
      burst(context, dest, 0.04, 1800, 0.1, "highpass");
      break;
    case "guard":
      tone(context, dest, "triangle", 180, 0.1, 0.16);
      tone(context, dest, "sine", 120, 0.12, 0.1, 0.01);
      break;
    case "setup":
      tone(context, dest, "sine", 330, 0.08, 0.12);
      tone(context, dest, "sine", 440, 0.1, 0.12, 0.07);
      break;
    case "switch":
      tone(context, dest, "triangle", 400, 0.07, 0.12);
      tone(context, dest, "triangle", 260, 0.09, 0.12, 0.06);
      break;
  }
}

function syncSuspend() {
  if (!ctx) return;
  if (hidden() || prefs.mute) {
    applyGain();
    if (ctx.state === "running") void ctx.suspend();
    return;
  }
  applyGain();
  if (unlocked && ctx.state === "suspended") void ctx.resume();
}

function bindVisibility() {
  if (visibilityBound || typeof document === "undefined") return;
  visibilityBound = true;
  document.addEventListener("visibilitychange", syncSuspend);
  window.addEventListener("pagehide", () => {
    if (ctx?.state === "running") void ctx.suspend();
  });
}

/** Create or resume the context. Call only from a click, tap or key gesture. */
export async function unlockAudio() {
  const Ctor = AudioCtor();
  if (!Ctor) return false;
  bindVisibility();
  if (!ctx) ctx = new Ctor();
  graph(ctx);
  unlocked = true;
  if (hidden() || prefs.mute) {
    applyGain();
    if (ctx.state === "running") await ctx.suspend();
    return ctx.state !== "closed";
  }
  if (ctx.state === "suspended") await ctx.resume();
  applyGain();
  return ctx.state === "running";
}

export function audioRunning() {
  return !!(unlocked && ctx && ctx.state === "running" && !prefs.mute && !hidden());
}

/** Play a cue when sound is on, unlocked and the page is visible. */
export function playCue(cue: AudioCue) {
  if (!unlocked || !ctx || prefs.mute || hidden() || prefs.volume <= 0) return false;
  if (ctx.state !== "running") return false;
  synthesize(ctx, graph(ctx), cue);
  return true;
}

export function isMove(value: string | undefined): value is Move {
  return !!value && (MOVES as readonly string[]).includes(value);
}

export function useFieldAudio({ playing, x, y, water, duel }: {
  playing: boolean; x?: number; y?: number; water?: boolean; duel?: Duel;
}) {
  const [mute, setMuteState] = useState(true);
  const [volume, setVolumeState] = useState(DEFAULT_VOLUME);
  const [cue, setCue] = useState("");
  const travel = useRef(0);
  const lastPos = useRef<{ x: number; y: number; water: boolean }>();
  const lastDuel = useRef("");
  const cueTimer = useRef(0);

  const flash = useCallback((next: AudioCue) => {
    window.clearTimeout(cueTimer.current);
    setCue(CUE_LABEL[next]);
    cueTimer.current = window.setTimeout(() => setCue(""), CUE_MS);
  }, []);

  const emit = useCallback((next: AudioCue) => {
    const heard = playCue(next);
    if (!heard) flash(next);
  }, [flash]);

  const persist = useCallback((nextMute: boolean, nextVolume: number) => {
    writeAudioPrefs({ mute: nextMute, volume: nextVolume });
    setMuteState(nextMute);
    setVolumeState(nextVolume);
    syncSuspend();
  }, []);

  const unlockFromGesture = useCallback(async () => {
    return unlockAudio();
  }, []);

  useEffect(() => {
    const saved = readAudioPrefs();
    prefs = saved;
    setMuteState(saved.mute);
    setVolumeState(saved.volume);
    bindVisibility();
    if (saved.mute) return;
    const onGesture = () => { void unlockFromGesture(); };
    window.addEventListener("pointerdown", onGesture, { once: true });
    window.addEventListener("keydown", onGesture, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, [unlockFromGesture]);

  useEffect(() => () => window.clearTimeout(cueTimer.current), []);

  useEffect(() => {
    if (!playing || x === undefined || y === undefined) {
      lastPos.current = undefined;
      travel.current = 0;
      return;
    }
    const wet = !!water;
    const prev = lastPos.current;
    lastPos.current = { x, y, water: wet };
    if (!prev) return;
    if (wet !== prev.water) {
      travel.current = 0;
      emit("water");
      return;
    }
    const dist = Math.hypot(x - prev.x, y - prev.y);
    if (dist < 0.4 || dist > TELEPORT_PX) {
      if (dist > TELEPORT_PX) travel.current = 0;
      return;
    }
    travel.current += dist;
    const stride = wet ? WATER_STEP_PX : LAND_STEP_PX;
    if (travel.current < stride) return;
    travel.current = 0;
    emit(wet ? "water" : "footfall");
  }, [playing, x, y, water, emit]);

  useEffect(() => {
    if (!duel) {
      lastDuel.current = "";
      return;
    }
    const stamp = `${duel.id}|${duel.turn}|${duel.last.join(",")}`;
    const prev = lastDuel.current;
    lastDuel.current = stamp;
    if (!prev || prev === stamp) return;
    const move = duel.last[0];
    if (isMove(move)) emit(move);
  }, [duel, emit]);

  const setMuted = useCallback(async (next: boolean) => {
    if (!next) await unlockFromGesture();
    persist(next, volume);
    if (!next && !playCue("footfall")) flash("footfall");
  }, [flash, persist, unlockFromGesture, volume]);

  const setVolume = useCallback(async (next: number) => {
    await unlockFromGesture();
    persist(mute, next);
  }, [mute, persist, unlockFromGesture]);

  return { mute, volume, cue, setMuted, setVolume, unlockFromGesture };
}
