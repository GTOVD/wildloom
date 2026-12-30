import { useEffect, useRef, type MutableRefObject } from "react";
import type { Intent, Kind, Point } from "@wildloom/protocol";
import { bindCreatureLooks, drawCreature } from "./fauna";
import { speciesSpritePending } from "./speciesSprites";
import { createLandscape } from "./landscape";
import { TILE } from "./terrain";
import type { Scene } from "./connection";

const UNITS = TILE / 16;

export function Portrait({ element, size = 170, variant = 0, speciesId, generation }: { element: Kind; size?: number; variant?: number; speciesId?: string; generation?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current!.getContext("2d")!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0, last = -100;
    function paint(now: number) {
      const waiting = speciesSpritePending(speciesId, element);
      if ((!reduced && size > 56) || waiting) frame = requestAnimationFrame(paint);
      if (now - last < 40) return;
      last = now;
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.clearRect(0, 0, size * 1.35, size * 1.2);
      drawCreature(ctx, element, size * .675, size * .6, size, now / 1000, variant, speciesId, generation);
    }
    paint(0);
    return () => cancelAnimationFrame(frame);
  }, [element, size, variant, speciesId, generation]);
  return <canvas aria-hidden ref={ref} width={size * 2.7} height={size * 2.4} style={{ width: size * 1.35 }} />;
}

/** Distant valley and framing boughs for the field station. */
export function Valley() {
  return <svg className="valley" aria-hidden viewBox="0 0 1600 960" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop stopColor="#a1d5c8"/><stop offset=".39" stopColor="#fff1c4"/><stop offset=".7" stopColor="#d8e7a3"/>
      </linearGradient>
      <radialGradient id="mist"><stop stopColor="#fff8d9"/><stop offset="1" stopColor="#fff8d9" stopOpacity="0"/></radialGradient>
      <g id="pine"><path d="M0 0l-12 38 5-3-14 32 8-3-15 32 26-5v19h4V91l26 5-16-34 9 5-15-32 6 3Z"/></g>
      <g id="leaf"><path d="M0 0Q5-36 60-30Q45 6 0 0Z"/><path d="M0 0 47-25" stroke="#e2ec9b" opacity=".22" strokeWidth="2"/></g>
      <g id="bough">
        <path d="M-80 300Q60 50 440-20Q90-15-80 140" fill="#173f34"/>
        {Array.from({ length: 54 }, (_, i) => <use key={i} href="#leaf"
          fill={["#16483b","#205743","#357653","#45875a","#669d5a"][i % 5]}
          transform={`translate(${i * 9} ${210 * Math.exp(-i / 20) - 45 + Math.sin(i * 3) * 22}) rotate(${35 + Math.sin(i * 17) * 84}) scale(${1.4 - i / 75})`}/>)}
      </g>
    </defs>
    <rect width="1600" height="960" fill="url(#sky)"/>
    <ellipse cx="800" cy="235" rx="720" ry="535" fill="url(#mist)"/>
    <path fill="#91c5b2" d="M0 240L120 290 280 215 360 284 513 247 847 431 1050 380 1240 220 1370 284 1500 174 1600 238V860H0Z"/>
    <path fill="#71af99" d="M0 240Q250 302 550 486T1240 400L1600 235V960H0Z"/>
    {[0, 1, 2].map(j => <g key={j} fill={["#579682","#347760","#205644"][j]}>
      {Array.from({ length: 62 }, (_, i) => {
        const y = 510 + 130*j - Math.abs(31-i)*7 + 38*Math.sin(i*58);
        return <use key={i} href="#pine" transform={`translate(${i*27} ${y}) scale(${1.4+j*.5} ${2+j*.8})`}/>;
      })}
      <path d={`M0 ${400+j*140}Q830 ${900+j*85} 1600 ${400+j*140}V960H0Z`}/>
    </g>)}
    <use href="#bough"/><use href="#bough" transform="translate(1600 0) scale(-1 1)"/>
    <use href="#bough" transform="translate(0 960) scale(1.4 -1.6)"/><use href="#bough" transform="translate(1600 960) scale(-1.4 -1.6)"/>
    {Array.from({ length: 80 }, (_, i) => <circle key={i} cx={800+793*Math.sin(45*i)} cy={650+275*Math.sin(76*i)} r={1+i%4} fill="#ffef9f" opacity={.3+i%5*.12}/>)}
  </svg>;
}

