import { drawSpeciesSprite, speciesSpritePending } from "./speciesSprites";

// The illustrations share a 200-unit-high artboard. Cache only the static
// contours; gradients and joint transforms belong to the current canvas.
const contours = new Map<string, Path2D>();
type Paint = string | CanvasGradient;

function shape(data: string) {
  let path = contours.get(data);
  if (!path) {
    path = new Path2D(data);
    contours.set(data, path);
  }
  return path;
}

class Brush {
  readonly sway: number;
  readonly lift: number;
  readonly blink: number;

  constructor(readonly c: CanvasRenderingContext2D, readonly ink: string, t: number, readonly look: number) {
    this.sway = Math.sin(t * 2.2);
    this.lift = Math.sin(t * 2.9 + 0.8);
    this.blink = Math.min(1, Math.abs(Math.sin(t * 0.79 + 1.4)) * 15);
  }

  g(y1: number, y2: number, light: string, mid: string, dark: string): CanvasGradient {
    const g = this.c.createLinearGradient(0, y1, 0, y2);
    g.addColorStop(0, light);
    g.addColorStop(0.55, mid);
    g.addColorStop(1, dark);
    return g;
  }

  p(data: string, fill: Paint, width = 0, stroke = this.ink) {
    const path = shape(data);
    this.c.fillStyle = fill;
    this.c.fill(path);
    if (width) this.line(data, stroke, width);
  }

  line(data: string, color = this.ink, width = 2.4) {
    this.c.strokeStyle = color;
    this.c.lineWidth = width;
    this.c.stroke(shape(data));
  }

