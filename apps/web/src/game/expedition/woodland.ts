// Illustration coordinates are in the same 54-unit space as the landscape.
// The origin of each prop is the point where it meets the ground.
type Brush = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;
type Random = () => number;
export const TAU = Math.PI * 2;

export function random(seed: number): Random {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function oval(c: Brush, color: Paint, x: number, y: number, rx: number, ry: number, angle = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, angle, 0, TAU);
  c.fillStyle = color;
  c.fill();
}

export function wash(c: Brush, x: number, y: number, radius: number, center: string, edge: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, center);
  g.addColorStop(1, edge);
  return g;
}

export function path(c: Brush, d: string, fill: Paint, outline?: string, weight = 1) {
  const shape = new Path2D(d);
  c.fillStyle = fill;
  c.fill(shape);
  if (outline) {
    c.strokeStyle = outline;
    c.lineWidth = weight;
    c.stroke(shape);
  }
}

// A tapered, slightly folded brush stroke, rather than an oval leaf.
function leaf(c: Brush, color: Paint, x: number, y: number, dx: number, dy: number, width: number) {
  const nx = dy * width, ny = -dx * width;
  c.beginPath();
  c.moveTo(x, y);
  c.quadraticCurveTo(x + dx * .45 + nx, y + dy * .45 + ny, x + dx, y + dy);
  c.quadraticCurveTo(x + dx * .7 - nx * .55, y + dy * .7 - ny * .55, x, y);
  c.fillStyle = color;
  c.fill();
}

// In order: ambient occlusion, underside, reflected green, midtones, sun, leaf tips.
const greens = {
  fern: ["#102f34", "#124636", "#196044", "#267a48", "#409849", "#73b640", "#b0d945", "#e0ed76"],
  jade: ["#112f39", "#114340", "#12604d", "#198156", "#319c55", "#54b95b", "#93d953", "#ceef7b"],
  lime: ["#233c2d", "#295830", "#3c7833", "#549435", "#78b637", "#a4ce40", "#d1e94d", "#fcf99b"],
  pine: ["#112b37", "#124143", "#14534e", "#236b57", "#32865b", "#57a761", "#87cb6c", "#c6ed89"],
  frost: ["#253152", "#344c6e", "#41678b", "#5492a4", "#96cacc", "#c7e4ed", "#e4f7ff", "#ffffff"],
  ember: ["#382439", "#653344", "#963c42", "#bf4b3d", "#df672f", "#fa9738", "#ffbd52", "#ffe48a"],
  iris: ["#292452", "#3a3873", "#55519c", "#796bc1", "#9488e7", "#b8aafa", "#ecbbfd", "#ffe1fe"],
};
export type Leaves = keyof typeof greens;

function bough(c: Brush, rng: Random, colors: string[], x: number, y: number, r: number, value: number) {
  const tint = (step: number) => colors[Math.min(7, Math.max(0, step + value))]!;
  const g = wash(c, x - .38 * r, y - .62 * r, r * 1.36, tint(3), tint(-1));
  oval(c, g, x, y, r, .77 * r);
  // Break the silhouette into sprays of different sizes, staying in the
  // same pool of light, then pick out individual leaves along each ridge.
  for (let i = 0; i < 19; i++) {
    const a = i * TAU / 19;
    const sx = Math.sin(a), sy = Math.cos(a);
    const px = x + sx * r * .86, py = y + sy * r * .66;
    const width = r * (.13 + rng() * .23);
    oval(c, g, px, py, width, width * .86, a);
    for (let j = 0; j < 4; j++) {
      const dx = (sx + rng() - .5) * width * 1.54;
      const dy = (sy + rng() - .5) * width * 1.45;
      leaf(c, rng() < .7 ? g : tint(Math.round(.6 - sx - sy)), px, py, dx, dy, .38);
    }
  }
  for (let i = 0; i < 30; i++) {
    const a = rng() * TAU, d = Math.sqrt(rng());
    const dx = Math.cos(a) * d, dy = Math.sin(a) * d;
    const px = x + dx * r, py = y + dy * r * .78;
    const size = (.13 + rng() * .2) * r;
    const lit = Math.round(1.35 - dx - dy * 1.9 + rng() * 1.4);
    for (let j = 0; j < 3; j++) {
      leaf(c, tint(lit - j), px - j * 1.3, py + j, size * (.65 - j * .78), -size * (.35 + rng()), .42);
    }
  }
}

