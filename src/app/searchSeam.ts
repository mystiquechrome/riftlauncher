import { getFixedAnchorRect, getFixedPoint } from "@/shared/zoom";

const FIELD = 28;
const RADIUS = 9;
const PAD_X = 30;
const HEIGHT = 76;
const CY = HEIGHT / 2;
const SPREAD = 0.95;
const OPEN_MS = 420;
const CLOSE_MS = 300;
/** Share of the width left free on each side at rest. Matches .titlebar-trigger. */
const REST_INSET = 0.164;

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const settle = (from: number, to: number, k: number) => Math.abs(to - from) < 0.004 ? to : lerp(from, to, k);
const inOut = (u: number) => (u < 0.5 ? 4 * u ** 3 : 1 - (2 - 2 * u) ** 3 / 2);
const outBack = (u: number) => 1 + 2.15 * (u - 1) ** 3 + 1.15 * (u - 1) ** 2;
const bell = (x: number, size: number) => Math.exp(-((x / size) ** 2));

interface Point {
  x: number;
  top: number;
  bottom: number;
  open: number;
  env: number;
  done: number;
  depth: number;
  peek: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
}

export interface SeamMode {
  /** 0..1 while something is being prepared, otherwise null. */
  loading: number | null;
  playing: boolean;
  hidden: boolean;
}

export type SearchSeam = ReturnType<typeof createSearchSeam>;

