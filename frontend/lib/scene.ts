/** Everything drawn in 3D: the opening chart, the week, and the coins. Pages load this file on demand. */
import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { GLYPHS } from "./glyphs";

type Bar = { open: number; high: number; low: number; close: number; trades: number };
type Point = { x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };
type Key = { at: THREE.Vector3; dir: THREE.Vector3; tall: number; fov: number };

const MAX = 90;
const WHITE = new THREE.Color("#ffffff");
const CHROME = new THREE.Color("#5a626d");
const UP = new THREE.Color("#21c98b");
const DOWN = new THREE.Color("#ff4d57");
const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * x * (x * (x * 6 - 15) + 10); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function makeStudio() {
  // A black studio with a few narrow lights, and one in the coin's colour behind.
  const studio = new THREE.Scene();
  const box = (color: string, power: number, size: [number, number], at: [number, number, number]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(...at);
    m.lookAt(0, 0, 0);
    studio.add(m);
    return m;
  };
  studio.background = new THREE.Color("#040507");
  box("#ffffff", 5, [20, 3], [0, 10, 2]);
  for (const [deg, power, wide, tall, y] of [[-70, 1.6, 1.2, 14, 0], [-47, 7, 0.9, 16, 0], [-30, 0.7, 4, 9, 2], [-8, 3.2, 0.7, 16, 0], [22, 0.5, 5, 8, 3]]) {
    const a = (deg * Math.PI) / 180;
    box("#f4f7ff", power, [wide, tall], [Math.sin(a) * 11, y, Math.cos(a) * 11]);
  }
  const wall = box("#f7931a", 6, [4.5, 14], [10, 0, -5]);
  return { studio, wall };
}

function makeMetal() {
  // Rounded on the upright edges only, so stretching a candle keeps its corners.
  const r = 0.1, s = 0.33;
  const shape = new THREE.Shape();
  shape.moveTo(-s + r, -s); shape.lineTo(s - r, -s); shape.quadraticCurveTo(s, -s, s, -s + r);
  shape.lineTo(s, s - r); shape.quadraticCurveTo(s, s, s - r, s); shape.lineTo(-s + r, s);
  shape.quadraticCurveTo(-s, s, -s, s - r); shape.lineTo(-s, -s + r); shape.quadraticCurveTo(-s, -s, -s + r, -s);
  const body = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 5 });
  body.translate(0, 0, -0.5); body.rotateX(-Math.PI / 2);
  const flatness = { value: 0 };
  const metal = new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.17, envMapIntensity: 1.15 });
  metal.onBeforeCompile = (sh) => {
      sh.uniforms.uFlat = flatness;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vPart;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvPart = position;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vPart;\nuniform float uFlat;")
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(vPart * vec3(1.15, 0.55, 1.15), 0.0)).xyz * (1.0 - uFlat));")
        .replace("#include <tonemapping_fragment>", "#include <tonemapping_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, vColor.rgb, uFlat);");
  };
  return { body, metal, flatness };
}

export type Stage = ReturnType<typeof createStage>;
export type Week = ReturnType<typeof createWeek>;
export type CoinModel = ReturnType<typeof createCoin>;

