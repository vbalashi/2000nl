type Node = {
  x: number;
  y: number;
  links: number[];
  scale: number;
  tint: number;
  anchor?: boolean;
  main?: boolean;
};
type Random = () => number;

// The drawing uses a unit square. Distances approximate its displayed aspect ratio.
const aspect = 1.65;
function distance2(x: number, y: number) {
  return (aspect * x) ** 2 + y ** 2;
}

// A guide contains just the defining strokes, with shared corners counted once.
// The tilt and small offsets belong to the topic, independent of review states.
function trace(lines: number[][], count: number, random: Random) {
  const nodes: Node[] = [];
  const corners = new Map<number, number>();
  const tilt = (random() > .5 ? 1 : -1) * (.067 + random() * .093) * 1.4;
  for (const line of lines) {
    let last: number | undefined;
    for (let i = 0; i < line.length; i += 2) {
      const key = line[i] * 101 + line[i + 1];
      let index = corners.get(key);
      if (index === undefined) {
        if (nodes.length === count) return [];
        const u = line[i] / 100 - .5, v = line[i + 1] / 100 - .5;
        const x = .5 + .72 * (u - tilt * v * .62) + (random() - .5) * .051;
        const y = .5 + .74 * (v + tilt * u * 1.22) + (random() - .5) * .072;
        index = nodes.length;
        corners.set(key, index);
        nodes.push({ x, y, links: [], anchor: true, scale: random(), tint: random() });
      }
      if (last !== undefined && last !== index) nodes[last].links.push(index);
      last = index;
    }
  }
  for (const star of [...nodes].sort((a, b) => b.scale - a.scale).slice(0, 2)) star.main = true;
  return nodes;
}

// Keep unconnected stars clear of the strokes so they don't read as extra vertices.
function clearance(p: Node, nodes: Node[]) {
  let score = Infinity;
  for (const node of nodes) {
    const x = p.x - node.x, y = p.y - node.y;
    score = Math.min(score, distance2(x, y));
    for (const to of node.links) {
      const dx = nodes[to].x - node.x, dy = nodes[to].y - node.y;
      const t = Math.max(0, Math.min(1, (x * dx * aspect ** 2 + y * dy) / distance2(dx, dy)));
      score = Math.min(score, distance2(x - t * dx, y - t * dy) * 1.6 ** 2);
    }
  }
  return score;
}

export function constellation(count: number, random: Random, lines?: number[][]) {
  if (!count) return [];
  const nodes = lines ? trace(lines, count, random) : [];
  // Without a usable guide, grow a small branching figure and leave the rest free.
  const branches = nodes.length ? 0 : Math.min(12, Math.ceil(count * .6));
  if (!nodes.length) nodes.push({ x: .5, y: .5, links: [], anchor: true, scale: .9, tint: .5 });
  while (nodes.length < count) {
    let best = -1;
    let chosen!: Node;
    for (let i = 0; i < 24; i++) {
      const p: Node = {
        x: .026 + .948 * random(), y: .038 + .924 * random(),
        links: [], scale: random(), tint: random(),
      };
      const score = clearance(p, nodes);
      if (score > best) {
        best = score;
        chosen = p;
      }
      if (score > .105 ** 2) break;
    }
    if (nodes.length < branches) {
      const distance = (n: Node) => distance2(n.x - chosen.x, n.y - chosen.y);
      chosen.links.push(nodes.reduce((at, n, i) => distance(n) < distance(nodes[at]) ? i : at, 0));
      chosen.anchor = true;
    }
    nodes.push(chosen);
  }
  return nodes;
}