function tree(c: Brush, rng: Random, colors: string[], pine: boolean) {
  const bark = c.createLinearGradient(-14, 0, 13, 0);
  bark.addColorStop(0, "#a06b3b");
  bark.addColorStop(.32, "#78432b");
  bark.addColorStop(.75, "#4a2f24");
  bark.addColorStop(1, "#302222");
  path(c, "M-30 1 Q-9 -5 -12 -27 L-34 -59 L-9 -42 L-4 -75 L6 -71 L10 -40 L33 -56 L14 -26 Q7 -4 28 2 Q12 3 6 0 L-2 7 L-5 0 Q-20 6 -30 1", bark, "#263027", 2);
  path(c, "M-23 0 Q-6 -9 -10 -32 Q-3 -18 -10 -6 L-6 -8 Z M-4 2 L-2 -16 L0 -6 Z M11 -31 L20 -44 L7 -36 Z", "#ce8944");
  path(c, "M-4 -10 L-4 -33 L-1 -22 Z M2 -13 L5 -32 L6 -7 L14 0 L4 -3 Z", "#3b2922");
  for (let i = 0; i < 12; i++) {
    const x = (rng() - .5) * 48;
    leaf(c, colors[3 + i % 3]!, x, 3 + rng() * 3, x * .3, -4 - rng() * 8, .32);
  }
  if (pine) {
    for (let tier = 0; tier < 6; tier++) {
      const y = -42 - tier * 16, r = 50 - tier * 6.7;
      const g = wash(c, -r * .4, y - 20, r * 1.5, colors[5]!, colors[0]!);
      for (let i = 0; i < 15; i++) {
        const dx = Math.cos(i * 2.4) * r;
        const dy = 27 + 9 * Math.sin(i * 2.4);
        leaf(c, g, 0, y - 27, dx, dy, .45);
        for (let k = 0; k < 13; k++) {
          const s = rng() * .8 + .2;
          const level = Math.round(4 - dx / r - s * 3 + rng() * 2);
          leaf(c, colors[level]!, dx * s, y - 29 + dy * s, dx * .2 + rng() * 9 - 5, 7 + rng() * 10, .26);
        }
      }
    }
  } else {
    const tilt = rng() * 14 - 7;
    bough(c, rng, colors, 3, -54, 38, 0);
    bough(c, rng, colors, 29, -63, 26, 0);
    bough(c, rng, colors, -27, -68, 30, 1);
    bough(c, rng, colors, 18 + tilt, -88, 31, 1);
    bough(c, rng, colors, -6, -60, 23, 1);
    bough(c, rng, colors, -24 + tilt, -87, 25, 2);
    bough(c, rng, colors, tilt, -104, 27, 3);
    for (let i = 0; i < 4; i++) {
      const a = rng() * TAU;
      bough(c, rng, colors, Math.cos(a) * 40, -76 + Math.sin(a) * 34, 8 + rng() * 10, Math.round(1 - Math.sin(a)));
    }
  }
}

function flowers(c: Brush, rng: Random, petals: string) {
  for (let i = 0; i < 9; i++) {
    const x = rng() * 38 - 19, y = rng() * 8 - 3;
    const h = 7 + rng() * 14, r = 1.3 + rng() * 1.7;
    leaf(c, "#316633", x - 3, y, 3, -h, .1);
    leaf(c, "#afe34e", x - 3, y, -7, -h * .52, .3);
    oval(c, "#25422966", x, y - h + 1.5, r * 1.5, r * 1.25);
    for (let j = 0; j < 5; j++) {
      const a = j * TAU / 5;
      oval(c, petals, x + Math.cos(a) * r, y - h + Math.sin(a) * r * .86, r * .86, r * .64, a);
    }
    oval(c, "#f59030", x, y - h, r * .7, r * .6);
    oval(c, "#ffec5e", x - .4, y - h - .4, r * .5, r * .48);
  }
}