  oval(x: number, y: number, rx: number, ry: number, fill: Paint, width = 0, tilt = 0, stroke = this.ink) {
    const c = this.c;
    c.beginPath();
    c.ellipse(x, y, rx, ry, tilt, 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
    if (width) {
      c.strokeStyle = stroke;
      c.lineWidth = width;
      c.stroke();
    }
  }

  turn(x: number, y: number, radians: number, draw: () => void) {
    this.c.save();
    this.c.translate(x, y);
    this.c.rotate(radians);
    this.c.translate(-x, -y);
    draw();
    this.c.restore();
  }

  pair(axis: number, draw: () => void) {
    draw();
    this.c.save();
    this.c.translate(axis * 2, 0);
    this.c.scale(-1, 1);
    draw();
    this.c.restore();
  }

  eye(x: number, y: number, r: number, iris: string, tilt = 0) {
    const c = this.c;
    c.save();
    c.translate(x, y);
    c.rotate(tilt);
    c.scale(r / 10, r / 10);
    if (this.blink < 0.22) {
      this.line('M-10 1Q0 -5 10 1', this.ink, 3);
    } else {
      c.scale(1, this.blink);
      this.oval(0, 0, 10, 12.4, this.g(-10, 11, '#221d32', '#372a42', iris), 2.2, 0, '#271f32');
      this.oval(0, -2, 7.1, 8.8, '#231f32');
      this.p('M-8 -5Q-3 -15 7 -7Q-1 -11 -8 -1Z', '#fff9e944');
      this.oval(-3.5, -5.4, 3.65, 3.8, '#fff');
      this.oval(4, 4, 1.75, 1.75, '#fffdeb');
      this.line('M-5 8Q-1 11 3 9', '#fffde483', 1.35);
    }
    c.restore();
  }

  smile(x: number, y: number, scale = 1) {
    this.c.save();
    this.c.translate(x, y);
    this.c.scale(scale, scale);
    this.line('M-9 4Q-5 10 0 4Q5 10 9 4M0 1V4', this.ink, 2.2);
    this.p('M-6 -1C-7 -5 7 -5 6 -1Q0 7 -6 -1Z', '#412637');
    this.oval(-1.7, -2, 2, 0.9, '#fffacf99');
    this.c.restore();
  }

  blush(x: number, y: number, r = 10) {
    this.oval(x, y, r, r * 0.48, '#fa826779');
    this.oval(x - 2, y - 1, 2.1, 1, '#fff1d6ac');
  }

  paw(x: number, y: number, r: number, fill: Paint) {
    this.oval(x, y, r, r * 0.7, fill, 3);
    for (const offset of [-0.26, 0.26]) {
      this.oval(x + r * offset, y + r * 0.45, 1, r * 0.21, this.ink);
    }
  }

  glint(x: number, y: number, r: number, fill = '#fffbd6') {
    this.c.save();
    this.c.translate(x, y);
    this.c.scale(r / 10, r / 10);
    this.p('M0 -10Q1 -1 8 0Q1 1 0 10Q-1 1 -8 0Q-1 -1 0 -10Z', fill);
    this.c.restore();
  }
}

function ember(b: Brush) {
  b.c.translate(-9, 0);
  const fur = b.g(28, 117, '#ffcf67', '#ff8034', '#d03e26');
  const cream = b.g(94, 154, '#fffce3', '#ffebbb', '#e69960');
  // A brush of fire, with a separate tongue of light inside the flame.
  b.turn(126, 167, b.sway * 0.037, () => {
    b.p('M105 171C110 129 161 130 150 86Q163 91 167 100C181 75 167 53 179 28C186 64 219 72 203 113Q211 110 215 102C217 164 168 194 105 171Z',
      b.g(29, 182, '#ffd052', '#ff6924', '#aa2228'), 3.7);
    b.p('M119 169C145 143 167 148 162 115Q174 120 174 129C200 104 174 79 181 50C186 82 212 84 196 128L207 120Q192 173 119 169Z',
      b.g(56, 172, '#fff8af', '#ffc837', '#ff7324'));
    b.p('M152 161Q176 152 186 114Q190 125 187 138L197 131Q185 158 152 161', '#fff8ba');
    b.line('M187 66Q204 85 200 101', '#fff4aa', 3);
    b.glint(201, 41 + b.lift * 3, 7, '#ffae28');
  });
  b.p('M51 160Q48 115 88 109C125 96 162 137 149 175Q145 189 99 186L61 184Z',
    b.g(110, 185, '#ffaf40', '#ea5523', '#a6272b'), 3.8);
  b.p('M119 158Q133 139 145 151Q138 149 133 159L142 157Q135 171 117 172Z', '#ff9b3c');
  b.paw(128, 181, 17, cream);
  b.pair(81, () => {
    b.p('M49 137Q47 167 51 182L74 182L78 147Z', b.g(137, 180, '#f9772e', '#b33826', '#532d38'), 3.2);
    b.paw(61, 186, 14, b.g(175, 196, '#8d4430', '#59303a', '#382533'));
  });
  b.p('M38 106Q30 127 40 141L48 133Q52 150 66 155L66 147L81 164L95 150L94 157Q112 149 115 133L122 140Q130 120 119 106Z', cream, 3);
  b.p('M51 117Q64 139 81 148L79 138L92 143L115 118Z', '#e6965282');
  b.turn(81, 105, -0.055 + b.sway * 0.022, () => {
    b.pair(81, () => {
      b.p('M29 76C14 58 13 16 20 11Q25 6 67 44L52 72Z', fur, 3.8);
      b.p('M18 35Q15 14 21 12Q26 11 48 28L36 24L37 31L26 26Z', '#59303a');
      b.p('M32 65Q24 47 25 24Q43 36 55 56Z', '#a83b34', 2.5);
      b.p('M31 63L29 40L38 50L37 42L51 59Z', '#ffbf86');
    });
    b.p('M23 75Q29 45 62 39L55 31L75 33Q79 25 96 22L90 33L106 32L99 40Q133 46 139 76L150 78L142 90L153 94Q130 124 81 124Q30 123 9 94L20 90L12 78Z', fur, 3.8);
    b.pair(81, () => {
      b.p('M13 95L29 95L23 86Q53 89 81 106V122Q33 121 13 95Z', cream);
      b.p('M29 71Q32 56 52 51Q36 59 35 70Z', '#ffe590');
      b.p('M40 67Q46 58 57 65Q50 64 40 67Z', '#8b332c');
      b.blush(38, 95, 9);
    });
    b.p('M67 41L79 48L94 39L82 60Z', '#ffe095');
    b.oval(81, 106, 21, 13.4, '#fff4cf');
    b.eye(53, 82, 10.8, '#ff9d32', -0.12);
    b.eye(109, 82, 10.8, '#ff9d32', 0.12);
    b.smile(81, 101, 1.13);
    marks(b, 'ember');
  });
}

function tide(b: Brush) {
  b.c.translate(-8, 0);
  const blue = b.g(42, 129, '#94e9e1', '#359eb1', '#235378');
  const foam = b.g(80, 133, '#fffde5', '#e8f9eb', '#88cfcf');
  b.turn(135, 166, b.sway * 0.055, () => {
    b.p('M122 143C167 159 184 144 179 111Q160 108 157 79Q182 78 188 95Q194 77 214 73Q218 105 195 114C212 169 166 199 116 180Z',
      b.g(75, 188, '#62ebdd', '#2598b1', '#164770'), 3.6);
    b.line('M168 87Q183 93 185 107M204 85Q193 96 192 106M188 124Q192 155 161 164', '#9ff7e2', 3.3);
    b.oval(175, 173, 5, 2.6, '#74dfda', 0, -0.55);
  });
  b.oval(89, 144, 60, 48, b.g(106, 192, '#3baac0', '#207b9a', '#22476b'), 3.5);
  b.oval(89, 153, 41, 35, foam);
  b.pair(89, () => {
    b.paw(53, 182, 19, b.g(169, 195, '#69d2d6', '#419db4', '#276185'));
  });
  b.turn(89, 113, 0.072 + b.sway * 0.036, () => {
    b.pair(89, () => {
      b.p('M38 99Q8 100 3 68Q17 70 30 73Q22 57 26 47Q47 57 51 75Z', blue, 3.1);
      b.line('M13 78L37 89M31 59L39 75', '#aafadf', 2.5);
      b.oval(41, 55, 20, 20, blue, 3.4);
      b.oval(41, 56, 12, 12, '#205172');
      b.oval(41, 60, 8, 7, '#db9180');
    });
    b.p('M24 87C24 54 51 36 78 34C64 13 90 0 107 6Q92 11 96 22Q110 8 129 20Q113 23 110 37C163 53 171 115 126 125C84 139 22 125 24 87Z', blue, 3.7);
    b.p('M83 33Q74 15 97 9Q81 21 91 31Q102 17 118 19Q104 22 103 34L93 44Z', '#c3ffe9');
    b.p('M27 89C51 108 71 81 89 85C110 81 126 108 152 87C153 115 126 128 89 128C52 127 29 116 27 89Z', foam);
    b.pair(89, () => {
      b.blush(44, 95);
      b.line('M41 99L13 96M42 105L20 111', '#28475f', 2);
      b.oval(59, 64, 7, 3, '#bff6df', 0, -0.29);
      b.oval(59, 101, 1.6, 1.6, '#438898');
      b.oval(65, 105, 1.5, 1.5, '#438898');
      b.oval(66, 98, 1.5, 1.5, '#438898');
    });
    b.eye(59, 81, 10.4, '#34e3dc');
    b.eye(119, 81, 10.4, '#34e3dc');
    b.p('M80 105Q89 109 98 105Q89 126 80 105Z', '#f08a79', 2.2);
    b.smile(89, 97, 1.45);
    marks(b, 'tide');
  });
  // Scallop shell nestled in the forepaws.
  b.p('M79 171C71 164 52 152 63 144Q60 133 73 134Q78 124 89 130Q101 124 105 134Q118 133 115 144C128 152 106 165 99 171Z',
    b.g(128, 174, '#fff5c8', '#ffa480', '#c55466'), 3);
  b.line('M74 136L84 163M89 131V162M104 136L94 163M65 146L79 162M113 146L99 162', '#ffebc2', 2.8);
  b.pair(89, () => {
    b.p('M40 138Q43 165 69 163C86 158 71 139 55 139', b.g(135, 166, '#7bdbd7', '#379eb6', '#235779'), 3.1);
    b.line('M64 149L72 148M66 155L74 154', '#226783', 2);
  });
  b.oval(164, 39 + b.lift * 3, 8, 8, '#79dded60', 2, 0, '#4dbbcf');
  b.oval(162, 37 + b.lift * 3, 3, 2, '#fff');
  b.oval(180, 22 + b.sway * 4, 4, 4, '#88e2ea');
}

function bloom(b: Brush) {
  const fluff = b.g(68, 147, '#fffef0', '#fff4d6', '#e6b785');
  const green = b.g(127, 178, '#bcdf65', '#6cab46', '#287455');
  b.oval(150, 156, 25, 23, fluff, 3.4);
  b.oval(98, 153, 52, 39, green, 3.5);
  b.oval(98, 164, 30, 26, fluff);
  b.pair(98, () => {
    b.paw(62, 182, 20, fluff);
    b.oval(72, 155, 13, 21, fluff, 3, -0.42);
  });
  b.p('M54 117Q44 134 51 151L74 143Q74 153 98 166Q115 154 119 144Q129 150 145 146L140 120Z', green, 3.1);
  b.line('M61 139L81 129M98 140V157M113 132L134 139', '#d0ec74', 2.6);
  b.turn(98, 127, -0.04 + b.lift * 0.019, () => {
    b.turn(62, 74, b.sway * 0.042, () => {
      b.p('M48 87C17 68 13 13 33 7C59 -1 84 55 75 78Z', fluff, 3.6);
      b.p('M53 74C33 60 26 19 37 18C49 17 68 56 65 70Z', b.g(18, 73, '#f59180', '#ffbda2', '#f9dca5'));
      b.line('M35 24Q34 43 49 60', '#ffe3b9', 2.9);
    });
    b.turn(134, 78, -b.sway * 0.055, () => {
      b.p('M117 71C135 6 189 -5 187 34C183 60 147 79 137 92Z', fluff, 3.6);
      b.p('M130 67Q149 22 172 23C186 32 156 61 135 75Z', b.g(23, 75, '#ea8577', '#ffb194', '#ffe0a6'));
      b.line('M150 55Q166 45 172 32', '#ffe6bd', 3);
    });
    b.p('M34 105C34 80 54 61 82 60L76 50L99 57L108 50L109 59C144 61 161 83 160 101C182 130 138 147 99 144C53 148 16 130 34 105Z', fluff, 3.7);
    b.p('M34 113Q57 128 80 123Q107 142 161 115Q160 143 100 142Q37 144 34 113', '#fff3dc');
    b.p('M98 64Q96 49 87 39Q70 46 58 21Q89 14 92 34L98 44Q98 15 132 15Q132 43 106 44L102 65Z',
      b.g(16, 64, '#d5eb77', '#77bb4c', '#368054'), 2.9, '#365f38');
    b.line('M69 25L87 36M121 22L104 39', '#f2f799', 2.5);
    b.pair(98, () => {
      b.blush(50, 118, 13);
      b.p('M65 81Q78 78 81 87Z', '#bb7951');
      b.p('M62 99Q53 98 51 93Q50 101 60 104Z', '#492c34');
    });
    b.eye(69, 104, 10.7, '#a9cb4c');
    b.eye(127, 104, 10.7, '#a9cb4c');
    b.smile(98, 116, 0.97);
    for (let i = 0; i < 5; i++) {
      b.turn(103, 65, i * Math.PI * 0.4, () => b.oval(103, 55, 7.6, 9.4, '#ff949b', 2.3, 0, '#a64254'));
    }
    b.oval(103, 65, 7.2, 7.2, '#ffd94b', 2, 0, '#a85e31');
    b.oval(101, 63, 2.6, 2, '#fffde3');
    marks(b, 'bloom');
  });
}

function volt(b: Brush) {
  b.c.translate(-8, 0);
  const gold = b.g(43, 127, '#fff284', '#ffbd2e', '#dc6a23');
  const coal = b.g(15, 100, '#53445e', '#343044', '#242130');
  const bib = b.g(101, 155, '#fffcdb', '#ffdf85', '#ee8d36');
  b.turn(151, 150, b.sway * 0.048, () => {
    b.p('M125 149L178 118L153 101L207 36L192 89L214 97L163 158L142 168Z', coal, 3.7);
    b.p('M162 101L202 49L184 93L207 99L168 139L189 106Z', gold);
    b.p('M174 98L193 69L182 98L197 101Z', '#fff6ac');
  });
  b.p('M44 162C42 131 85 110 122 121Q167 126 164 165Q165 191 124 187L59 184Z',
    b.g(118, 186, '#fff282', '#f49720', '#bc5325'), 3.7);
  b.p('M133 126L121 146L142 130L147 134L136 153L155 140Q148 129 133 126Z', coal);
  b.paw(141, 182, 17, coal);
  b.pair(82, () => {
    b.p('M43 136Q39 162 33 184L62 184L71 140Z', b.g(142, 185, '#fdad23', '#f38723', '#80402e'), 3.1);
    b.p('M39 159L51 168L64 158L61 181L35 182Z', coal);
    b.paw(46, 185, 16, b.g(174, 196, '#675268', '#3d3346', '#241f30'));
    b.line('M36 182L42 180', '#ad8381', 2.5);
  });
  b.p('M34 110L32 138L47 132L55 151L65 145L82 166L97 144L108 149L117 134L131 138L122 108Z', bib, 3.3);
  b.turn(82, 102, 0.035 + b.sway * 0.018, () => {
    b.pair(82, () => {
      b.p('M22 78Q11 59 12 28L3 15L23 26L22 9L37 32L64 51Z', gold, 3.6);
      b.p('M13 49L12 28L4 16L24 28L23 11L39 35L29 33L28 44L20 39Z', coal);
      b.p('M26 70L23 41L48 57Z', '#a95340', 2.6);
      b.p('M30 68L29 52L36 60L40 54L45 64Z', '#ffd584');
    });
    b.p('M21 77Q33 46 65 45L57 34L77 39L93 25L94 39L111 35L103 47Q133 49 142 77L159 72L150 92L161 94L137 114L141 121L112 122Q82 139 52 122L22 121L27 113L3 94L14 91L5 73Z', gold, 3.8);
    b.pair(82, () => {
      b.p('M8 77L36 83L22 89L42 94L17 103L7 95L18 92Z', coal);
      b.p('M36 72L57 70L71 83L49 80Z', coal);
      b.p('M28 118Q45 98 67 103L82 99L82 128L53 119Z', '#ffedb3');
      b.p('M49 56L57 65L37 64Z', '#a6562d');
      b.line('M41 108L14 113M45 115L24 126', '#50313b', 1.9);
    });
    b.p('M71 45L94 40L85 58L95 58L74 83L79 64L67 64Z', '#fff191', 2.6, '#b76527');
    b.eye(55, 90, 10.4, '#38d5bb', -0.22);
    b.eye(109, 90, 10.4, '#38d5bb', 0.22);
    b.smile(82, 106);
    b.p('M86 113L92 110L89 118Z', '#fff', 1.4);
    marks(b, 'volt');
  });
}

function frost(b: Brush) {
  const snow = b.g(33, 180, '#fbffff', '#eaf9ff', '#a0c4e6');
  const blue = b.g(72, 178, '#c4eff9', '#77b2dc', '#45649c');
  b.pair(100, () => {
    b.paw(71, 182, 18, b.g(171, 194, '#ffe794', '#eda14b', '#ab5441'));
  });
  b.oval(100, 126, 71, 60, snow, 3.7);
  b.pair(100, () => {
    b.turn(48, 109, b.sway * 0.047, () => {
      b.p('M47 86Q9 109 17 162L30 151L37 177L49 162L53 170Q70 152 62 111Z', blue, 3.3);
      b.p('M30 115L23 146L38 131L41 154L53 137L55 121Z', '#cdeffd');
      b.line('M36 144L32 152M48 154L44 162', '#5477ab', 2.7);
    });
    b.p('M37 100Q49 130 71 137L69 128Q82 138 100 141V105Z', '#91b5d7');
    b.p('M62 144Q74 154 84 147Q76 165 62 144M78 162Q87 169 94 163Q88 178 78 162', '#79acce');
  });
  b.p('M90 145L100 149L110 145Q100 163 90 145Z', '#5e92c7');
  b.turn(100, 105, -0.065 + b.sway * 0.06, () => {
    b.p('M25 73Q22 38 34 12L52 30L63 20L70 31Q84 24 100 27Q114 24 130 31L137 20L148 30L166 12Q178 38 175 73Q194 112 151 125L154 131L125 128L100 139L75 128L46 131L49 125Q6 113 25 73Z',
      b.g(13, 138, '#f1fdff', '#96d6f0', '#5275ad'), 3.8);
    b.pair(100, () => {
      b.p('M33 27L54 46L34 54Z', '#79a8d3');
      b.p('M100 82C86 37 28 44 27 84Q22 118 68 121L66 126L100 132Z', snow);
      b.oval(66, 84, 29, 30, b.g(54, 114, '#7399c2', '#b8dcf3', '#fbffff'));
      if (b.blink >= 0.22) {
        b.oval(66, 83, 23, 24 * b.blink, '#553b3d', 2);
        b.oval(66, 84, 21, 21 * b.blink, b.g(65, 105, '#d87525', '#ffc148', '#fff09a'));
      }
      b.blush(46, 109, 8);
    });
    b.eye(66, 82, 14.7, '#df963c');
    b.eye(134, 82, 14.7, '#df963c');
    b.p('M89 97Q100 86 111 97L100 112Z', '#f9a442', 2.8);
    b.p('M93 97L100 94V106Z', '#ffed99');
    b.pair(100, () => {
      b.p('M98 83Q83 58 54 56L62 51Q42 49 29 32C70 47 86 37 100 69Z', '#fff', 2.2, '#5885b3');
    });
    b.p('M100 5L106 22L118 30L105 39L100 57L94 39L82 30L94 22Z', '#67cbe7', 2.8);
    b.p('M100 9V51L95 36L86 30L96 24Z', '#e0ffff');
    b.glint(102, 29, 9 + b.lift * 2);
    marks(b, 'frost');
  });
}

function stone(b: Brush) {
  b.c.translate(-6, 0);
  const jade = b.g(92, 169, '#d3d86b', '#93b560', '#468169');
  const rock = b.g(28, 160, '#bbaa83', '#827260', '#574850');
  const foot = b.g(147, 195, '#a8b665', '#6d975e', '#38605b');
  b.p('M159 153L215 126Q211 163 173 174Z', jade, 3.6);
  b.pair(121, () => {
    b.p('M61 140L55 177Q65 198 96 184L98 144Z', foot, 3.3);
  });
  b.p('M53 127Q59 181 133 177Q189 174 197 132Z', b.g(131, 176, '#f3d897', '#cf995b', '#8d5b43'), 3.6);
  b.line('M99 155L111 174M145 158L141 174', '#835541', 2.8);
  b.p('M40 122L55 71L90 38L141 33L180 56L202 100L204 130Q124 161 40 122Z', rock, 4);
  // Split planes and warm quartz seams give the shell a cut-stone surface.
  b.p('M98 83L125 55L163 69L170 104L142 130L105 117Z', '#b49b74', 3.8, '#493e39');
  b.p('M98 83L125 55L163 69L145 80L117 88Z', '#ebce95');
  b.p('M105 117L117 88L145 80L142 130Z', '#918068');
  b.p('M145 80L163 69L170 104L142 130Z', '#695c56');
  b.p('M165 69L181 60L200 101L172 105Z', '#907961', 3.4);
  b.line('M61 70L100 82M123 56L131 34M142 131V139M171 104L191 135', '#473839', 3.6);
  b.line('M110 111L102 84L125 61L155 71M174 100L193 98', '#ffd989', 2.5);
  b.p('M48 86L61 54L81 46L88 24L113 16L138 33L153 28L184 53L191 76L169 65L156 69L131 50L106 54L89 72L71 70Z', '#5b854d', 3.3);
  b.p('M65 59L86 50L92 27L112 20L135 36L152 31L174 51L158 45L148 53L126 43L104 47L92 58Z', '#afc952');
  b.oval(97, 40, 4, 3, '#f6ed91');
  b.oval(87, 49, 2.7, 2.4, '#f6ed91');
  b.oval(145, 41, 3.6, 2.1, '#f6ed91');
  b.p('M121 94L136 84L133 90L119 100ZM121 107L127 101L127 105Z', '#ab997a');
  b.turn(114, 29, b.sway * 0.08, () => {
    b.p('M115 33Q90 28 87 8Q108 4 115 23Q122 3 143 6Q138 29 115 33Z', '#84b542', 2.7);
    b.line('M95 13L115 29L132 12', '#dcf481', 2.4);
  });
  b.p('M42 119Q137 150 200 119L211 136Q140 178 39 138Z', b.g(118, 155, '#c9b080', '#9e815d', '#695448'), 3.6);
  b.line('M98 137Q156 146 199 127', '#f7d793', 3.5);
  for (const x of [96, 172]) {
    b.oval(x, 173, 22, 22, foot, 3.1);
    b.oval(x - 4, 162, 6, 3, '#bcce73');
    for (const dx of [-11, 0, 11]) {
      b.oval(x + dx, dx ? 189 : 192, 5, 4.3, '#ffdf99', 1.9);
    }
  }
  b.turn(84, 129, 0.02 + b.sway * 0.04, () => {
    b.p('M107 147Q92 173 49 168C-17 164 -14 88 51 84Q104 80 109 133L122 137Z', jade, 3.7);
    b.p('M5 138Q25 145 47 139Q86 137 97 149Q85 165 51 166Q17 166 5 138Z', '#ffe4a1');
    b.p('M19 103Q32 86 62 90L53 99L40 97L35 104Z', '#e5e987');
    b.p('M73 97L84 99L90 108L77 110L70 103Z', '#648046');
    b.eye(23, 122, 8.5, '#b3d966');
    b.eye(75, 122, 10.1, '#b3d966');
    b.blush(88, 137, 8);
    b.line('M31 144Q45 155 60 142', b.ink, 2.8);
    b.oval(39, 133, 1.7, 2.2, b.ink);
    b.oval(49, 133, 1.7, 2.2, b.ink);
    marks(b, 'stone');
  });
}

function zephyr(b: Brush) {
  const mist = b.g(65, 148, '#fafad5', '#94dfca', '#418e91');
  const peach = b.g(15, 100, '#ffedb3', '#ffb477', '#c76a4e');
  const pearl = b.g(90, 164, '#fffdee', '#fff0ce', '#dca576');
  b.p('M147 136Q168 99 211 116Q193 116 190 135L203 135Q184 157 153 151Z', mist, 3.3);
  b.p('M40 123Q43 102 85 105L98 122Q173 99 177 154L162 187L144 187L140 164L91 164L83 186H64Q63 161 40 123Z', mist, 3.5);
  b.p('M99 155Q109 178 102 192H87L77 156M145 144Q118 151 126 190H142L155 161', mist, 3);
  b.p('M63 177L84 177L83 189L62 189ZM86 182H104V195H85ZM124 180H144V193H124ZM145 176H169L164 189H143Z', '#5d4548', 2.7);
  b.oval(152, 136, 5, 3, '#fff4ce', 0, -0.38);
  b.oval(160, 144, 3.5, 2.5, '#fff4ce', 0, -0.38);
  b.oval(134, 141, 3.5, 2.6, '#fff4ce', 0, -0.38);
  b.line('M93 173L89 154M134 172Q135 162 140 158', '#87cabe', 3);
  b.p('M38 107Q33 127 53 153L54 144L72 169L83 147L89 150L92 117Z', pearl, 2.6);
  b.turn(115, 129, b.sway * 0.067, () => {
    b.p('M101 128C136 119 142 68 207 48Q204 77 169 90L195 83Q179 109 154 113L173 115Q146 146 101 128Z', mist, 3.5);
    b.p('M118 124Q165 98 199 58Q187 86 149 102L174 95L147 111L157 113Z', '#fffcdf');
    b.p('M114 126Q149 118 158 83Q140 110 119 110Z', '#60aca6');
    b.line('M135 133Q149 131 156 125', '#ecffe3', 2.5);
  });
  b.turn(72, 109, -0.054 + b.lift * 0.026, () => {
    b.pair(74, () => {
      b.p('M40 79Q5 79 -7 39Q19 36 45 57Z', mist, 3.2);
      b.p('M34 68Q14 67 2 46Q28 48 39 62Z', peach);
      b.p('M49 60Q11 36 29 6Q28 31 49 38Q36 19 51 9Q44 28 65 48Z', peach, 3);
      b.line('M27 24Q30 37 46 44', '#fff4c7', 2.4);
    });
    b.p('M24 81Q24 47 64 44C95 36 126 52 124 83Q123 104 98 110L87 120Q66 133 49 112Q22 106 24 81Z', mist, 3.6);
    b.p('M62 89Q74 80 86 89L103 104Q94 109 84 118Q66 130 49 109L41 105Z', pearl);
    b.p('M42 60Q60 25 108 35L98 43Q110 41 130 53Q108 68 89 60Q87 73 67 77L72 60Q58 67 42 60Z', '#fff1cd', 2.8);
    b.p('M55 56Q75 38 97 40L88 46L115 53Q93 57 80 51L75 65L73 53Z', '#ffbb78');
    b.pair(74, () => {
      b.blush(38, 96, 8);
      b.line('M43 81L35 77M46 77L41 72', b.ink, 2.6);
      b.oval(60, 73, 2.2, 3.2, '#fffbd7', 0, -0.52);
    });
    b.eye(49, 86, 9.2, '#60e7ce');
    b.eye(99, 86, 9.2, '#60e7ce');
    b.smile(74, 104, 1.07);
    marks(b, 'zephyr');
  });
}

function umbra(b: Brush) {
  const plum = b.g(47, 133, '#a58ad3', '#655090', '#312947');
  const rose = b.g(20, 110, '#ffb59c', '#c76194', '#743f83');
  b.pair(100, () => {
    b.turn(66, 122, b.lift * 0.11, () => {
      b.p('M72 117Q14 103 -1 56C-19 83 -20 133 10 167Q12 129 40 153Q41 131 66 157Z',
        b.g(61, 161, '#473465', '#965792', '#e18ba4'), 4);
      b.p('M0 59Q7 93 68 113L64 129Q20 115 0 85Q-7 106 -3 129Q-21 91 0 59Z', plum, 2.5);
      b.line('M10 161Q1 122 3 87M40 151Q34 119 7 93', '#422e59', 3.6);
      b.line('M12 142Q9 119 10 106M33 137Q30 124 20 112', '#f69eb1', 2.2);
    });
    b.oval(79, 171, 12, 16, '#594573', 3.2, 0.38);
    b.line('M70 181L75 176M76 184L81 178', '#cc95b6', 2.3);
  });
  b.oval(100, 136, 42, 43, b.g(109, 178, '#9672b8', '#524078', '#302640'), 3.7);
  b.p('M68 122L58 134L74 135L70 144L86 141L100 158L114 141L130 144L126 135L142 134L132 122Z', '#d2b7e3', 2.9);
  b.pair(100, () => {
    b.oval(73, 143, 10, 16, plum, 2.9, -0.51);
  });
  b.turn(100, 104, -0.067 + b.sway * 0.03, () => {
    b.pair(100, () => {
      b.p('M46 89C23 75 15 23 31 12Q63 16 83 64Z', plum, 3.7);
      b.p('M50 76Q30 57 34 24Q57 30 70 63Z', rose, 2.8);
      b.p('M38 30Q37 46 46 55L45 43L59 51Q51 36 38 30Z', '#ffbcad');
    });
    b.p('M35 90Q38 60 78 53L70 43L91 47L102 37L108 49L129 45L121 54Q159 58 165 91L174 99L163 103L169 111Q144 133 100 133Q56 133 31 111L37 103L26 99Z', plum, 3.8);
    b.pair(100, () => {
      b.p('M42 85Q68 58 90 87L100 101V129Q60 129 40 111L49 108Z', '#bfa5dc');
      b.p('M42 87Q62 64 84 84Q66 76 42 87Z', '#403457');
      b.blush(52, 110);
    });
    b.eye(69, 95, 12.2, '#f68eae', -0.14);
    b.eye(131, 95, 12.2, '#f68eae', 0.14);
    b.p('M84 108Q100 114 116 108C112 131 88 131 84 108Z', '#4c2546', 2);
    b.p('M92 120Q100 113 108 120Q100 129 92 120Z', '#fb899e');
    b.p('M85 109L94 111L91 119ZM115 109L106 111L109 119Z', '#fffbe5', 1.6);
    b.p('M104 55C88 66 103 78 113 68C107 88 78 73 92 59Q97 55 104 55Z', '#ffdc86');
    b.glint(113, 58, 5 + b.lift);
    marks(b, 'umbra');
  });
}

function lux(b: Brush) {
  const velvet = b.g(38, 167, '#63659a', '#354669', '#243854');
  const silk = b.g(45, 174, '#fffcd6', '#ffdf87', '#df9252');
  const pollen = b.g(102, 185, '#ffe98e', '#ffac4e', '#db6941');
  b.pair(100, () => {
    b.turn(90, 109, b.lift * 0.061, () => {
      b.p('M87 109C44 94 -10 130 21 157Q16 176 43 168L38 188Q53 185 65 166Q89 171 87 109Z', velvet, 3.7);
      b.p('M79 115Q28 108 21 142Q34 140 30 157Q50 150 53 165Q69 161 79 115Z', pollen);
      b.oval(48, 137, 16, 12, velvet, 2.2, -0.48, '#fff4b5');
      b.glint(48, 137, 10);
      b.line('M61 161L71 145M42 179L48 168', '#ffde79', 2.5);
      b.p('M84 102Q63 47 4 36C-17 34 -17 56 -6 77Q-13 100 8 105Q11 126 38 122Q56 134 84 116Z',
        velvet, 3.8);
      b.p('M75 102Q53 57 3 45L10 62L1 73L17 83L12 96L31 102L29 112L69 114Z', silk);
      b.p('M72 104L5 48L10 62L2 73L36 84L13 94L30 99L46 95L31 111L72 111Z', '#f39a52');
      b.p('M63 98L29 68L19 82L37 84L24 92L45 94L39 105Z', velvet, 1.7, '#ffe99a');
      b.glint(36, 83, 9);
      b.oval(8, 89, 2.8, 3.5, '#fffbd0');
      b.oval(22, 109, 3.6, 2.8, '#ffcf64');
      b.oval(0, 57, 3.4, 5, '#fff4ad', 0, -0.45);
    });
    b.line('M89 68C89 30 61 15 57 26Q54 35 65 33', b.ink, 3.6);
    b.p('M89 54Q60 34 73 10Q93 13 90 30L84 24Z', silk, 2.9);
    b.line('M77 14L87 42', '#fffbe0', 2.8);
    b.oval(67, 32, 4, 4, '#ffcd66', 1.9);
    b.oval(76, 145, 6, 14, velvet, 2.8, 0.51);
  });
  b.oval(100, 145, 23, 38, pollen, 3.5);
  b.p('M78 144Q100 157 122 144L121 155Q100 169 79 155ZM84 168Q100 177 116 168L111 177Q100 185 89 177Z', '#804251');
  b.p('M67 106Q42 122 64 127L59 138L79 137L80 144L100 140L120 144L121 137L141 138L136 127Q158 122 133 106Z', silk, 3.4);
  b.pair(100, () => b.oval(84, 134, 7, 13, velvet, 2.7, -0.5));
  b.turn(100, 107, b.sway * 0.04, () => {
    b.p('M48 92Q47 64 73 58L68 48L89 52L100 42L111 52L132 48L127 58Q153 64 152 92C152 139 48 139 48 92Z', silk, 3.7);
    b.oval(100, 94, 48, 31, velvet);
    b.pair(100, () => {
      b.p('M56 84Q68 62 91 74L100 89V119Q60 120 56 84Z', '#536181');
      b.blush(67, 107, 7);
      if (b.blink >= 0.22) b.oval(78, 93, 13.2, 16 * b.blink, '#ffe99d');
    });
    b.eye(78, 93, 11.3, '#ffc145');
    b.eye(122, 93, 11.3, '#ffc145');
    b.line('M94 108Q100 115 106 108', '#fff2ca', 2.5);
    b.glint(100, 69, 13 + b.lift * 1.4);
    marks(b, 'lux');
  });
  b.glint(15, 24 + b.sway * 4, 8, '#ffcd53');
  b.glint(197, 152 - b.sway * 5, 6.5, '#ffce50');
}

function ferro(b: Brush) {
  b.c.translate(-5, 0);
  const steel = b.g(46, 156, '#dce6ea', '#7a93a3', '#3c435c');
  const bronze = b.g(29, 161, '#fff1ab', '#ea9950', '#9f4e3c');
  const fur = b.g(80, 169, '#ffd899', '#cf7747', '#854136');
  b.p('M161 149Q211 136 182 83C226 101 222 172 163 177Z', steel, 3.8);
  b.line('M197 96L189 104M208 112L191 119M211 132L190 132M206 151L182 141M192 165L173 146', b.ink, 3);
  b.p('M190 92L196 96L189 102Z', '#ffce77');
  b.p('M50 115C33 78 92 12 155 60C186 76 189 142 165 170Q141 185 89 171Z', fur, 3.5);
  b.pair(113, () => {
    b.p('M63 144L57 176Q38 195 82 194Q100 193 91 151Z', fur, 3.3);
    b.p('M57 176L60 159L94 161L93 177Q76 185 57 176Z', steel, 2.7);
    b.p('M49 193Q53 182 60 185L60 194ZM62 195Q66 182 73 185L75 195ZM76 194Q80 182 86 184L89 193Z', '#ffe5bd', 2.1);
  });
  // Overlapping metal bands, back to front, following the arch of the spine.
  b.p('M54 91C54 18 166 9 189 98L187 130L177 143L90 145Z', steel, 4);
  b.p('M104 35C146 26 191 78 175 139L147 150L99 87Z', steel, 3.4);
  b.p('M81 44C127 19 174 89 148 151L122 147L66 93Z', steel, 3.4);
  b.p('M57 67C92 8 160 81 121 152L87 136Z', steel, 3.4);
  b.p('M91 44Q128 43 132 99Q115 55 91 44M119 40Q158 53 160 109Q148 61 119 40M150 46Q180 61 184 103Q171 64 150 46', '#eefcfb');
  b.p('M110 118L126 135L151 132L177 122L189 112L188 130L177 143L150 153L121 154Z', bronze, 3.1);
  for (const [x, y] of [[140, 142], [165, 135], [182, 125]] as const) {
    b.oval(x, y, 3.4, 3.9, '#ffe4a7', 1.8);
  }
  b.turn(82, 119, -0.045 + b.lift * 0.035, () => {
    b.p('M32 86Q-5 42 20 13C41 0 59 46 59 70Z', fur, 3.6);
    b.p('M34 71Q14 40 24 24Q40 25 45 75Z', '#874240');
    b.p('M87 65Q92 -1 125 7Q148 17 114 86Z', fur, 3.7);
    b.p('M97 65Q103 15 122 17Q134 24 110 72Z', '#7f3e40');
    b.p('M102 61Q109 39 122 32L109 65Z', '#ee9073');
    b.p('M19 110Q22 64 76 67Q126 69 120 119L131 124L118 132L122 143Q110 155 72 158Q44 173 9 148C-5 140 12 126 19 110Z', fur, 3.6);
    b.p('M11 135Q29 124 51 128Q79 150 110 145Q82 161 65 157Q32 163 9 145Z', '#ffdfaa');
    b.p('M14 105Q11 48 68 47Q125 47 125 109L103 121L91 108Q60 88 45 115L30 109Z', steel, 3.8);
    b.p('M20 93Q20 60 60 53Q37 63 37 91ZM77 53Q110 58 118 90L107 87Q101 65 77 53Z', '#e6f7ff');
    b.p('M39 105L45 73L66 58L81 87L64 97L47 117Z', bronze, 2.9);
    b.p('M46 100L51 76L63 66L57 92Z', '#fff7c8');
    b.eye(25, 116, 6.7, '#ffca5a');
    b.eye(79, 119, 10.4, '#ffb749');
    b.blush(96, 134);
    b.oval(12, 139, 12.5, 9.5, '#382b39', 2.6, -0.18);
    b.oval(9, 135, 5, 2.4, '#ffecd1aa', 0, -0.17);
    b.line('M30 151Q45 156 57 145', b.ink, 2.5);
    marks(b, 'ferro');
  });
}

/** Bounded cosmetic marks. Look 0 keeps the original illustration.
 *  Spots and crests stay large enough to read at journal size (~40 px). */
function marks(b: Brush, kind: string) {
  const v = b.look;
  if (!v) return;
  const spot = v === 1 || v === 3;
  const crest = v === 2 || v === 3;
  switch (kind) {
    case 'ember':
      if (spot) b.pair(81, () => b.oval(44, 66, 11, 7, '#ffe7a4', 2.2, -0.38, '#8a3328'));
      if (crest) b.p('M68 42Q81 4 94 42Q81 30 68 42Z', '#ffd36a', 2.6, '#8a3328');
      break;
    case 'tide':
      if (spot) b.pair(89, () => {
        b.oval(48, 68, 8.5, 6.5, '#e9fff8', 2, -0.2, '#1d6a82');
        b.oval(64, 58, 6, 4.6, '#e9fff8', 1.8, 0.3, '#1d6a82');
      });
      if (crest) b.p('M74 38Q89 2 104 38Q89 24 74 38Z', '#c3ffe9', 2.5, '#1d6a82');
      break;
    case 'bloom':
      if (spot) b.pair(98, () => {
        b.oval(54, 90, 7.2, 5.4, '#e8a05a', 1.8, 0, '#8a4a28');
        b.oval(66, 82, 5.4, 4.1, '#e8a05a', 1.6, 0, '#8a4a28');
      });
      if (crest) {
        b.p('M86 30Q98 -2 112 28Q98 18 86 30Z', '#9fd45a', 2.4, '#365f38');
        b.line('M98 24V6', '#e7f7a0', 2.4);
      }
      break;
    case 'volt':
      if (spot) b.pair(82, () => b.p('M28 74L48 68L38 84L54 80L34 100L40 86Z', '#fff4a8', 2, '#8a3d18'));
      if (crest) b.p('M70 40L82 4L88 36L100 8L94 44Z', '#fff191', 2.5, '#8a3d18');
      break;
    case 'frost':
      if (spot) b.pair(100, () => b.oval(50, 68, 10, 7, '#ffffff', 2, -0.2, '#3d6a9a'));
      if (crest) {
        b.p('M100 -2L114 24L100 18L86 24Z', '#9aebff', 2.5, '#3d6a9a');
        b.line('M100 2V16', '#e0ffff', 2.4);
      }
      break;
    case 'stone':
      if (spot) {
        b.oval(116, 46, 8.5, 6, '#f6ed91', 1.8, 0.2, '#365f38');
        b.oval(136, 56, 6.8, 4.8, '#d7ea78', 1.7, -0.3, '#365f38');
      }
      if (crest) b.p('M104 24Q114 -4 126 22Q114 14 104 24Z', '#c6ea62', 2.4, '#365f38');
      break;
    case 'zephyr':
      if (spot) b.pair(74, () => b.oval(44, 70, 8.2, 5.8, '#fff6d2', 1.9, -0.3, '#a34e38'));
      if (crest) b.p('M58 50Q74 8 92 48Q74 32 58 50Z', '#ffe0a8', 2.5, '#a34e38');
      break;
    case 'umbra':
      if (spot) b.pair(100, () => b.oval(56, 76, 9, 6.5, '#f3d7ff', 2, -0.25, '#743f83'));
      if (crest) b.p('M86 50Q100 6 114 50Q100 32 86 50Z', '#e4c8f8', 2.5, '#743f83');
      break;
    case 'lux':
      if (spot) b.pair(100, () => {
        b.oval(68, 76, 7.2, 5.4, '#ffe9a0', 1.8, 0.2, '#986020');
        b.oval(80, 68, 5.4, 4, '#fff6c8', 1.6, 0, '#986020');
      });
      if (crest) b.p('M88 54Q100 14 112 54Q100 38 88 54Z', '#ffe08a', 2.5, '#986020');
      break;
    case 'ferro':
      if (spot) {
        b.oval(110, 46, 7.2, 7.2, '#ffe4a7', 2.1, 0, '#9f4e3c');
        b.oval(94, 58, 5.6, 5.6, '#ffe4a7', 1.9, 0, '#9f4e3c');
      }
      if (crest) b.p('M96 30L114 -2L124 32Z', '#ea9950', 2.5, '#9f4e3c');
      break;
  }
}

const AFFINITY_PAINTER: Record<string, string> = {
  th: "ember", ember: "ember",
  aq: "tide", tide: "tide",
  fl: "bloom", bloom: "bloom",
  ga: "volt", volt: "volt",
  cy: "frost", frost: "frost",
  mi: "stone", stone: "stone", ferro: "ferro",
  ae: "zephyr", zephyr: "zephyr",
  vo: "umbra", umbra: "umbra",
  lu: "lux", lux: "lux",
  so: "zephyr", cr: "bloom", pl: "ember",
};

function painterKey(element: string): string {
  return AFFINITY_PAINTER[element.toLowerCase()] ?? "ember";
}

const species: Record<string, [ink: string, paint: (brush: Brush) => void]> = {
  ember: ['#632830', ember],
  tide: ['#193f56', tide],
  bloom: ['#674336', bloom],
  volt: ['#402839', volt],
  frost: ['#31486b', frost],
  stone: ['#40382f', stone],
  zephyr: ['#34484b', zephyr],
  umbra: ['#292138', umbra],
  lux: ['#382d42', lux],
  ferro: ['#332e3a', ferro],
};

type BoundLook = { x: number; y: number; look: number };
let boundLooks: BoundLook[] = [];

function clampLook(variant: number | undefined) {
  if (variant === undefined || !Number.isFinite(variant)) return 0;
  return Math.max(0, Math.min(3, variant | 0));
}

/** Map draws omit variant; scenery binds the current wilds in draw space. */
export function bindCreatureLooks(wilds: readonly BoundLook[]) {
  boundLooks = wilds.map(w => ({ x: w.x, y: w.y, look: clampLook(w.look) }));
}

function resolveLook(x: number, y: number, variant: number | undefined) {
  if (variant !== undefined) return clampLook(variant);
  let best = 0, dist = 2;
  for (const item of boundLooks) {
    const d = Math.hypot(item.x - x, item.y - y);
    if (d < dist) {
      dist = d;
      best = item.look;
    }
  }
  return best;
}

/** Draw a centred creature at CSS pixel size; time is in seconds. */
export function drawCreature(
  ctx: CanvasRenderingContext2D,
  element: string,
  x: number,
  y: number,
  size: number,
  time: number,
  variant?: number,
  speciesId?: string,
  generation?: number,
): void {
  if (!(size > 0)) return;
  const cast = speciesId?.startsWith("cast:") ? speciesId.slice(5) : "";
  const key = Object.hasOwn(species, cast) ? cast : painterKey(element);
  const [ink, paint] = Object.hasOwn(species, key) ? species[key]! : species.ember!;
  const flying = paint === lux || paint === umbra;
  const b = new Brush(ctx, ink, time, resolveLook(x, y, variant));
  ctx.save();
  try {
    ctx.translate(x, y);
    ctx.scale(size / 200, size / 200);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.save();
    ctx.translate(0, 90);
    ctx.scale(flying ? 58 - b.sway * 5 : 86, 10);
    const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    shadow.addColorStop(0, flying ? '#261c394f' : '#261c3970');
    shadow.addColorStop(1, '#261c3900');
    ctx.fillStyle = shadow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    // Keep paws planted as the body rises. Flying species bob instead.
    ctx.translate(0, 94 - (flying ? b.sway * 4 : 0));
    ctx.scale(1, 1 + b.lift * 0.007);
    ctx.translate(-100, -194);
    if (!drawSpeciesSprite(ctx, speciesId, 100, 118, 168, element) && !speciesSpritePending(speciesId, element)) paint(b);
  } finally {
    ctx.restore();
  }
}

/** Map caption so a wild is named in text, not illustration only. */
export function drawWildCaption(
  ctx: CanvasRenderingContext2D,
  name: string,
  family: string,
  x: number,
  y: number,
): void {
  const label = family ? `${name} · ${family}` : name;
  ctx.save();
  ctx.font = "bold 13px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.fillStyle = "#fffde9";
  ctx.strokeStyle = "#162c36";
  ctx.strokeText(label, x, y - 40, 176);
  ctx.fillText(label, x, y - 40, 176);
  ctx.restore();
}