/** The chart in 3D. Same candles and the same price scale as the flat chart it turns into. */
export function createStage(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor("#08090b");
  const scene = new THREE.Scene();
  const fog = new THREE.Fog("#08090b", 10, 80);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 6000);

  const { studio, wall } = makeStudio();
  const pmrem = new THREE.PMREMGenerator(renderer);
  let env: THREE.WebGLRenderTarget | null = null;
  const relight = () => { const next = pmrem.fromScene(studio, 0.015); env?.dispose(); env = next; scene.environment = next.texture; };

  const { body, metal, flatness } = makeMetal();
  const candles = new THREE.InstancedMesh(body, metal, MAX * 2);
  candles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  candles.setColorAt(0, WHITE);
  candles.frustumCulled = false;
  scene.add(candles);
  const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), col = new THREE.Color();
  const lightTo = new THREE.Color("#f7931a"), lightNow = new THREE.Color("#f7931a"), gold = new THREE.Color();
  let W = 1, H = 1, mid = 0, span = 0, peak = 0, rising = 0;
  relight();

  const put = (i: number, x: number, lo: number, hi: number, thick: number, color: THREE.Color) => {
    m4.compose(v.set(x, (lo + hi) / 2, 0), q, sc.set(thick, Math.max(0.05, hi - lo), thick));
    candles.setMatrixAt(i, m4);
    candles.setColorAt(i, color);
  };

  return {
    resize(w: number, h: number) {
      W = w; H = h;
      renderer.setPixelRatio(Math.min(devicePixelRatio, w < 700 ? 1.75 : 1.6));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
    },
    light(color: string) {
      lightTo.set(color);
      (wall.material as THREE.MeshBasicMaterial).color.set(color).multiplyScalar(6);
      relight();
    },
    /** p: 0 the hero, 0.5 the newest candle, 1 face on and lined up with `rect`. Returns where the newest candle is on screen. */
    draw(bars: Bar[], lo: number, hi: number, rect: Rect, p: number, mx: number, my: number, slide: number) {
      const n = Math.min(MAX, bars.length);
      const phone = W < 700;
      const flat = smooth((p - 0.55) / 0.42);
      const near = smooth(p / 0.45);
      const tall = (n * rect.h) / rect.w;
      // In the opening the latest half hour always fills the same height, so the chart never runs into the headline.
      const recent = bars.slice(-26).filter((b) => b.trades);
      const top0 = Math.max(...recent.map((b) => b.high)), low0 = Math.min(...recent.map((b) => b.low));
      const centre = (top0 + low0) / 4 + bars[bars.length - 1].close / 2; // half way to the newest candle, which is nearest and largest
      const jump = Math.abs(mid - centre) > (top0 - low0) * 3;
      mid += (centre - mid) * (jump ? 1 : 0.05);
      span += (Math.max(top0 - low0, top0 * 1e-5) - span) * (jump ? 1 : 0.05);
      gold.copy(lightNow).lerp(WHITE, 0.3);
      const y = (price: number) => mix(((price - mid) / span) * (phone ? 5 : 3.9), ((price - lo) / (hi - lo)) * tall, flat);
      for (let i = 0; i < n; i++) {
        const b = bars[bars.length - n + i];
        const x = i - (n - 1) / 2 + slide;
        const up = b.close >= b.open;
        if (i === n - 1) { rising += ((up ? 1 : 0) - rising) * (jump ? 1 : 0.1); col.copy(CHROME).lerp(gold, rising).lerp(up ? UP : DOWN, flat); } // turns over gently while its minute is still going
        else col.copy(up ? gold : CHROME).lerp(up ? UP : DOWN, flat);
        if (!b.trades) { put(i, 0, -900, -900, 0.001, CHROME); put(MAX + i, 0, -900, -900, 0.001, CHROME); continue; } // before the pipeline started
        put(i, x, y(Math.min(b.open, b.close)), y(Math.max(b.open, b.close)), 1, col);
        put(MAX + i, x, y(b.low), y(b.high), 0.13, col);
      }
      for (let i = n; i < MAX; i++) { put(i, 0, -900, -900, 0.001, CHROME); put(MAX + i, 0, -900, -900, 0.001, CHROME); }
      candles.instanceMatrix.needsUpdate = true;
      candles.instanceColor!.needsUpdate = true;
      flatness.value = flat;

      const last = bars[bars.length - 1];
      const L = (n - 1) / 2;
      peak += ((last.open + last.close) / 2 - peak) * (jump ? 1 : 0.06);
      const top = y(peak);
      const a: Key = phone
        ? { at: new THREE.Vector3(L - 1.9, -2.7, 0), dir: new THREE.Vector3(0.7, 0.1, 0.72), tall: 13, fov: 46 }
        : { at: new THREE.Vector3(L - 4.7, -1.5, 0), dir: new THREE.Vector3(0.74, 0.05, 0.6), tall: 9.2, fov: 48 };
      const b: Key = phone
        ? { at: new THREE.Vector3(L - 0.3, top - 1.5, 0), dir: new THREE.Vector3(0.5, 0.14, 0.86), tall: 9, fov: 34 }
        : { at: new THREE.Vector3(L + 1.35, top - 0.1, 0), dir: new THREE.Vector3(0.5, 0.1, 0.86), tall: 4.8, fov: 34 };
      const px = rect.w / n; // screen pixels to one candle
      const z: Key = {
        at: new THREE.Vector3((W / 2 - rect.x - rect.w / 2) / px, tall / 2 - (H / 2 - rect.y - rect.h / 2) / px, 0.33),
        dir: new THREE.Vector3(0, 0, 1), tall: H / px, fov: 5,
      };
      const at = a.at.clone().lerp(b.at, near).lerp(z.at, flat);
      const dir = a.dir.clone().normalize().lerp(b.dir.clone().normalize(), near).lerp(z.dir, flat);
      dir.x += mx * 0.07 * (1 - flat);
      dir.y += my * 0.04 * (1 - flat);
      dir.normalize();
      const view = Math.exp(mix(mix(Math.log(a.tall), Math.log(b.tall), near), Math.log(z.tall), flat));
      const fov = mix(mix(a.fov, b.fov, near), z.fov, flat);
      const d = view / 2 / Math.tan((fov * Math.PI) / 360);
      camera.fov = fov;
      camera.position.copy(at).addScaledVector(dir, d);
      camera.lookAt(at);
      camera.near = Math.max(0.5, d - 120);
      camera.far = d + 400;
      camera.updateProjectionMatrix();
      fog.near = d + 5;
      fog.far = d + mix(phone ? 26 : 34, 400, flat);

      lightNow.lerp(lightTo, 0.06);
      renderer.render(scene, camera);
      v.set(L + slide, y(last.high), 0).project(camera);
      return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
    },
    dispose() {
      env?.dispose(); pmrem.dispose(); body.dispose(); metal.dispose(); renderer.dispose();
    },
  };
}