function rocks(c: Brush, rng: Random, crystal: boolean) {
  for (let i = 0; i < 4; i++) {
    c.save();
    c.translate(i === 0 ? 0 : rng() * 44 - 22, i * 2);
    const scale = !i ? 1 : .2 + rng() * .32;
    c.scale(scale, scale);
    if (crystal) {
      path(c, "M-13 -4 L-8 -36 L4 -51 L14 -34 L8 -3 L-1 2 Z", "#8a6bd4", "#473466", 2);
      path(c, "M-13 -4 L-8 -36 L4 -51 L0 -31 L-2 0 Z", "#74ede9");
      path(c, "M4 -51 L14 -34 L0 -31 Z", "#fff5fc");
      path(c, "M0 -31 L14 -34 L8 -3 Z", "#bc9aff");
    } else {
      path(c, "M-24 -7 L-18 -19 L-4 -28 L11 -26 L21 -16 L25 -5 L15 1 L-6 3 L-22 0 Z", "#506167", "#38494a", 2);
      path(c, "M-24 -7 L-18 -19 L-4 -28 L11 -26 L17 -20 L8 -10 L-10 -4 Z", "#8b9890");
      path(c, "M-18 -19 L-4 -28 L11 -26 L2 -21 Z", "#ccd1af");
      path(c, "M0 -13 L12 -18 L8 -10 L-10 -4 L-7 -7 Z M-21 -2 L-12 -2 L-6 3 Z", "#718480");
      path(c, "M11 -7 L21 -16 L25 -5 L15 1 L-6 3 Z", "#344749");
    }
    c.restore();
  }
}

function fern(c: Brush, rng: Random, colors: string[]) {
  for (let i = 0; i < 15; i++) {
    const dx = (rng() - .5) * 64, dy = -6 - rng() * (28 - Math.abs(dx) * .52);
    const color = Math.floor(rng() * 3) + 2;
    leaf(c, colors[color]!, 0, 3, dx, dy, .39);
    leaf(c, colors[color + 2]!, 0, 2, dx, dy, .16);
  }
}

export type Prop = "tree" | "fir" | "bush" | "fern" | "flowers" | "stone" | "crystal" | "caps" | "lily";

function illustrate(c: Brush, kind: Prop, palette: Leaves, variant: number) {
  const colors = greens[palette], rng = random(84937 + variant * 11371);
  switch (kind) {
    case "tree":
    case "fir":
      tree(c, rng, colors, kind === "fir");
      break;
    case "bush":
      bough(c, rng, colors, -12, -14, 16, 1);
      bough(c, rng, colors, 10, -11, 17, 1);
      bough(c, rng, colors, -1, -23, 18, 2);
      if (variant === 1) flowers(c, rng, "#ff9292");
      break;
    case "fern":
      fern(c, rng, colors);
      break;
    case "flowers":
      flowers(c, rng, ["#fff9da", "#ffce25", "#ff8695", "#dcc4ff"][variant]!);
      break;
    case "stone":
    case "crystal":
      rocks(c, rng, kind === "crystal");
      break;
    case "caps":
      for (let i = 0; i < 3; i++) {
        c.save();
        c.translate([0, -9, 8][i]!, i * 2);
        c.scale(1 - .23 * i, 1 - .23 * i);
        oval(c, "#ffe4ac", 0, -6, 3.3, 7);
        path(c, "M-9 -10 Q-8 -20 0 -20 Q8 -19 9 -10 Q1 -6 -9 -10", "#ed4930", "#863723");
        oval(c, "#fffae0", -3, -16, 2.5, 1.8, -.3);
        oval(c, "#ffeab6", 4, -13, 1.8, 1.4);
        c.restore();
      }
      break;
    case "lily":
      for (let i = 0; i < 4; i++) {
        const x = rng() * 38 - 19, y = -rng() * 14, r = 7 + rng() * 6;
        oval(c, "#053e50aa", x + 1, y + 3, r + 1, r * .68);
        c.beginPath();
        c.ellipse(x, y, r, r * .7, -.3, .55, TAU);
        c.lineTo(x, y);
        c.fillStyle = i % 2 ? "#85c746" : "#519d49";
        c.fill();
        leaf(c, "#c9ec69", x - r, y, r, -r * .62, .21);
        if (i === 3) {
          for (let j = -2; j < 3; j++) leaf(c, j % 2 ? "#ff8cad" : "#ffdfed", x, y, j * 5, -11 + j * j, .45);
          oval(c, "#ffe87b", x, y - 3, 3, 2);
        }
      }
  }
}

export function createIllustrations() {
  const atlas = new Map<string, HTMLCanvasElement>();
  return (kind: Prop, palette: Leaves, variant: number) => {
    const key = `${kind}:${palette}:${variant}`;
    const cached = atlas.get(key);
    if (cached) return cached;
    const large = kind === "tree" || kind === "fir";
    const image = document.createElement("canvas");
    image.width = large ? 320 : 160;
    image.height = large ? 352 : 144;
    const c = image.getContext("2d")!;
    c.translate(image.width / 2, image.height - 24);
    c.scale(2, 2);
    c.lineJoin = "round";
    illustrate(c, kind, palette, variant);
    if (atlas.size > 96) atlas.delete(atlas.keys().next().value!);
    atlas.set(key, image);
    return image;
  };
}