/** Two twisted strands of light that tear apart into the frame of the search field. */
export function createSearchSeam({ root, canvas, icon, hint, text, input }: {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  icon: HTMLElement;
  hint: HTMLElement;
  /** Wraps the input: WebKit misplaces the placeholder when the input itself moves. */
  text: HTMLElement;
  input: HTMLInputElement;
}) {
  const ctx = canvas.getContext("2d")!;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let mode: SeamMode = { loading: null, playing: false, hidden: false };
  let rgb = "207,227,145";
  let fill = "#282828";
  let glow = 1;
  let width = root.clientWidth;
  let open = false;
  let blurred = false;
  let p = 0;
  let origin = width / 2;
  let aim: number | null = null;
  let mouse = width / 2;
  let hovering = false;
  let hover = 0;
  let phase = 0;
  let runner = 0;
  let amp = 1;
  let bright = 1;
  let speed = 0;
  let load = 0;
  let head = 0;
  let hintWidth = hint.offsetWidth;
  let ripples: { x: number; age: number; amp: number }[] = [];
  let sparks: Spark[] = [];
  let frame = 0;
  let last = 0;

  const ink = (alpha: number) => `rgba(${rgb},${clamp(alpha)})`;

  function edges() {
    const e = inOut(p);
    const inset = width * REST_INSET;
    return {
      left: lerp(inset + 26, 0.5, e),
      right: lerp(width - inset - hintWidth - 8, width - 0.5, e),
      iconX: lerp(inset, 10, e),
      hintRight: lerp(inset, 7, e),
    };
  }

  function shape(ghost = 0): Point[] {
    const { left, right } = edges();
    const far = Math.max(origin - left, right - origin);
    const loaded = lerp(left, right, head);
    const xs: number[] = [];
    const corner = (i: number) => RADIUS * (1 - Math.cos((i / 7) * Math.PI / 2));
    for (let i = 0; i < 7; i++) xs.push(left + corner(i));
    for (let i = 0; i <= 110; i++) xs.push(lerp(left + RADIUS, right - RADIUS, i / 110));
    for (let i = 6; i >= 0; i--) xs.push(right - corner(i));
    return xs.map((x) => {
      const env = Math.sin(Math.PI * clamp((x - left) / (right - left))) ** 0.65;
      const edge = Math.min(x - left, right - x);
      const half = edge >= RADIUS ? FIELD / 2
        : FIELD / 2 - RADIUS + Math.sqrt(Math.max(0, RADIUS ** 2 - (RADIUS - edge) ** 2));
      const torn = outBack(clamp(p * (1 + SPREAD) - SPREAD * Math.abs(x - origin) / far));
      const done = 1 / (1 + Math.exp((x - loaded) / 5));
      const power = env * amp * lerp(1, lerp(0.12, 1.1, done), load);
      const angle = x * 0.056 - phase * 1.55 + ghost;
      const peek = hover * bell(x - mouse, 30) * env;
      const drift = (1 - peek) * power *
        (2.3 * Math.sin(x * 0.019 - phase * 0.8 + ghost) + 1.2 * Math.sin(x * 0.043 + phase * 0.6));
      const twist = lerp(power * (5.6 + 1.6 * Math.sin(x * 0.023 + phase * 0.7)) * Math.sin(angle), 9, peek);
      let wave = 0;
      for (const r of ripples) {
        wave += r.amp * Math.exp(-r.age * 5) * bell(Math.abs(x - r.x) - r.age * 420, 20);
      }
      return {
        x, env, done, peek,
        open: clamp(torn),
        top: lerp(CY + drift - twist, CY - half, torn) - wave,
        bottom: lerp(CY + drift + twist, CY + half, torn) + wave,
        depth: Math.cos(angle) * (1 - peek),
      };
    });
  }

  function strand(points: Point[], key: "top" | "bottom", strength: number) {
    const start = points[0].x;
    const span = points[points.length - 1].x - start;
    const side = key === "top" ? 1 : -1;
    const flash = Math.sin(Math.PI * p) * 0.45;
    const stroke = (lineWidth: number, k: number) => {
      const gradient = ctx.createLinearGradient(start, 0, start + span, 0);
      for (let i = 0; i < points.length; i += 3) {
        const q = points[i];
        const rest = q.env * bright * lerp(1, lerp(0.35, 1.15, q.done), load) *
          (0.52 + 0.34 * q.depth * side + 0.3 * q.peek + 0.45 * bell(q.x - runner, 30));
        gradient.addColorStop(clamp((q.x - start) / span), ink(lerp(rest, 0.55 + flash, q.open) * strength * k));
      }
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = gradient;
      ctx.stroke();
    };
    ctx.beginPath();
    ctx.moveTo(start, CY);
    for (const q of points) ctx.lineTo(q.x, q[key]);
    ctx.lineTo(start + span, CY);
    if (strength === 1) {
      const halo = glow * lerp(1, 0.45, p);
      stroke(11, 0.055 * halo);
      stroke(5, 0.13 * halo);
    }
    stroke(lerp(1.5, 1, p), 1);
  }

  function halo(x: number, size: number, alpha: number) {
    const gradient = ctx.createRadialGradient(x, CY, 0, x, CY, size);
    gradient.addColorStop(0, ink(alpha * glow));
    gradient.addColorStop(1, ink(0));
    return gradient;
  }

  function draw(points: Point[]) {
    const zoom = Number(document.documentElement.style.getPropertyValue("--app-zoom")) || 1;
    const scale = Math.min(3, Math.max(2, window.devicePixelRatio * zoom));
    const pixels = Math.round((width + PAD_X * 2) * scale);
    if (canvas.width !== pixels || canvas.height !== Math.round(HEIGHT * scale)) {
      canvas.width = pixels;
      canvas.height = Math.round(HEIGHT * scale);
    }
    ctx.setTransform(scale, 0, 0, scale, PAD_X * scale, 0);
    ctx.clearRect(-PAD_X, 0, width + PAD_X * 2, HEIGHT);
    ctx.lineJoin = "round";

    if (p < 1) {
      const ghost = shape(2.2);
      strand(ghost, "top", 0.3 * (1 - p) ** 2);
      strand(ghost, "bottom", 0.3 * (1 - p) ** 2);
    }
    ctx.beginPath();
    for (const q of points) ctx.lineTo(q.x, q.top);
    for (let i = points.length - 1; i >= 0; i--) ctx.lineTo(points[i].x, points[i].bottom);
    ctx.closePath();
    ctx.globalAlpha = inOut(p);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink(0.07 * (1 - p) * bright * glow);
    ctx.fill();
    const light = Math.sin(Math.PI * p) * 0.5 + hover * 0.16 * (1 - p);
    if (light > 0.01) {
      ctx.fillStyle = p > 0 ? halo(origin, lerp(30, 260, p), light) : halo(mouse, 36, light);
      ctx.fill();
    }
    strand(points, "bottom", 1);
    strand(points, "top", 1);

    if (load > 0 && p < 0.5) {
      const { left, right } = edges();
      const x = lerp(left, right, head);
      ctx.fillStyle = halo(x, 13, 0.6 * load * (1 - p * 2));
      ctx.fillRect(x - 14, CY - 14, 28, 28);
    }
    for (const s of sparks) {
      ctx.fillStyle = ink(Math.sin(Math.PI * clamp(s.age / s.life)) * 0.85);
      ctx.fillRect(s.x, s.y, s.size, s.size);
    }
  }

  function place() {
    const { left, right, iconX, hintRight } = edges();
    // The frame passes over the icon and the hint, so they fade while it crosses.
    const clear = (gap: number, half: number) => String(clamp((Math.abs(gap) - half - 1) / 5));
    icon.style.transform = `translateX(${iconX - 10}px)`;
    icon.style.opacity = clear(left - iconX - 8, 8);
    hint.style.transform = `translateX(${7 - hintRight}px)`;
    hint.style.opacity = clear(right - (width - hintRight - hintWidth / 2), hintWidth / 2);

    const textX = iconX + 25;
    const reach = ((p * (1 + SPREAD) - 0.45) / SPREAD) * Math.max(origin, width - origin);
    const from = Math.max(0, Math.max(origin - reach, left + 6) - textX);
    const to = Math.max(0, textX + text.offsetWidth - Math.min(origin + reach, right - 6));
    text.style.transform = `translateX(${iconX - 10}px)`;
    text.style.opacity = String(clamp((p - 0.4) / 0.35));
    text.style.clipPath = p === 1 ? "none" : `inset(0 ${to}px 0 ${from}px)`;
  }

  function emit(points: Point[], dt: number) {
    if (p === 0) {
      const q = points[Math.floor(Math.random() * points.length)];
      if (speed < 0.5 || q.env < 0.5 || (mode.loading !== null && q.done < 0.5) || Math.random() > dt * 9) return;
      sparks.push({
        x: q.x, y: q.top, vx: 6 + Math.random() * 10, vy: (Math.random() - 0.5) * 14,
        age: 0, life: 0.9 + Math.random() * 1.1, size: Math.random() < 0.5 ? 1.5 : 2,
      });
    } else if (open && p < 1) {
      for (const q of points) {
        if (q.open < 0.15 || q.open > 0.75 || Math.random() > dt * 9) continue;
        const up = Math.random() < 0.5;
        sparks.push({
          x: q.x, y: up ? q.top : q.bottom, vx: Math.sign(q.x - origin) * (20 + Math.random() * 50),
          vy: (up ? -1 : 1) * (12 + Math.random() * 34), age: 0, life: 0.3 + Math.random() * 0.5, size: 2,
        });
      }
    }
  }

  /** Advances the animation. Returns false once there is nothing left to move. */
  function step(dt: number) {
    const still = reduced.matches;
    const target = open ? 1 : 0;
    const before = p;
    p = still ? target : clamp(p + (open ? dt * 1000 / OPEN_MS : -dt * 1000 / CLOSE_MS));

    const idle = mode.loading === null;
    const calm = mode.playing && idle;
    const asleep = still || mode.playing || mode.hidden || blurred;
    const ease = still ? 1 : 1 - Math.exp(-dt * 6);
    const goals = {
      amp: calm ? 0.16 : 1,
      bright: calm ? 0.55 : 1,
      speed: asleep ? 0 : idle ? 1 : 2.1,
      load: idle ? 0 : 1,
      head: mode.loading ?? head,
      hover: hovering && !open ? 1 : 0,
    };
    amp = settle(amp, goals.amp, ease);
    bright = settle(bright, goals.bright, ease);
    speed = settle(speed, goals.speed, ease);
    if (load === 0) head = goals.head;
    load = settle(load, goals.load, ease);
    head = settle(head, goals.head, ease);
    hover = settle(hover, goals.hover, still ? 1 : 1 - Math.exp(-dt * 11));
    phase += dt * speed;
    runner = ((runner + 60 + dt * 95 * Math.min(1, speed)) % (width + 260)) - 60;

    for (const r of ripples) r.age += dt;
    ripples = ripples.filter((r) => r.age < 0.9);
    if (before < 1 && p === 1 && !still) ripples.push({ x: origin, age: 0, amp: 2.2 });
    for (const s of sparks) {
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 1 - dt;
      s.vy *= 1 - dt * 1.4;
    }
    sparks = sparks.filter((s) => s.age < s.life);

    const points = shape();
    draw(points);
    place();
    if (!still) emit(points, dt);

    return p !== target || ripples.length > 0 || sparks.length > 0 ||
      amp !== goals.amp || bright !== goals.bright || load !== goals.load ||
      head !== goals.head || hover !== goals.hover ||
      (!open && (speed > 0 || goals.speed > 0));
  }

  function tick(now: number) {
    frame = 0;
    const elapsed = last ? now - last : 16;
    const resting = p === 0 && !open && hover === 0 && !hovering;
    if (last && resting && elapsed < 30) {
      frame = requestAnimationFrame(tick);
      return;
    }
    last = now;
    if (width > 0 && step(Math.min(elapsed, 50) / 1000)) frame = requestAnimationFrame(tick);
    else last = 0;
  }

  function wake() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function caret() {
    ctx.font = getComputedStyle(input).font;
    const typed = input.value.slice(0, input.selectionStart ?? input.value.length);
    return clamp(35 + ctx.measureText(typed).width - input.scrollLeft, 35, width - 45);
  }

  function recolor(light: boolean) {
    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    // The accent may be a color-mix(), so let the canvas resolve it to plain RGB.
    probe.fillStyle = getComputedStyle(canvas).color;
    probe.fillRect(0, 0, 1, 1);
    rgb = Array.from(probe.getImageData(0, 0, 1, 1).data.slice(0, 3)).join(",");
    fill = getComputedStyle(canvas).getPropertyValue("--bg-control").trim();
    glow = light ? 0.6 : 1;
    wake();
  }

  const onInput = () => {
    if (!reduced.matches) ripples.push({ x: caret(), age: 0, amp: 1.3 });
    wake();
  };
  const onBlur = () => { blurred = true; };
  const onFocus = () => { blurred = false; wake(); };
  const resize = new ResizeObserver(() => {
    width = root.clientWidth;
    hintWidth = hint.offsetWidth;
    wake();
  });
  resize.observe(root);
  resize.observe(hint);
  input.addEventListener("input", onInput);
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  reduced.addEventListener("change", wake);
  place();
  wake();

  return {
    recolor,
    /** Makes the next opening start under the pointer instead of the middle. */
    aimAt(event: { clientX: number; clientY: number }) {
      aim = getFixedPoint(event).x - getFixedAnchorRect(root).left;
    },
    hover(event: { clientX: number; clientY: number } | null) {
      hovering = event !== null;
      if (event) mouse = getFixedPoint(event).x - getFixedAnchorRect(root).left;
      wake();
    },
    setOpen(next: boolean) {
      if (next !== open) {
        origin = clamp(next ? aim ?? width / 2 : caret(), 10, width - 10);
        open = next;
        hovering = false;
      }
      aim = null;
      wake();
    },
    setMode(next: SeamMode) {
      mode = next;
      wake();
    },
    destroy() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      input.removeEventListener("input", onInput);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      reduced.removeEventListener("change", wake);
    },
  };
}
