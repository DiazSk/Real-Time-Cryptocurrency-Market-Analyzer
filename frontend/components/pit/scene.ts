import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { JACKETS, SIDES, STEP_CAPACITY, STEPS } from "@/lib/jackets";

const EIGHTH = Math.PI / 4;
const TAN = Math.tan(EIGHTH / 2);
const FLOOR = 3.3; // centre to the first step
const TREAD = 0.8;
const RISER = 0.4;
const RIM = 1.5;
const AISLE = 0.17;
const ROWS = 4;
const COLS = STEP_CAPACITY / ROWS;
const TICKETS = 420;

const INK = new THREE.Color("#16130F");
const PLASTER = new THREE.Color("#FBF9F4");
const SHADE = new THREE.Color("#DAD5CB");
const TROUSERS = new THREE.Color("#3A332C");
const SKIN = ["#F0C9A4", "#D9A577", "#B77F52", "#8A5A3A", "#5C3B28"].map((c) => new THREE.Color(c));
const WHITE = new THREE.Color("#ffffff");

export type StepCandle = { minute: number; open: number; high: number; low: number; close: number };

/** Everything the scroll timeline is allowed to move. */
export type View = {
  azimuth: number;
  elevation: number;
  distance: number;
  x: number;
  y: number;
  z: number;
  fov: number;
  /** How far a narrow screen steps back to keep the shot in frame: 0 = not at all, 1 = fully */
  fit: number;
  /** 0 = whole pit, 1 = only the chosen side is above the floor */
  isolate: number;
  /** 0 = crowd on steps, 1 = steps flat and the crowd replaced by candles */
  candles: number;
};

export const HERO_VIEW: View = {
  azimuth: 0, elevation: 0.74, distance: 55, x: 0, y: 13.4, z: 0, fov: 30, fit: 1, isolate: 0, candles: 0,
};

type Figure = {
  minute: number;
  u: number;
  v: number;
  /** Which way the arm is held: 0 = down, 1 to 3 = raised. */
  arm: number;
  turn: number;
  size: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  start: number;
  duration: number;
  hop: number;
  settled: boolean;
  leaving: boolean;
};

type Side = {
  group: THREE.Group;
  steps: THREE.Mesh;
  rim: THREE.Group;
  bodies: THREE.InstancedMesh;
  heads: THREE.InstancedMesh;
  /** One mesh per way of holding the arm. */
  arms: THREE.InstancedMesh[];
  feet: THREE.InstancedMesh;
  candles: THREE.Group;
  prices: Map<number, StepCandle>;
  /** The candles no longer match `prices`. */
  stale: boolean;
  /** Someone on this side is still moving. */
  busy: boolean;
  drawnAt: number;
  figures: Figure[];
  far: THREE.BufferGeometry;
  near: THREE.BufferGeometry;
};

const apothem = (step: number) => FLOOR + step * TREAD;
const easeOut = (t: number) => 1 - (1 - t) ** 4;

const tint = (g: THREE.BufferGeometry, c: THREE.Color) => {
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
  return g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
};

/** Stands in for the jacket colour in the shared figures. */
const CLOTH = new THREE.Color(1, 0, 1);

/** The same figure in another side's jacket: built once, copied eight times. */
const dye = (g: THREE.BufferGeometry, jacket: THREE.Color) => {
  const copy = g.clone();
  const { array } = copy.attributes.color;
  for (let i = 0; i < array.length; i += 3) if (array[i] === 1 && array[i + 1] === 0 && array[i + 2] === 1) jacket.toArray(array, i);
  return copy;
};

/** From across the hall a trader is a coat and a head of hair. */
function farFigure(jacket = CLOTH) {
  return mergeGeometries([
    tint(new THREE.CylinderGeometry(0.052, 0.082, 0.3, 7, 1).translate(0, 0.15, 0), jacket),
    tint(new THREE.SphereGeometry(0.056, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.295, 0), jacket),
    tint(new THREE.SphereGeometry(0.052, 7, 5).translate(0, 0.405, 0), INK),
  ]);
}

