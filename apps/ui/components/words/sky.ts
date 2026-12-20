import { constellation } from "./constellation";
import { isKnownMeaning, type WordPoint } from "./types";

export type Star = { id: string; x: number; y: number };

export function nearest(stars: Star[], x: number, y: number, radius = 18) {
  let best: Star | undefined;
  let distance = radius ** 2;
  for (const star of stars) {
    const d = (x - star.x) ** 2 + (y - star.y) ** 2;
    if (d < distance) {
      best = star;
      distance = d;
    }
  }
  return best;
}

function generator(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function hash(value: string, n = 761) {
  for (const ch of value) n = Math.imul(n ^ ch.charCodeAt(0), 16777619);
  return n;
}

// Order and geometry never depend on the learner's two direction states.
export function layout(points: WordPoint[], width: number, height: number, topic?: string, lines?: number[][]) {
  const ordered = [...points].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const figure = topic && points.length < 150 ? constellation(points.length, generator(hash(topic + "silhouette", 1721)), lines) : null;
  return ordered.map((point, index) => {
    if (figure) {
      const node = figure[index];
      const x = width / 2 + (node.x - .5) * Math.min(width * .98, height * 1.82);
      const y = height / 2 + (node.y - .5) * Math.min(height * .96, width * .72);
      return { id: point.id, point, x, y, scale: node.scale, links: node.links, node };
    }

    const random = generator(hash(point.id) ^ hash(topic ?? ""));
    // Three spiral arms, with most of the scatter close to the ridge.
    const fraction = Math.sqrt((index + .5) / points.length);
    const angle = index % 3 * Math.PI * 2 / 3 + fraction * 5.3;
    const r = points.length === 1 ? 0 : fraction * .92;
    const noise = random() < .18 ? .28 : .13;
    const u = Math.cos(angle) * r + (random() - .5) * noise;
    const v = Math.sin(angle) * r + (random() - .5) * noise;
    const x = width * (.5 + .45 * (u * .96 + v * .08));
    const y = height * (.5 + .44 * (v * .90 - u * .26));
    return { id: point.id, x, y, scale: random(), point, links: [], node: undefined };
  });
}

// Only real meanings are drawn as points or hit targets.
export function draw(canvas: HTMLCanvasElement, points: WordPoint[], topic?: string, lines?: number[][]): Star[] {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return [];

  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  if (!points.length) return [];

  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);

  const style = window.getComputedStyle(canvas);
  const color = (name: string) => style.getPropertyValue(`--practice-${name}`).trim() || style.color;
  const stars = layout(points, width, height, topic, lines);
  const constellation = topic && points.length < 150;
  if (constellation) {
    ctx.beginPath();
    for (const star of stars) {
      for (const to of star.links) {
        ctx.moveTo(star.x, star.y);
        ctx.lineTo(stars[to].x, stars[to].y);
      }
    }
    ctx.strokeStyle = color("text-muted");
    ctx.globalAlpha = .39;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const compact = width < 400;
  const size = (compact ? .92 : 1.12) * Math.min(1.25, Math.sqrt(500 / points.length)) * 1.1;
  // Small halos scale with the marker, leaving the space between stars transparent.
  const halo = (star: Star, radius: number, tint: string, alpha: number) => {
    const { x, y } = star;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, tint);
    // Fade the same hue. Interpolating toward transparent black leaves grey rims.
    gradient.addColorStop(1, /^#[0-9a-f]{6}$/i.test(tint) ? tint + "00" : "transparent");
    ctx.save();
    ctx.fillStyle = gradient;
    ctx.globalAlpha = alpha;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
  };
  const neutral = color("text-muted");
  const bright = color("text");
  const accent = color("example");
  const blue = color("info");
  const gold = color("warning");
  const flare = (x: number, y: number, ray: number) => {
    const h = ray * 1.15, bend = ray * .12;
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.quadraticCurveTo(x + bend, y - bend, x + ray, y);
    ctx.quadraticCurveTo(x + bend, y + bend, x, y + h);
    ctx.quadraticCurveTo(x - bend, y + bend, x - ray, y);
    ctx.quadraticCurveTo(x - bend, y - bend, x, y - h);
    ctx.fill();
  };
  const known: typeof stars = [];
  const learning: typeof stars = [];
  for (const star of stars) {
    const { x, y, point, scale, node } = star;
    if (isKnownMeaning(point)) {
      known.push(star);
      continue;
    }
    if (point.direct || point.reverse) {
      learning.push(star);
      continue;
    }
    let radius: number;
    if (node) {
      const factor = compact ? 1 : 1.16;
      radius = factor * (node.main ? 2.45 : node.anchor ? 1.2 + scale * 1.25 : .95 + scale);
      if (node.anchor || scale > .7) {
        const tint = node.tint < .34 ? blue : accent;
        halo(star, radius * (node.main ? 6.8 : 4.7), tint, node.main ? .46 : node.anchor ? .28 : .18);
      }
      ctx.fillStyle = node.anchor ? bright : neutral;
      ctx.globalAlpha = node.anchor ? .81 + scale * .19 : .5 + scale * .47;
      if (node.main) flare(x, y, 5.8 * factor);
    } else {
      radius = Math.max(.78, size * (.68 + scale * .82));
      if (scale > .57) halo(star, radius * 4.2, accent, .16);
      ctx.fillStyle = neutral;
      ctx.globalAlpha = .64 + scale * .32;
    }
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalAlpha = 1;
  ctx.strokeStyle = blue;
  ctx.lineWidth = 1.5;
  for (const star of learning) {
    const main = star.node?.main;
    const free = star.node && !star.node.anchor;
    const radius = (compact ? 3 : 3.75) * (free ? .78 : 1);
    halo(star, radius * (main ? 4.5 : 3), blue, main ? .4 : .22);
    ctx.beginPath();
    ctx.arc(star.x, star.y, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = gold;
  const ray = points.length < 15 ? 6 : compact ? 4 : 4.8;
  const amber = color("idiom");
  for (const star of known) {
    const { x, y } = star;
    const size = star.node?.anchor ? (compact ? 5.6 : 6.2) : ray;
    halo(star, size * 2.5, amber, .27);
    flare(x, y, size);
  }
  return stars;
}
