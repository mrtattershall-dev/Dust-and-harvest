// Building plans. Each plan is a list of block cells in world coordinates,
// designed so that a walking player can actually place every one of them:
// roofs low enough to reach from the floor, towers with a stair that rises
// with the walls. `origin` is the corner with the lowest x and z, and its y
// is the FLOOR level (the blocks you walk on).
//
// A cell may carry `use`: an item to place there instead of the main one, and
// only if the builder has it (glass for windows).

const key = (p) => `${p.x},${p.y},${p.z}`;

function ring(origin, w, l, y) {
  const cells = [];
  for (let dx = 0; dx < w; dx++) {
    for (let dz = 0; dz < l; dz++) {
      if (dx === 0 || dx === w - 1 || dz === 0 || dz === l - 1) cells.push({ x: origin.x + dx, y, z: origin.z + dz, dx, dz });
    }
  }
  return cells;
}

function rect(origin, w, l, y) {
  const cells = [];
  for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < l; dz++) cells.push({ x: origin.x + dx, y, z: origin.z + dz, dx, dz });
  return cells;
}

const clamp = (v, lo, hi, fallback) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || fallback)));

export const SIDES = ["north", "south", "west", "east"]; // north is the low-z side, west the low-x side

/** Which wall cells are the opening on `side`, `count` cells wide, for a w x l footprint. */
function opening(side, w, l, count) {
  const along = side === "north" || side === "south" ? w : l;
  const mid = Math.floor(along / 2);
  const span = count === 1 ? [mid] : count === 2 ? [mid - 1, mid] : [mid - 1, mid, mid + 1];
  const onSide = (c) => (side === "north" ? c.dz === 0 : side === "south" ? c.dz === l - 1 : side === "west" ? c.dx === 0 : c.dx === w - 1);
  const pos = (c) => (side === "north" || side === "south" ? c.dx : c.dz);
  return {
    is: (c) => onSide(c) && span.includes(pos(c)),
    near: (c) => onSide(c) && span.some((d) => Math.abs(d - pos(c)) <= 1),
  };
}

/** The floor-level cell just outside the middle of a side, where someone would stand to walk in. */
export function outsideOf(side, origin, w, l) {
  const mx = origin.x + Math.floor(w / 2);
  const mz = origin.z + Math.floor(l / 2);
  if (side === "north") return { x: mx, y: origin.y, z: origin.z - 1 };
  if (side === "south") return { x: mx, y: origin.y, z: origin.z + l };
  if (side === "west") return { x: origin.x - 1, y: origin.y, z: mz };
  return { x: origin.x + w, y: origin.y, z: mz };
}
const isCorner = (c, w, l) => (c.dx === 0 || c.dx === w - 1) && (c.dz === 0 || c.dz === l - 1);

/** A flat floor. */
function platform(origin, args) {
  const w = clamp(args.width, 1, 24, 7);
  const l = clamp(args.length, 1, 24, 7);
  return { cells: rect(origin, w, l, origin.y), open: [], size: `${w}x${l}`, w, l, top: origin.y };
}

/**
 * A wall around a rectangle: height 1 is a rim that keeps you and your drops
 * on the island; 3 with battlements and a gate keeps monsters out.
 */
function wall(origin, args) {
  const w = clamp(args.width, 3, 40, 9);
  const l = clamp(args.length, 3, 40, 9);
  const h = clamp(args.height, 1, 4, 1);
  const cells = ring(origin, w, l, origin.y); // footing, where there is no ground yet
  const open = [];
  const gate = opening(SIDES.includes(args.door) ? args.door : "north", w, l, 1);
  for (let dy = 1; dy <= h; dy++) {
    for (const c of ring(origin, w, l, origin.y + dy)) {
      // A gate two blocks high in the middle of one side, so a tall wall is not a cage.
      if (h >= 2 && gate.is(c) && dy <= 2) open.push(c);
      else cells.push(c);
    }
  }
  if (h >= 2) for (const c of ring(origin, w, l, origin.y + h + 1)) if ((c.dx + c.dz) % 2 === 0) cells.push(c);
  return { cells, open, size: `${w}x${l}, ${h} high`, w, l, top: origin.y + h + (h >= 2 ? 1 : 0) };
}

/** A house or a hall: floor, walls with a doorway and windows, a flat roof you can reach from inside. */
function house(origin, args, hall) {
  const w = clamp(args.width, 5, hall ? 21 : 11, hall ? 9 : 7);
  const l = clamp(args.length, 5, hall ? 25 : 11, hall ? 13 : 7);
  const h = clamp(args.height, 3, 4, hall ? 4 : 3);
  const cells = rect(origin, w, l, origin.y);
  const open = [];
  const side = SIDES.includes(args.door) ? args.door : "north";
  // A hall gets a wide doorway (2 cells on an even side, 3 on an odd one), a house a single door.
  const sideLength = side === "north" || side === "south" ? w : l;
  const doorway = opening(side, w, l, !hall ? 1 : sideLength % 2 === 0 ? 2 : 3);
  for (let dy = 1; dy <= h; dy++) {
    for (const c of ring(origin, w, l, origin.y + dy)) {
      const door = doorway.is(c) && dy <= 2;
      // Windows one block high at head height, every other cell, never in a corner or beside the door.
      const along = c.dz === 0 || c.dz === l - 1 ? c.dx : c.dz;
      const nearDoor = doorway.near(c);
      const window = dy === 3 && h >= 3 && !isCorner(c, w, l) && along % 2 === 0 && !nearDoor;
      if (door) open.push(c);
      else if (window) cells.push({ ...c, use: "glass" });
      else cells.push(c);
    }
  }
  if (hall) {
    // Two rows of pillars down the room.
    for (let dz = 3; dz < l - 2; dz += 3) for (const dx of [2, w - 3]) for (let dy = 1; dy <= h; dy++) if (w >= 7) cells.push({ x: origin.x + dx, y: origin.y + dy, z: origin.z + dz });
  }
  cells.push(...rect(origin, w, l, origin.y + h + 1));
  return { cells, open, size: `${w}x${l}, walls ${h} high`, w, l, top: origin.y + h + 1 };
}