/** Up close: trousers, a cut jacket with an open collar, a badge and hair. */
function nearFigure(jacket = CLOTH) {
  const leg = (x: number) => tint(new THREE.CylinderGeometry(0.026, 0.022, 0.16, 7, 1, true).translate(x, 0.08, 0), TROUSERS);
  const shoe = (x: number) => tint(new THREE.SphereGeometry(0.026, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.7, 1.6).translate(x, 0, 0.012), INK);
  return mergeGeometries([
    leg(-0.032), leg(0.032), shoe(-0.032), shoe(0.032),
    tint(new THREE.CylinderGeometry(0.066, 0.075, 0.18, 12, 1).scale(1, 1, 0.66).translate(0, 0.225, 0), jacket),
    tint(new THREE.SphereGeometry(0.076, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.55, 0.62).translate(0, 0.313, 0), jacket),
    tint(new THREE.CylinderGeometry(0.019, 0.017, 0.17, 7).rotateZ(-0.14).translate(-0.088, 0.235, 0.004), jacket),
    tint(new THREE.CircleGeometry(0.036, 3, -Math.PI / 2).rotateX(-0.12).translate(0, 0.29, 0.051), PLASTER), // shirt
    tint(new THREE.PlaneGeometry(0.03, 0.02).rotateY(0.45).translate(0.036, 0.24, 0.046), PLASTER), // trader's badge
    tint(new THREE.SphereGeometry(0.051, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.52).rotateX(-0.5).translate(0, 0.412, -0.004), INK),
  ]);
}

/** A right arm hung from the shoulder: `out` swings it sideways, `ahead` towards the floor of the pit. */
function armShape(out: number, ahead: number, jacket = CLOTH) {
  return mergeGeometries([
    tint(new THREE.CylinderGeometry(0.016, 0.02, 0.17, 7).translate(0, 0.085, 0), jacket),
    tint(new THREE.SphereGeometry(0.02, 7, 5).scale(1, 1.25, 0.7).translate(0, 0.19, 0), SKIN[1]),
  ]).rotateX(ahead).rotateZ(-out).translate(0.07, 0.3, 0);
}

/** Slab between two apothems on one side of the octagon, standing on the floor. */
function slab(inner: number, outer: number, height: number, bottom = 0) {
  const a = inner * TAN - AISLE;
  const b = outer * TAN - AISLE;
  const shape = new THREE.Shape([
    new THREE.Vector2(-a, inner),
    new THREE.Vector2(a, inner),
    new THREE.Vector2(b, outer),
    new THREE.Vector2(-b, outer),
  ]);
  const bevel = 0.025;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, height - bottom - bevel), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelOffset: -bevel, bevelSegments: 2,
  });
  g.rotateX(-Math.PI / 2); // shape y becomes world -z: the side faces away from the camera
  g.translate(0, bottom, 0);
  return g;
}

