import { oval, path } from "./woodland";

type Brush = CanvasRenderingContext2D;
export type Stride = { x: number; y: number; left: boolean; back: boolean; phase: number; lastStep: number };

const ink = "#34232b";

function rucksack(c: Brush) {
  path(c, "M-12 8 Q-11 1 -3 2 L8 2 Q13 2 13 11 L14 22 Q9 26 -10 24 Q-14 23 -12 8", "#a74c25", ink, 2);
  path(c, "M-11 7 Q-6 4 11 6 L12 13 Q2 17 -10 13 Z", "#e88232", "#783525", 1.5);
  path(c, "M-6 15 H8 V21 H-6 Z", "#ce6626", "#753724", 1.3);
  path(c, "M-2 11 H3 V17 H-2 Z", "#feda5d", ink, 1.1);
  path(c, "M-13 3 Q-15 -3 -10 -4 L11 -4 Q16 -4 14 4 Q13 6 10 6 H-10 Q-13 6 -13 3", "#7eb9ac", ink, 1.8);
  oval(c, "#37756e", 11, 1, 3, 4);
  path(c, "M-8 -4 H-5 V6 H-8 Z M5 -4 H8 V6 H5 Z", "#73391e");
}

/** Paint around the player's centre, with feet at +31 and eyes at -6. */
export function drawExplorer(c: Brush, motion: Stride, swimming: boolean, time: number, self: boolean) {
  const walking = time - motion.lastStep < .12;
  const stride = walking ? Math.sin(motion.phase) : 0;
  const bob = swimming ? Math.sin(time * 3) * 1.7 + 9 : Math.sin(time * 2.8) * .85 - Math.abs(stride) * 2;
  const back = motion.back;
  const coat = self ? "#167576" : "#6653a1";
  const cap = self ? "#ff9e27" : "#ea6356";
  c.save();
  c.lineJoin = c.lineCap = "round";
  if (swimming) {
    for (let i = 0; i < 2; i++) {
      const phase = (time * (walking ? 1.25 : .6) + i / 2) % 1;
      c.beginPath();
      c.ellipse(0, 19, 19 + 20 * phase, 6 + 8 * phase, 0, 0, Math.PI * 2);
      c.strokeStyle = `rgba(205,255,250,${1 - phase})`;
      c.lineWidth = 2;
      c.stroke();
    }
    c.beginPath();
    c.rect(-48, -60, 96, 81);
    c.clip();
  } else {
    oval(c, "#11372e4d", 2, 31, 20, 6);
    oval(c, "#10282962", 0, 30, 13, 3.5);
  }
  if (motion.left) c.scale(-1, 1);
  c.translate(0, bob);
  c.rotate(stride * .047);
  if (!back) {
    c.save();
    c.translate(-6, -1);
    rucksack(c);
    c.restore();
  }
  for (const side of [-1, 1]) {
    c.save();
    c.translate(side * 6 + stride * side * 2, side * stride * 4);
    path(c, "M-5 16 H5 L4 28 H-4 Z", "#304052", ink, 2);
    path(c, "M-5 23 L4 23 Q10 27 7 31 H-5 Q-7 27 -5 23", "#6c3c29", ink, 2);
    path(c, "M-4 24 H4 L6 26 H-4 Z", "#d78135");
    c.restore();
  }
  path(c, "M-11 2 Q0 -4 11 2 L13 19 Q1 23 -12 19 Z", coat, ink, 2.2);
  path(c, "M-10 6 L-5 8 L-5 19 H-8 Z M6 7 L10 6 L9 18 L6 19 Z", "#efa053", ink, 1);
  path(c, "M-1 7 H1 V20 H-1 Z", "#8ed0b3");
  for (const side of [-1, 1]) {
    c.save();
    c.translate(side * 12, 5);
    c.rotate(-side * (.36 + stride * side * .48 + (swimming ? 1 : 0)));
    oval(c, "#fcbe83", 0, 11, 4.1, 4.8);
    c.strokeStyle = ink;
    c.lineWidth = 1.7;
    c.stroke();
    path(c, "M-4 10 Q-7 -2 0 -3 Q6 -3 5 10 Z", coat, ink, 1.8);
    path(c, "M-4 7 H5 V10 H-4 Z", "#ffeac0");
    c.restore();
  }
  path(c, `M-6 2 Q-16 4 -25 ${8 + Math.sin(time * 4) * 3} L-21 12 L-22 16 L-7 9 Z`, "#e34626", ink, 1.6);
  path(c, "M-13 0 Q-2 7 13 -1 L11 6 L2 11 L-10 7 Z", "#ff4930", ink, 1.8);
  path(c, "M-8 4 L8 5 L3 8 Z", "#ff9962");
  if (back) rucksack(c);

  // Hair, ears and face. Keep a strong dark contour against sunlit ground.
  c.translate(walking && !back ? 2 : 0, -Math.abs(stride));
  path(c, "M-16 -22 Q-22 -12 -17 -6 L-20 -2 L-14 -3 L-13 2 L-10 0 Q0 8 11 1 L15 3 L15 -2 L19 -1 Q16 -9 17 -18 Z", "#573327", ink, 2);
  if (!back) {
    oval(c, "#efa06b", -14, -6, 4.5, 5);
    path(c, "M-13 -15 Q-16 4 1 5 Q18 5 15 -15 Z", "#ffca91", ink, 1.8);
    path(c, "M-15 -17 L-12 -6 L-7 -13 L-7 -8 L2 -14 L7 -11 L6 -15 L15 -11 L13 -19 Z", "#603726", ink, 1.2);
    for (const side of [-1, 1]) {
      const x = side * 6.5 + 2;
      const blink = time % 4.7 < .14;
      oval(c, "#34202a", x, -6, 2.15, blink ? .57 : 3.2);
      if (!blink) oval(c, "#fffcef", x + .6, -7.4, .8, .95);
      oval(c, "#f38961", side * 10 + 1, -2.7, 2.8, 1.45);
    }
    path(c, "M0 -1 Q2 1 4 -1", "transparent", "#773b32", 1.2);
  }
  // Round expedition cap, stitched brim and a two-leaf enamel pin.
  path(c, "M-19 -16 Q-19 -33 -4 -35 Q13 -38 18 -18 L18 -13 Q0 -10 -19 -16", cap, ink, 2.3);
  path(c, "M-17 -19 Q-16 -32 -4 -33 Q-11 -28 -9 -20 Z", "#ffda6c");
  path(c, "M6 -33 Q12 -25 10 -17 L17 -16 Q16 -27 6 -33", "#bd481e");
  path(c, "M-18 -19 Q0 -15 17 -20 L18 -14 Q0 -9 -19 -15 Z", "#8d4021", ink, 1.3);
  if (!back) {
    path(c, "M-19 -17 Q-7 -12 17 -17 Q32 -11 14 -10 Q-4 -10 -19 -17", "#ffc44c", ink, 1.9);
    path(c, "M-10 -18 Q-16 -28 -22 -29 Q-22 -20 -10 -18 Q-8 -30 -13 -32 Q-16 -26 -10 -18", "#99da49", "#294735", 1.3);
    oval(c, "#ffe672", -10, -18, 2.6, 2.6);
  }
  c.restore();
  if (swimming) {
    path(c, "M-23 18 Q-6 23 23 18 Q7 27 -20 22 Z", "#d2fffa");
    oval(c, "#f0fff7", 13, 24, 4, 1.12);
  }
}