export function Landscape({ scene, id, seed, paused, send, interact, gather }: {
  scene: MutableRefObject<Scene>; id: string; seed: string; paused: boolean;
  send: (msg: Intent) => void; interact: () => void; gather?: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const action = useRef(interact);
  action.current = interact;
  const forage = useRef(gather);
  forage.current = gather;
  const post = useRef(send);
  post.current = send;
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext("2d")!;
    const draw = createLandscape(seed);
    let frame = 0, last = 0;
    const positions = new Map<string, Point>();
    function paint(now: number) {
      frame = requestAnimationFrame(paint);
      const ease = 1 - Math.exp(-Math.min(200, now - last) / 48);
      last = now;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const scale = Math.min(2, devicePixelRatio);
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
      }
      const { players, wilds, nodes } = scene.current;
      bindCreatureLooks(wilds.map(w => ({ x: w.x * UNITS, y: w.y * UNITS, look: w.variant ?? 0 })));
      for (const key of positions.keys()) if (!players.some(p => p.id === key)) positions.delete(key);
      const smooth = players.map(p => {
        const prev = positions.get(p.id) ?? p;
        const at = { ...p, x: prev.x + (p.x - prev.x) * ease, y: prev.y + (p.y - prev.y) * ease };
        positions.set(p.id, at);
        return at;
      });
      const me = positions.get(id);
      if (!me || !width || !height) return;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      draw(ctx, width, height, me.x, me.y, now / 1000, smooth, wilds, id, scene.current.timeIndex, nodes ?? []);
    }
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [id, seed, scene]);

  useEffect(() => {
    if (paused) return;
    const canvas = ref.current!;
    const held = new Set<string>();
    let drag: Point | undefined;
    let moving = false;
    const axis = (a: string, b: string) => Number(held.has(a) || held.has(b));
    function walk() {
      const x = drag?.x ?? axis("d", "arrowright") - axis("a", "arrowleft");
      const y = drag?.y ?? axis("s", "arrowdown") - axis("w", "arrowup");
      if (x || y || moving) post.current({ t: "walk", x, y });
      moving = !!(x || y);
    }
    function reset() { drag = undefined; held.clear(); walk(); }
    function key(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (!["w","a","s","d","arrowup","arrowdown","arrowleft","arrowright","e","g"," "].includes(k)) return;
      if (k === " " && e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      if (e.repeat) return;
      if (e.type === "keyup") held.delete(k);
      else if (k === "e") action.current();
      else if (k === "g") forage.current?.();
      else if (k === " ") post.current({ t: "swim" });
      else held.add(k);
      walk();
    }
    function steer(e: PointerEvent) {
      if (e.type === "pointerdown") {
        canvas.setPointerCapture(e.pointerId);
        canvas.focus();
      }
      if (!canvas.hasPointerCapture(e.pointerId)) return;
      const x = e.clientX - innerWidth/2, y = e.clientY - innerHeight/2;
      drag = Math.hypot(x, y) > 18 ? { x, y } : undefined;
      if (e.type === "pointerdown") walk();
    }
    const timer = window.setInterval(walk, 100);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", reset);
    canvas.addEventListener("pointerdown", steer);
    canvas.addEventListener("pointermove", steer);
    canvas.addEventListener("lostpointercapture", reset);
    return () => {
      reset();
      clearInterval(timer);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", reset);
      canvas.removeEventListener("pointerdown", steer);
      canvas.removeEventListener("pointermove", steer);
      canvas.removeEventListener("lostpointercapture", reset);
    };
  }, [paused]);
  return <canvas ref={ref} tabIndex={-1} className="world" aria-label="Explore with the arrow keys, WASD, or hold a direction on the map" />;
}