// The eight cells around the middle of a 5x5 tower, in walking order.
const SPIRAL = [[1, 1], [2, 1], [3, 1], [3, 2], [3, 3], [2, 3], [1, 3], [1, 2]];

/**
 * A 5x5 tower with a stair that winds up the inside, a top floor and
 * battlements. `height` is the number of wall layers (6 to 24).
 */
function tower(origin, args) {
  const h = clamp(args.height, 6, 24, 10);
  const cells = rect(origin, 5, 5, origin.y);
  const open = [];
  const side = SIDES.includes(args.door) ? args.door : "north";
  const doorway = opening(side, 5, 5, 1);
  for (let dy = 1; dy <= h; dy++) {
    for (const c of ring(origin, 5, 5, origin.y + dy)) {
      if (doorway.is(c) && dy <= 2) open.push(c);
      else cells.push(c);
    }
  }
  // The stair is laid out for a door on the north side and turned to match the real one,
  // so the first step is always beside the cell just inside the door.
  const turn = ([dx, dz]) => (side === "south" ? [4 - dx, 4 - dz] : side === "east" ? [4 - dz, dx] : side === "west" ? [dz, 4 - dx] : [dx, dz]);
  const stepAt = (i) => turn(SPIRAL[(i + 1) % 8]);
  for (let i = 1; i <= h; i++) {
    const [dx, dz] = stepAt(i);
    cells.push({ x: origin.x + dx, y: origin.y + i, z: origin.z + dz });
  }
  // The top floor is level with the last step. Three cells stay open as the stairwell: the two
  // steps below the top need room for a head, and the one below those needs room to jump up.
  const hole = [stepAt(h - 1), stepAt(h - 2), stepAt(h - 3)].map(([dx, dz]) => `${dx},${dz}`);
  const last = stepAt(h).join(",");
  for (let dx = 1; dx <= 3; dx++) {
    for (let dz = 1; dz <= 3; dz++) {
      const id = `${dx},${dz}`;
      if (hole.includes(id) || id === last) continue;
      cells.push({ x: origin.x + dx, y: origin.y + h, z: origin.z + dz });
    }
  }
  for (const c of ring(origin, 5, 5, origin.y + h + 1)) if ((c.dx + c.dz) % 2 === 0) cells.push(c);
  return { cells, open, size: `5x5, ${h} high`, w: 5, l: 5, top: origin.y + h + 1 };
}

export const KINDS = ["platform", "wall", "house", "hall", "tower"];

/** Build the plan for one structure. Cells are unique and sorted bottom-up. */
export function blueprint(kind, origin, args = {}) {
  const plan = kind === "platform" ? platform(origin, args) : kind === "wall" ? wall(origin, args) : kind === "house" ? house(origin, args, false) : kind === "hall" ? house(origin, args, true) : kind === "tower" ? tower(origin, args) : undefined;
  if (!plan) return undefined;
  const seen = new Set();
  plan.cells = plan.cells
    .map((c) => ({ x: c.x, y: c.y, z: c.z, ...(c.use ? { use: c.use } : {}) }))
    .filter((c) => (seen.has(key(c)) ? false : (seen.add(key(c)), true)))
    .sort((a, b) => a.y - b.y);
  plan.open = plan.open.map((c) => ({ x: c.x, y: c.y, z: c.z }));
  return plan;
}

/** A Nether portal frame standing on the floor, 4 wide (along x) and 5 tall. Corners are plain blocks. */
export function portalPlan(origin) {
  const y = origin.y + 1;
  const obsidian = [];
  const corners = [];
  for (let dx = 0; dx < 4; dx++) {
    for (let dy = 0; dy < 5; dy++) {
      const edgeX = dx === 0 || dx === 3;
      const edgeY = dy === 0 || dy === 4;
      if (!edgeX && !edgeY) continue;
      (edgeX && edgeY ? corners : obsidian).push({ x: origin.x + dx, y: y + dy, z: origin.z });
    }
  }
  const inside = [];
  for (let dx = 1; dx <= 2; dx++) for (let dy = 1; dy <= 3; dy++) inside.push({ x: origin.x + dx, y: y + dy, z: origin.z });
  const byHeight = (a, b) => a.y - b.y;
  return { obsidian: obsidian.sort(byHeight), corners: corners.sort(byHeight), inside, light: { x: origin.x + 1, y, z: origin.z } };
}