/** Ticker painted flat on the rim, readable from the middle of the pit. */
function sign(text: string, font: string) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#16130F";
  ctx.font = `800 132px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 72);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const BOX = new THREE.BoxGeometry(1, 1, 1);

export class PitScene {
  readonly view: View = { ...HERO_VIEW };
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.5, 260);
  private pit = new THREE.Group();
  private sides: Side[] = [];
  private tickets: THREE.InstancedMesh;
  private floor: THREE.Mesh;
  private ticketState: { x: number; z: number; r: number; start: number; from: THREE.Vector3 }[] = [];
  private nextTicket = 0;
  private sun = new THREE.DirectionalLight("#fff3dc", 2.5);
  private sky = new THREE.HemisphereLight("#fffaf0", "#d8a86c", 1.3);
  // Shared, because candles are rebuilt every minute and three.js never frees these by itself.
  private staircase = mergeGeometries(Array.from({ length: STEPS }, (_, k) => slab(apothem(k), apothem(k + 1), (k + 1) * RISER)));
  private parts = {
    rim: slab(apothem(STEPS), apothem(STEPS) + RIM, STEPS * RISER + 0.5),
    far: farFigure(),
    near: nearFigure(),
    arms: [armShape(Math.PI - 0.14, 0), armShape(0.22, 0), armShape(0.1, 0.55), armShape(0.75, 0.15)],
    head: mergeGeometries([
      new THREE.SphereGeometry(0.046, 12, 8).translate(0, 0.405, 0),
      new THREE.CylinderGeometry(0.019, 0.022, 0.05, 7, 1).translate(0, 0.352, 0),
    ]),
    foot: new THREE.CircleGeometry(0.13, 10).rotateX(-Math.PI / 2).translate(0, 0.004, 0),
  };
  private candleParts = {
    box: BOX,
    edges: new THREE.EdgesGeometry(BOX),
    plain: new THREE.MeshLambertMaterial({ color: "#ffffff" }),
    ink: new THREE.MeshLambertMaterial({ color: INK }),
    // Wicks and outlines: ink by day, white by night, so a black candle still shows on a dark ground.
    wick: new THREE.MeshLambertMaterial({ color: INK }),
    line: new THREE.LineBasicMaterial({ color: INK }),
  };
  private wind = { value: 0 };
  private crowd = { value: 1 };
  private floorClip = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.001);
  private minute = Math.floor(Date.now() / 60_000);
  private selected = 0;
  private turnFrom = 0;
  private turnTo = 0;
  private turnStart = -10;
  private pointer = new THREE.Vector2();
  private lean = new THREE.Vector2();
  private frame = 0;
  private running = false;
  /** Called after every frame, e.g. to keep labels on their steps. */
  onFrame?: () => void;
  private ray = new THREE.Raycaster();

  constructor(private canvas: HTMLCanvasElement, private opts: { font: string; still: boolean; small: boolean }) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, opts.small ? 1.5 : 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Changing the type later is safe: the materials below haven't been compiled yet.
    if (!this.softShadowsWork()) this.renderer.shadowMap.type = THREE.BasicShadowMap;
    this.renderer.localClippingEnabled = true;

    this.sun.position.set(-11, 19, 7);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(opts.small ? 2048 : 4096);
    Object.assign(this.sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 50 });
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 1.6;
    this.renderer.shadowMap.autoUpdate = false; // the light never moves: see castShadows()
    this.scene.add(this.sun, this.sky, this.pit);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.ShadowMaterial({ color: "#16130F", opacity: 0.26 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.01;
    ground.receiveShadow = true;
    this.scene.add(ground);

    this.tickets = this.buildTickets();
    this.floor = this.buildFloor();
    this.pit.add(this.tickets, this.floor);
    this.resize();
  }

  /** The eight sides, one per task, so the page still answers a tap while the model is going up. */
  async build() {
    for (const [i, symbol] of SIDES.entries()) {
      await new Promise((done) => setTimeout(done));
      if (this.gone) return;
      this.sides.push(this.buildSide(symbol, i));
    }
    // Compiled off the main thread where the browser can, before the first frame needs them.
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  /**
   * Soft shadows need the GPU to compare depths. Where it can't (seen in Safari on
   * the iOS simulator) every surface comes out shaded, so light an empty plane and look.
   */
  private softShadowsWork() {
    const scene = new THREE.Scene();
    const light = new THREE.DirectionalLight("#ffffff", 3);
    light.position.set(0, 0, 5);
    light.castShadow = true;
    light.shadow.mapSize.setScalar(16);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshLambertMaterial());
    plane.receiveShadow = true;
    scene.add(light, plane);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 4;
    const target = new THREE.WebGLRenderTarget(4, 4);
    this.renderer.setRenderTarget(target);
    this.renderer.render(scene, camera);
    const pixel = new Uint8Array(4);
    this.renderer.readRenderTargetPixels(target, 1, 1, 1, 1, pixel);
    this.renderer.setRenderTarget(null);
    light.dispose();
    plane.geometry.dispose();
    plane.material.dispose();
    target.dispose();
    return pixel[0] > 60;
  }

  // ---- model -----------------------------------------------------------------

  private clipped<T extends THREE.Material>(m: T): T {
    m.clippingPlanes = [this.floorClip];
    return m;
  }

  /** The crowd shifts its weight a little, and shrinks away when the candles take over. */
  private alive(m: THREE.MeshLambertMaterial) {
    m.onBeforeCompile = (s) => {
      s.uniforms.uWind = this.wind;
      s.uniforms.uCrowd = this.crowd;
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uWind;\nuniform float uCrowd;")
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
           float seed = instanceMatrix[3].x * 7.1 + instanceMatrix[3].z * 3.7;
           transformed.x += sin(uWind * 1.7 + seed) * 0.05 * position.y;
           transformed.z += cos(uWind * 1.3 + seed * 1.9) * 0.04 * position.y;
           transformed *= uCrowd;`,
        );
    };
    return m;
  }

  /** Warm contact shade where a riser meets the tread below it, so the plaster reads as built, not flat. */
  private grounded(m: THREE.MeshLambertMaterial) {
    m.onBeforeCompile = (s) => {
      s.uniforms.uCrowd = this.crowd;
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSpot;\nvarying vec3 vFacing;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSpot = position;\nvFacing = normal;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uCrowd;\nvarying vec3 vSpot;\nvarying vec3 vFacing;")
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
           float d = (-vSpot.z - ${FLOOR.toFixed(2)}) / ${TREAD.toFixed(2)};
           float tread = smoothstep(0.45, 1.0, fract(d)) * step(0.5, vFacing.y);
           float rise = vSpot.y - floor(d + 0.5) * ${RISER.toFixed(2)};
           float riser = (1.0 - smoothstep(0.0, ${(RISER * 0.9).toFixed(2)}, rise)) * step(0.5, vFacing.z);
           diffuseColor.rgb *= mix(vec3(1.0), vec3(0.52, 0.36, 0.22), max(tread, riser) * 0.42 * uCrowd);`,
        );
    };
    return m;
  }

  private buildSide(symbol: string, i: number): Side {
    const jacket = new THREE.Color(JACKETS[symbol].day);
    const group = new THREE.Group();
    group.rotation.y = -i * EIGHTH;

    const steps = new THREE.Mesh(this.staircase, this.clipped(this.grounded(new THREE.MeshLambertMaterial({ color: PLASTER }))));

    const top = STEPS * RISER + 0.5;
    const rim = new THREE.Mesh(
      this.parts.rim,
      this.clipped(new THREE.MeshLambertMaterial({ color: jacket })),
    );
    rim.name = "rim";
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 1.15),
      this.clipped(new THREE.MeshBasicMaterial({ map: sign(symbol, this.opts.font), transparent: true })),
    );
    plate.rotation.x = -Math.PI / 2;
    plate.position.set(0, top + 0.012, -(apothem(STEPS) + RIM / 2));

    const far = dye(this.parts.far, jacket);
    const near = dye(this.parts.near, jacket);
    const cloth = this.clipped(this.alive(new THREE.MeshLambertMaterial({ vertexColors: true })));
    const skin = this.clipped(this.alive(new THREE.MeshLambertMaterial({ color: WHITE })));
    const max = STEP_CAPACITY * (STEPS + 1);
    // Bounds of a full side, so three.js can skip the sides behind the camera.
    const bounds = new THREE.Sphere(new THREE.Vector3(0, 2.6, -apothem(STEPS / 2)), 8.5);
    const instanced = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(g, m, max);
      mesh.count = 0;
      mesh.boundingSphere = bounds;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };
    const bodies = instanced(far, cloth);
    const heads = instanced(this.parts.head, skin);
    for (let k = 0; k < max; k++) heads.setColorAt(k, SKIN[(k * 7 + i * 3) % SKIN.length]);
    const arms = this.parts.arms.map((g) => instanced(dye(g, jacket), cloth));
    const feet = instanced(
      this.parts.foot,
      this.clipped(new THREE.MeshBasicMaterial({ color: "#4a2c10", transparent: true, opacity: 0.26, depthWrite: false })),
    );
    feet.castShadow = feet.receiveShadow = false;
    const candles = new THREE.Group();

    for (const m of [steps, rim]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.side = i;
    }
    const crown = new THREE.Group().add(rim, plate);
    group.add(steps, crown, bodies, heads, ...arms, feet, candles);
    this.pit.add(group);
    return { group, steps, rim: crown, bodies, heads, arms, feet, candles, prices: new Map(), stale: true, busy: false, drawnAt: 0, figures: [], far, near };
  }

  private buildFloor() {
    const r = FLOOR / Math.cos(EIGHTH / 2);
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, 0.06, 8),
      this.clipped(new THREE.MeshLambertMaterial({ color: SHADE })),
    );
    floor.rotation.y = EIGHTH / 2;
    floor.receiveShadow = true;
    return floor;
  }

  /** Trade tickets thrown on the floor: one per live trade, oldest reused first. */
  private buildTickets() {
    const mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.15, 0.1),
      this.clipped(new THREE.MeshLambertMaterial({ color: "#ffffff", side: THREE.DoubleSide })),
      TICKETS,
    );
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  }

  // ---- data ------------------------------------------------------------------

  private place(f: Figure, out: THREE.Vector3) {
    const step = Math.max(0, this.minute - f.minute);
    if (step >= STEPS) return out.set(f.u * (apothem(STEPS) + 0.5) * TAN * 0.9, STEPS * RISER + 0.5, -(apothem(STEPS) + 0.6));
    const depth = apothem(step) + 0.14 + f.v * (TREAD - 0.24);
    return out.set(f.u * (depth * TAN - AISLE - 0.12), (step + 1) * RISER, -depth);
  }

  private countOn(side: Side, minute: number) {
    let n = 0;
    for (const f of side.figures) if (f.minute === minute) n++;
    return n;
  }

  private spawn(sideIndex: number, minute: number, up: boolean, animate: boolean) {
    const side = this.sides[sideIndex];
    const step = this.minute - minute;
    if (!side || step >= STEPS) return;
    const n = this.countOn(side, minute);
    if (n >= STEP_CAPACITY) return;
    // Fill the step in a scattered but repeatable order, so a sparse minute looks like people, not a grid.
    const slot = (n * 29 + minute * 7) % STEP_CAPACITY;
    const col = slot % COLS;
    const row = Math.floor(slot / COLS);
    const wobble = (k: number) => ((Math.sin((slot + 1) * k + minute) * 43758.5453) % 1) * 0.5;
    const f: Figure = {
      minute,
      u: ((col + 0.12 + (row * 0.62 % 0.8) + wobble(12.9) * 0.35) / COLS) * 2 - 1,
      v: (row + 0.5 + wobble(78.2) * 0.5) / ROWS,
      arm: up ? 1 + (slot % 3) : 0,
      turn: wobble(39.4) * 1.6,
      size: 0.96 + wobble(5.3) * 0.26,
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
      start: this.now(),
      duration: animate ? 0.7 : 0,
      hop: 0,
      settled: false,
      leaving: false,
    };
    this.place(f, f.to);
    f.from.copy(f.to);
    if (animate) f.from.y += 1.5;
    side.figures.push(f);
    side.busy = true;
  }

  /** A trade that just happened. */
  trade(sideIndex: number, time: number, price: number, up: boolean) {
    this.spawn(sideIndex, Math.floor(time / 60), up, !this.opts.still);
    this.mark(sideIndex, time, price);
    this.throwTicket(sideIndex);
  }

  /**
   * The minute in progress, and the one before it (whose candle may not be written yet),
   * as they stood when the page opened: real trades, so real directions.
   */
  seed(sideIndex: number, trades: { time: number; value: number }[]) {
    const side = this.sides[sideIndex];
    if (!side) return;
    for (const minute of [this.minute - 1, this.minute]) {
      const mine = trades.filter((t) => Math.floor(t.time / 60) === minute);
      mine.slice(0, Math.max(0, mine.length - this.countOn(side, minute))).forEach((t) => {
        const before = trades[trades.indexOf(t) - 1];
        this.spawn(sideIndex, minute, !!before && t.value > before.value, false);
      });
      const had = side.prices.get(minute);
      if (!mine.length || (had && minute < this.minute)) continue; // closed minutes belong to the pipeline
      const values = mine.map((t) => t.value);
      if (had) values.push(had.high, had.low, had.close); // streamed trades are newer than the seed
      side.prices.set(minute, { minute, open: values[0], high: Math.max(...values), low: Math.min(...values), close: values.at(-1)! });
      side.stale = true;
    }
  }

  /**
   * Bring a finished minute up to the number of trades its candle counted. A candle
   * doesn't say which way each trade ticked, so these figures keep their arms down.
   */
  fill(sideIndex: number, minute: number, count: number) {
    const side = this.sides[sideIndex];
    if (!side || minute > this.minute || this.minute - minute >= STEPS) return;
    const missing = Math.min(count, STEP_CAPACITY) - this.countOn(side, minute);
    for (let i = 0; i < missing; i++) this.spawn(sideIndex, minute, false, false);
  }

  setCandles(sideIndex: number, list: StepCandle[]) {
    const side = this.sides[sideIndex];
    if (!side) return;
    for (const c of list) if (c.minute < this.minute) side.prices.set(c.minute, c);
    side.stale = true;
  }

  /** Move the running candle of a trade's minute. */
  private mark(sideIndex: number, time: number, price: number) {
    const side = this.sides[sideIndex];
    const minute = Math.floor(time / 60);
    if (!side || minute < this.minute) return; // closed minutes belong to the pipeline
    const c = side.prices.get(minute);
    if (!c) side.prices.set(minute, { minute, open: price, high: price, low: price, close: price });
    else Object.assign(c, { high: Math.max(c.high, price), low: Math.min(c.low, price), close: price });
    side.stale = true;
  }

  private drawCandles(side: Side) {
    side.candles.clear();
    for (const m of side.prices.keys()) if (this.minute - m >= STEPS) side.prices.delete(m);
    const shown = [...side.prices.values()].filter((c) => c.minute <= this.minute);
    if (shown.length === 0) return;
    const lo = Math.min(...shown.map((c) => c.low));
    const span = Math.max(...shown.map((c) => c.high)) - lo || 1;
    const y = (p: number) => 0.75 + ((p - lo) / span) * 5;
    const { box, edges, plain, ink, wick: thread, line } = this.candleParts;
    for (const c of shown) {
      const z = -(apothem(this.minute - c.minute) + TREAD / 2);
      const body = new THREE.Mesh(box, c.close >= c.open ? plain : ink);
      const h = Math.max(0.05, y(Math.max(c.open, c.close)) - y(Math.min(c.open, c.close)));
      body.scale.set(1.5, h, TREAD * 0.66);
      body.position.set(0, y(Math.min(c.open, c.close)) + h / 2, z);
      body.add(new THREE.LineSegments(edges, line));
      const wick = new THREE.Mesh(box, thread);
      const w = Math.max(0.05, y(c.high) - y(c.low));
      wick.scale.set(0.07, w, 0.07);
      wick.position.set(0, y(c.low) + w / 2, z);
      for (const m of [body, wick]) m.castShadow = m.receiveShadow = true;
      side.candles.add(body, wick);
    }
  }

  private throwTicket(sideIndex: number) {
    const angle = sideIndex * EIGHTH + (Math.random() - 0.5) * EIGHTH * 0.8;
    const r = FLOOR * (0.15 + 0.78 * Math.sqrt(Math.random()));
    const edge = FLOOR + 0.5;
    this.ticketState[this.nextTicket] = {
      x: Math.sin(angle) * r, z: -Math.cos(angle) * r, r: Math.random() * Math.PI, start: this.now(),
      from: new THREE.Vector3(Math.sin(angle) * edge, 1.3, -Math.cos(angle) * edge),
    };
    this.nextTicket = (this.nextTicket + 1) % TICKETS;
  }

  /** When a minute closes, everyone takes one step back. */
  private closeMinute(minute: number) {
    this.minute = minute;
    const t = this.now();
    for (const side of this.sides) {
      side.stale = true; // every candle moves back a step too
      side.busy = true;
      for (const f of side.figures) {
        this.at(f, t, f.from);
        this.place(f, f.to);
        f.leaving = this.minute - f.minute >= STEPS;
        f.start = t + (this.opts.still ? 0 : 0.05 * Math.max(0, STEPS - (this.minute - f.minute)) + Math.abs(f.u) * 0.25);
        f.duration = this.opts.still ? 0 : 0.75;
        f.hop = 0.35;
        f.settled = false;
      }
    }
  }

  // ---- control ---------------------------------------------------------------

  select(sideIndex: number) {
    if (sideIndex < 0) return;
    const current = this.turn(this.now());
    const target = sideIndex * EIGHTH;
    this.turnFrom = current;
    this.turnTo = current + Math.atan2(Math.sin(target - current), Math.cos(target - current));
    this.turnStart = this.opts.still ? -10 : this.now();
    this.selected = sideIndex;
    this.shadowsUntil = this.now() + 1.6;
  }

  setNight(night: boolean) {
    this.sun.intensity = night ? 3.2 : 2.5;
    this.sun.color.set(night ? "#ffe2b0" : "#fff3dc");
    this.sky.intensity = night ? 0.3 : 1.3;
    this.candleParts.wick.color.copy(night ? WHITE : INK);
    this.candleParts.line.color.copy(night ? WHITE : INK);
  }

  point(x: number, y: number) {
    this.pointer.set(x, y);
  }

  /** Which side is under this point (normalised device coordinates)? */
  pick(x: number, y: number) {
    this.ray.setFromCamera(new THREE.Vector2(x, y), this.camera);
    const hit = this.ray.intersectObjects(this.pit.children, true).find((h) => h.object.userData.side !== undefined);
    return hit ? (hit.object.userData.side as number) : -1;
  }

  /** Where a step sits on screen, for labels: 0..1 of the canvas. */
  project(step: number) {
    // From above, the label stands beside the wedge so it doesn't cover the step it names.
    const offset = (1 - this.view.candles) * apothem(step + 1) * TAN;
    const v = new THREE.Vector3(offset, (step + 1) * RISER * (1 - this.view.candles), -(apothem(step) + TREAD / 2)).project(this.camera);
    return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.frame = requestAnimationFrame(loop);
      this.render();
    };
    loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  private gone = false;

  dispose() {
    this.gone = true;
    this.stop();
    for (const side of this.sides) [side.near, side.far].forEach((g) => g.dispose());
    Object.values(this.parts).flat().forEach((g) => g.dispose());
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      if (o instanceof THREE.InstancedMesh) o.dispose();
      for (const m of [o.material].flat() as THREE.Material[]) {
        (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      }
    });
    this.renderer.dispose();
  }

  // ---- frame -----------------------------------------------------------------

  private now() {
    return performance.now() / 1000;
  }

  private turn(t: number) {
    const k = Math.min(1, Math.max(0, (t - this.turnStart) / 1.4));
    return this.turnFrom + (this.turnTo - this.turnFrom) * easeOut(k);
  }

  private at(f: Figure, t: number, out: THREE.Vector3) {
    const k = f.duration === 0 ? 1 : Math.min(1, Math.max(0, (t - f.start) / f.duration));
    out.lerpVectors(f.from, f.to, easeOut(k));
    out.y += Math.sin(k * Math.PI) * f.hop;
    return k;
  }

  private dummy = new THREE.Object3D();
  private hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  private updateCrowd(side: Side, t: number) {
    if (!side.busy) return;
    const before = side.figures.length;
    side.figures = side.figures.filter((f) => !(f.leaving && f.settled));
    const removed = side.figures.length !== before;
    let [first, last] = [Infinity, -1];
    side.busy = false;
    side.figures.forEach((f, i) => {
      if (f.settled && !removed) return;
      const k = this.at(f, t, this.dummy.position);
      const appear = f.duration > 0 && f.hop === 0 ? Math.min(1, k * 3) : 1;
      this.dummy.scale.setScalar(f.size * (f.leaving ? 1 - k : appear) || 0.0001);
      this.dummy.rotation.set(0, f.turn, 0);
      this.dummy.updateMatrix();
      for (const m of [side.bodies, side.heads, side.feet]) m.setMatrixAt(i, this.dummy.matrix);
      side.arms.forEach((m, k) => m.setMatrixAt(i, f.arm === k ? this.dummy.matrix : this.hidden));
      f.settled = k >= 1;
      if (!f.settled || f.leaving) side.busy = true;
      first = Math.min(first, i);
      last = i;
    });
    this.shadowsDue = true;
    for (const m of [side.bodies, side.heads, side.feet, ...side.arms]) {
      m.count = side.figures.length;
      if (last < 0) continue;
      m.instanceMatrix.addUpdateRange(first * 16, (last - first + 1) * 16); // only the figures that moved
      m.instanceMatrix.needsUpdate = true;
    }
  }

  private shadowsDue = true;
  private shadowsAt = -1;
  /** Until then the model itself is moving, so its shadows follow every frame. */
  private shadowsUntil = Infinity;
  private shape = "";

  /** Shadows are half the drawing, so they're only redrawn when something that casts one has moved. */
  private castShadows(t: number, close: boolean) {
    const { candles, isolate } = this.view;
    const shape = `${candles}|${isolate}|${close}`;
    if (shape !== this.shape) this.shadowsUntil = t + 0.1;
    this.shape = shape;
    if (t > this.shadowsUntil && !(this.shadowsDue && t - this.shadowsAt > 0.1)) return;
    this.renderer.shadowMap.needsUpdate = true;
    this.shadowsDue = false;
    this.shadowsAt = t;
  }

  private lastFrame = 0;
  private slow = 0;

  /** A device that can't keep up gets fewer pixels rather than fewer frames. */
  private keepPace(t: number) {
    const ms = (t - this.lastFrame) * 1000;
    this.lastFrame = t;
    if (ms > 200) return; // just started, or the tab was away
    this.slow = this.slow * 0.96 + ms * 0.04;
    const ratio = this.renderer.getPixelRatio();
    if (this.slow < 21 || ratio <= 1) return;
    this.renderer.setPixelRatio(Math.max(1, ratio - 0.25));
    this.slow = 12; // judge the new size afresh
  }

  private updateTickets(t: number) {
    this.tickets.count = this.ticketState.length;
    this.ticketState.forEach((s, i) => {
      const k = this.opts.still ? 1 : Math.min(1, (t - s.start) / 1.6);
      if (k >= 1 && t - s.start > 2) return;
      const e = easeOut(k);
      this.dummy.position.set(s.from.x + (s.x - s.from.x) * e, 0.05 + i * 0.00004 + (1 - k) ** 2 * 1.4, s.from.z + (s.z - s.from.z) * e);
      this.dummy.rotation.set(-Math.PI / 2 + Math.sin(k * 9) * (1 - k), 0, s.r + (1 - k) * 5);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.tickets.setMatrixAt(i, this.dummy.matrix);
      this.tickets.instanceMatrix.needsUpdate = true;
    });
  }

  render() {
    const t = this.now();
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== this.minute) this.closeMinute(minute);

    const v = this.view;
    const narrow = Math.max(1, 1.1 / Math.max(0.35, this.camera.aspect));
    const reach = v.distance * (1 + (narrow - 1) * v.fit);
    const close = reach < 26; // faces, badges and shoes only where they can be seen
    this.wind.value = this.opts.still ? 0 : t;
    this.crowd.value = Math.max(0.0001, 1 - v.candles * 1.4);
    this.pit.rotation.y = this.turn(t);

    this.sides.forEach((side, i) => {
      this.updateCrowd(side, t);
      // The shrinking happens on the GPU, so the shadows have to be told.
      const crowd = v.candles < 0.4;
      side.bodies.geometry = close ? side.near : side.far;
      side.bodies.castShadow = side.heads.castShadow = crowd;
      for (const m of side.arms) m.castShadow = crowd;
      side.heads.visible = side.feet.visible = side.arms[0].visible = close && crowd;
      const chosen = i === this.selected;
      side.group.position.y = chosen ? 0 : -v.isolate * (STEPS * RISER + 1);
      side.steps.scale.y = chosen ? 1 - v.candles * 0.93 : 1;
      side.rim.position.y = chosen ? -v.candles * (STEPS * RISER + 1) : 0;
      side.candles.visible = chosen && v.candles > 0.01;
      if (side.candles.visible && side.stale && t - side.drawnAt > 0.25) {
        this.drawCandles(side);
        this.shadowsDue = true;
        side.stale = false;
        side.drawnAt = t;
      }
      side.candles.scale.y = Math.max(0.0001, v.candles);
    });
    this.updateTickets(t);
    this.floor.position.y = this.tickets.position.y = -v.isolate * 0.6;
    this.floor.visible = this.tickets.visible = v.isolate < 0.99;

    this.lean.lerp(this.pointer, 0.06);
    const az = v.azimuth + (this.opts.still ? 0 : this.lean.x * 0.09);
    const el = Math.min(Math.PI / 2 - 0.001, v.elevation + (this.opts.still ? 0 : this.lean.y * 0.04));
    this.camera.position.set(
      v.x + Math.sin(az) * Math.cos(el) * reach,
      v.y + Math.sin(el) * reach,
      v.z + Math.cos(az) * Math.cos(el) * reach,
    );
    this.camera.lookAt(v.x, v.y, v.z);
    if (this.camera.fov !== v.fov) {
      this.camera.fov = v.fov;
      this.camera.updateProjectionMatrix();
    }
    this.keepPace(t);
    this.castShadows(t, close);
    this.renderer.render(this.scene, this.camera);
    this.onFrame?.();
  }
}