/**
 * The week as 168 metal bars, one for each hour. Height starts at zero, so twice as tall means twice the movement.
 * On a phone the week is turned so the hours run away from you.
 */
export function createWeek(canvas: HTMLCanvasElement, values: number[][], labels: number[]) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor("#08090b");
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 1, 400);
  const { studio } = makeStudio();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(studio, 0.02);
  scene.environment = env.texture;
  const { body, metal } = makeMetal();
  metal.envMapIntensity = 1.3; metal.metalness = 0.62; metal.roughness = 0.34;
  const lamp = (color: string, power: number, x: number, y: number, z: number) => { const l = new THREE.DirectionalLight(color, power); l.position.set(x, y, z); scene.add(l); };
  lamp("#fff4e2", 5.2, -7, 12, -3);
  lamp("#dfe8ff", 1.6, 6, 5, 12);
  const mesh = new THREE.InstancedMesh(body, metal, 168);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, WHITE);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), col = new THREE.Color();
  const quiet = new THREE.Color("#3f4855"), loud = new THREE.Color("#ff9a2e"), now = new THREE.Color("#ffffff").multiplyScalar(1.6), ray = new THREE.Raycaster(), at = new THREE.Vector2();
  let W = 1, H = 1, tall = false;
  const spot = (d: number, h: number) => (tall ? { x: (d - 3) * 1.75, z: h - 11.5 } : { x: h - 11.5, z: (d - 3) * 1.25 });
  const toScreen = (x: number, y: number, z: number) => { v.set(x, y, z).project(camera); return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H }; };
  return {
    resize(w: number, h: number) {
      W = w; H = h; tall = w < 700;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
    },
    /** grow: 0 flat, 1 full height. */
    draw(grow: number, current: number, picked: number, mx: number) {
      for (let k = 0; k < 168; k++) {
        const d = Math.floor(k / 24), h = k % 24, value = values[d][h], p = spot(d, h);
        const g = smooth(grow * 2.2 - (h / 23) * 0.9 - (d / 6) * 0.3);
        const height = Math.max(0.02, value * 2.1 * g);
        m4.compose(v.set(p.x, height / 2, p.z), q, sc.set(tall ? 2 : 1.22, height, tall ? 1.15 : 1.3));
        mesh.setMatrixAt(k, m4);
        col.copy(quiet).lerp(loud, smooth((value - 0.95) / 0.75));
        if (k === current) col.copy(now);
        if (k === picked) col.lerp(WHITE, 0.6);
        mesh.setColorAt(k, col);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      mesh.computeBoundingSphere();
      const turn = (tall ? 0.1 : -0.3) + mx * 0.1;
      v.set(Math.sin(turn), tall ? 1.15 : 0.62, Math.cos(turn)).normalize();
      const across = tall ? 18.5 : 28.5;
      const dist = Math.max(across / camera.aspect, tall ? 25 : 13.5) / 2 / Math.tan((24 * Math.PI) / 360);
      camera.position.copy(v).multiplyScalar(dist);
      camera.position.y += 0.6;
      camera.position.x -= tall ? 1.1 : 0.5;
      camera.lookAt(tall ? -1.1 : -0.5, tall ? 0.2 : 0.8, 0);
      camera.near = dist - 30; camera.far = dist + 40;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      renderer.render(scene, camera);
      const hours: Point[] = labels.map((h) => (tall ? toScreen(-6.6, 0, h - 11.5) : toScreen(h - 11.5, 0, 5)));
      const days: Point[] = [0, 1, 2, 3, 4, 5, 6].map((d) => (tall ? toScreen((d - 3) * 1.75, 0, 13) : toScreen(-12.7, 0, (d - 3) * 1.25)));
      const top = (k: number) => { const p = spot(Math.floor(k / 24), k % 24); return toScreen(p.x, values[Math.floor(k / 24)][k % 24] * 2.1, p.z); };
      return { hours, days, now: top(current), picked: picked >= 0 ? top(picked) : null };
    },
    pick(x: number, y: number) {
      ray.setFromCamera(at.set((x / W) * 2 - 1, 1 - (y / H) * 2), camera);
      return ray.intersectObject(mesh)[0]?.instanceId ?? -1;
    },
    dispose() { env.dispose(); pmrem.dispose(); body.dispose(); metal.dispose(); renderer.dispose(); },
  };
}

/** Bends the light slightly across the whole face, as on a struck coin. `lines` adds fine turned grooves. */
function domed(m: THREE.MeshStandardMaterial, bend: number, lines = 0) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vPart;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvPart = position;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPart;\nuniform mat3 normalMatrix;")
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\nfloat rr = length(vPart.xy) + 1e-4;\nnormal = normalize(normal + normalMatrix * vec3(vPart.xy * ${bend.toFixed(3)} + vPart.xy / rr * sin(rr * 330.0) * ${lines.toFixed(3)}, 0.0));`);
  };
  m.customProgramCacheKey = () => `${bend}/${lines}`;
  return m;
}

export function createCoin(canvas: HTMLCanvasElement, symbol: string, color: string) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor("#08090b");
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 0.5, 40);
  const { studio, wall } = makeStudio();
  (wall.material as THREE.MeshBasicMaterial).color.set(color).multiplyScalar(5);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(studio, 0.02);
  scene.environment = env.texture;
  const lamp = new THREE.DirectionalLight("#fff6ea", 2.2);
  lamp.position.set(-3, 5, 6);
  scene.add(lamp);

  const dark = domed(new THREE.MeshStandardMaterial({ color: "#2a2e36", metalness: 0.95, roughness: 0.36, envMapIntensity: 1.5 }), 0.5, 0.05);
  const bright = domed(new THREE.MeshStandardMaterial({ color: new THREE.Color(color).lerp(WHITE, 0.1), metalness: 0.88, roughness: 0.24, envMapIntensity: 1.7 }), 0.55);
  const coin = new THREE.Group();
  const made: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[]) => { made.push(g); coin.add(new THREE.Mesh(g, m)); };
  // A milled edge: 120 small teeth.
  const edge = (r: number) => Array.from({ length: 960 }, (_, i) => { const a = (i / 960) * Math.PI * 2, q = r + Math.max(-0.6, Math.min(0.6, Math.sin(a * 120))) * 0.012; return new THREE.Vector2(Math.cos(a) * q, Math.sin(a) * q); });
  const ring = (outer: number, inner: number, tall: number, bevel: number, milled = false) => {
    const s = new THREE.Shape();
    if (milled) s.setFromPoints(edge(outer)); else s.absarc(0, 0, outer, 0, Math.PI * 2);
    const hole = new THREE.Path(); hole.absarc(0, 0, inner, 0, Math.PI * 2, true); s.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(s, { depth: tall, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 120 });
    g.translate(0, 0, -tall / 2);
    add(g, bright);
  };
  const face = new THREE.CylinderGeometry(0.9, 0.9, 0.15, 120); face.rotateX(Math.PI / 2);
  add(face, dark);
  ring(0.985, 0.875, 0.2, 0.016, true);
  ring(0.8, 0.785, 0.16, 0.006);
  // The symbol, raised on both sides. Fainter parts of the drawing sit lower.
  const k = 0.7 / 16;
  const family = getComputedStyle(document.body).fontFamily;
  let letters: THREE.Texture[] = [];
  if (!GLYPHS[symbol]) {
    const draw = (paint: (g: CanvasRenderingContext2D) => void) => { const c = document.createElement("canvas"); c.width = c.height = 1024; const g = c.getContext("2d")!; paint(g); const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t; };
    const write = (g: CanvasRenderingContext2D, back: string, ink: string, blur: number) => {
      g.fillStyle = back; g.fillRect(0, 0, 1024, 1024);
      g.font = `700 400px ${family}`;
      const lines = symbol.split("_");
      const px = Math.min(430 / lines.length ** 0.6, (400 * 690) / Math.max(...lines.map((l) => g.measureText(l).width)));
      g.font = `700 ${px}px ${family}`;
      g.textAlign = "center"; g.textBaseline = "alphabetic"; g.fillStyle = ink; g.filter = blur ? `blur(${blur}px)` : "none";
      lines.forEach((l, i) => g.fillText(l, 512, 512 + px * (0.35 + (i - (lines.length - 1) / 2) * 0.95)));
    };
    const paint = draw((g) => write(g, "#2a2e36", "#" + bright.color.clone().lerp(new THREE.Color("#fff"), 0.25).getHexString(), 0));
    paint.colorSpace = THREE.SRGBColorSpace;
    const relief = draw((g) => write(g, "#000", "#fff", 5));
    letters = [paint, relief];
    dark.color.set("#fff"); dark.map = paint; dark.bumpMap = relief; dark.bumpScale = 14; dark.roughness = 0.3;
    face.dispose(); coin.clear(); made.length = 0;
    ring(0.985, 0.875, 0.2, 0.016, true);
    ring(0.8, 0.785, 0.16, 0.006);
    const front = new THREE.CircleGeometry(0.9, 120); front.translate(0, 0, 0.075);
    const back = front.clone(); back.rotateY(Math.PI);
    add(front, dark); add(back, dark);
  }
  for (const [d, opacity] of GLYPHS[symbol] ?? []) {
    const { paths } = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"/></svg>`);
    const shapes = paths.flatMap((p) => p.toShapes());
    const tall = 0.5 + opacity * 1.1;
    const g = new THREE.ExtrudeGeometry(shapes, { depth: tall, bevelSize: 0.1, bevelOffset: -0.1, bevelThickness: 0.22, bevelSegments: 3, curveSegments: 14 });
    g.translate(-16, -16, 0); g.scale(k, k, k); g.rotateX(Math.PI); g.translate(0, 0, 0.075 + tall * k);
    add(g, bright);
    const back = g.clone(); back.rotateY(Math.PI);
    add(back, bright);
  }
  scene.add(coin);
  return {
    resize(w: number, h: number) {
      renderer.setPixelRatio(Math.min(devicePixelRatio, w < 700 ? 2 : 1.6));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.position.z = (w < 700 ? 2.2 : 2.5) / Math.min(1, w / h) / 2 / Math.tan((12 * Math.PI) / 180);
      camera.updateProjectionMatrix();
    },
    draw(spin: number, tilt: number) { coin.rotation.set(tilt, spin, 0); renderer.render(scene, camera); },
    dispose() { env.dispose(); pmrem.dispose(); made.forEach((g) => g.dispose()); letters.forEach((t) => t.dispose()); dark.dispose(); bright.dispose(); renderer.dispose(); },
  };
}
