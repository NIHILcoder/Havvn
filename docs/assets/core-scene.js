import * as THREE from "./vendor/three-0.180.0/three.module.min.js";

// Coordinates are local to the square plates. +Z points out of the lid.
const width = 4;
const view = 7.2;
const aspect = 1.7;

function texture(size, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  draw(ctx, size);
  const map = new THREE.CanvasTexture(canvas);
  map.anisotropy = 4;
  return map;
}

function lid(ctx, size) {
  const metal = ctx.createLinearGradient(0, 0, size, size);
  metal.addColorStop(0, "#797b83");
  metal.addColorStop(0.24, "#37383e");
  metal.addColorStop(0.54, "#1c1e24");
  metal.addColorStop(0.9, "#101015");
  metal.addColorStop(1, "#333338");
  ctx.fillStyle = metal;
  ctx.fillRect(0, 0, size, size);
  // Fine machined lip and recessed inlay.
  for (const [inset, color, weight] of [
    [6, "#eef4ff55", 3],
    [24, "#030408", 6],
    [28, "#ffffff40", 2],
    [47, "#c2c6d328", 2],
  ]) {
    ctx.beginPath();
    ctx.roundRect(
      inset,
      inset,
      size - 2 * inset,
      size - 2 * inset,
      82 - inset * 0.76,
    );
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
  ctx.translate(size / 2, size / 2);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = "#050509";
    ctx.beginPath();
    ctx.arc(429, 429, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#a5a9b0";
    ctx.stroke();
    ctx.fillStyle = "#34353b";
    ctx.fillRect(419, 426, 20, 6);
    for (let j = 0; j < 13; j++) {
      ctx.fillStyle = j === 6 ? "#ff752e" : "#c0c5d160";
      ctx.fillRect(-90 + j * 15, 431, 3, j === 6 ? 21 : 11);
    }
  }
  // The Havvn fold, aligned with the diagonal of the plate.
  ctx.rotate(-Math.PI / 4);
  ctx.scale(1.71, 1.95);
  ctx.translate(-256, -155);
  const mark = new Path2D(
    "M6 6 217 148 224 162 256 128 288 162 295 148 506 6 367 223 369 232 331 290 256 205 181 290 143 232 145 223Z",
  );
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#09090b";
  ctx.lineWidth = 12;
  ctx.stroke(mark);
  const enamel = ctx.createLinearGradient(0, 0, 0, 290);
  enamel.addColorStop(0, "#fff5cc");
  enamel.addColorStop(0.42, "#ff9b43");
  enamel.addColorStop(0.68, "#ff5200");
  enamel.addColorStop(1, "#ff8c30");
  ctx.fillStyle = enamel;
  ctx.shadowColor = "#ff4900";
  for (const radius of [92, 40, 15, 5]) {
    ctx.shadowBlur = radius;
    ctx.fill(mark);
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#ffdc8655";
  ctx.fill(
    new Path2D("M6 6 217 148 224 162 145 223ZM506 6 367 223 288 162 295 148Z"),
  );
  ctx.fillStyle = "#d9380050";
  ctx.fill(new Path2D("M143 232 256 186 369 232 331 290 256 205 181 290Z"));
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "#ffce86";
  ctx.stroke(mark);
}

// One surface shader for the milled graphite, exposed copper and light guides.
// Work in display colors so the etched canvas and edge lights share a palette.
const vertex = `
  varying vec3 vLocal, vNormal, vWorld;
  void main() {
    vLocal = position;
    vNormal = normalMatrix * normal;
    vWorld = (modelMatrix * vec4(position,1.)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`;
const surface = `
  uniform sampler2D face;
  uniform float kind, time, halfWidth, halfDepth;
  varying vec3 vLocal, vNormal, vWorld;
  float shine(float x, float falloff) { return exp(-abs(x)*falloff); }
  void main() {
    vec3 n = normalize(vNormal);
    vec2 p = vLocal.xy;
    float z = vLocal.z / halfDepth;
    float edge = max(abs(p.x),abs(p.y));
    float bevel = smoothstep(.5,.96,abs(z));
    float x = vWorld.x;
    float sweep = .33*sin(time*.8);
    float studio = .12 + .45*shine(n.x+.48+sweep*.2,7.)
      + .8*shine(n.x-.16,14.) + .42*shine(x+2.-sweep,4.)
      + .55*shine(x-.7+sweep,8.);
    float grain = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))-.5;
    vec3 fire = vec3(1.,.26,.025);
    vec3 color = vec3(.08,.084,.103) + studio*.19 + bevel*(studio+.12)*.62;
    if (kind == 2. && z > .99) {
      // Etched cells in the diffuser catch light around the perimeter.
      float d = halfWidth-edge;
      float grid = max(abs(sin(p.x*45.)),abs(sin(p.y*45.)));
      float power = .45+.32*cos(time*1.65-d*8.);
      color = vec3(.67,.095,.01) + vec3(.72,.18,.02)*power;
      color += vec3(.97,.54,.15)*(shine(d-.083,21.)+grid*grid*.28);
    } else if (kind == 2.) {
      // Multiple internal reflections along the amber glass edge.
      float light = .55+.47*sin(time*1.6+x*3.)+.5*studio;
      color = vec3(.82,.115,.008) + light*vec3(.39,.21,.03);
      color += vec3(.95,.83,.44)*(shine(z-.6,9.)+shine(z+.7,13.)+studio*.38);
      color += .25*pow(abs(sin(x*48.)),9.)*vec3(1.,.63,.19);
    } else if (kind == 3.) {
      color = vec3(1.,.48,.085) + vec3(.18,.48,.42)*studio;
    } else if (z > .99) {
      if(kind == 1.) {
        color = texture2D(face, p/4.+.5).rgb;
        color += .11*shine(x+vWorld.y*.5-1.6*sweep+1.3,1.8);
      } else {
        float d = halfWidth-edge;
        float along = abs(p.x)>abs(p.y) ? p.y : p.x;
        float contact = step(.36,fract(along*9.))*step(.15,d)*step(d,.32);
        float track = step(.78,fract(d*14.))*step(.38,d);
        color = vec3(.10,.07,.07) + fire*(.48*shine(d-.38,3.)+.2);
        color += vec3(.98,.48,.13)*(contact+.42*track+1.6*shine(d-.083,72.));
      }
    } else {
      float u = abs(p.x)>abs(p.y) ? p.y : p.x;
      // Milled side vents and the three status lights.
      if(abs(z)<.42 && abs(u)<1.46) {
        if(u<-.74 && kind==1.) {
          vec2 offset = vec2((fract(u*6.)-.5)*2., z*5.);
          color += vec3(1.5,.56,.11)*shine(length(offset),1.2);
        } else {
          float slot = fract(u*10.);
          color *= .2+.85*smoothstep(.35,.52,slot);
        }
      }
      color += fire * (kind==1. ? pow(max(0.,-z),2.) : pow(max(0.,z),2.))*.65;
    }
    gl_FragColor = vec4(color+grain*.035,1.);
  }`;

function device(time) {
  const top = texture(1024, lid);
  const stack = new THREE.Group();
  const plates = [];
  function layer(height) {
    const group = new THREE.Group();
    group.position.z = height;
    stack.add(group);
    plates.push({ group, height });
    return group;
  }
  function slab(group, kind, size, depth, offset = 0) {
    const half = size / 2,
      radius = 0.32;
    const inset = half - radius;
    const bevel = Math.min(0.058, depth * 0.22);
    const outline = new THREE.Shape();
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2;
      outline.absarc(
        i === 0 || i === 3 ? inset : -inset,
        i < 2 ? inset : -inset,
        radius - bevel,
        angle,
        angle + Math.PI / 2,
      );
    }
    outline.closePath();
    const geometry = new THREE.ExtrudeGeometry(outline, {
      depth: depth - 2 * bevel,
      bevelSegments: 3,
      bevelSize: bevel,
      bevelThickness: bevel,
      curveSegments: 12,
    });
    geometry.center();
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: surface,
      uniforms: {
        time,
        kind: { value: kind },
        face: { value: top },
        halfWidth: { value: half },
        halfDepth: { value: depth / 2 },
      },
    });
    const plate = new THREE.Mesh(geometry, material);
    plate.position.z = offset;
    group.add(plate);
  }
  const cover = layer(0.84);
  slab(cover, 1, width, 0.46);
  slab(cover, 3, 3.83, 0.038, -0.244);
  slab(cover, 0, 3.78, 0.09, -0.308);
  const glass = layer(0.05);
  slab(glass, 2, 3.92, 0.28);
  slab(glass, 3, 3.98, 0.042, 0.08);
  slab(glass, 0, 3.78, 0.096, -0.18);
  const base = layer(-0.75);
  slab(base, 0, width, 0.4);
  slab(base, 3, 3.92, 0.042, -0.205);
  slab(base, 0, 3.78, 0.105, -0.23);
  return { stack, plates, top };
}

// The same polylines feed the circuit board texture and its moving packets.
function network(time) {
  const traces = [];
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const map = texture(1536, (ctx, size) => {
    ctx.translate(size / 2, size / 2);
    ctx.scale(size / 18, -size / 18);
    const wash = ctx.createRadialGradient(0, 0, 1.3, 0, 0, 6.6);
    wash.addColorStop(0, "#882000");
    wash.addColorStop(0.4, "#280c01");
    wash.addColorStop(1, "#000000");
    ctx.fillStyle = wash;
    ctx.fillRect(-9, -9, 18, 18);
    for (let i = 0; i < 4; i++) {
      const side = (i * Math.PI) / 2;
      for (let j = 0; j < 20; j++) {
        const y = (j - 9.5) * 0.24;
        const bend = 2.4 + random() * 1.7;
        const shift = Math.sign(y) * (0.4 + random() * 1.7);
        const end =
          random() < 0.45 ? bend + Math.abs(shift) + random() * 1.6 : 9;
        const path = [
          [1, y],
          [bend, y],
          [bend + Math.abs(shift), y + shift],
          [end, y + shift],
        ].map(
          ([a, b]) =>
            new THREE.Vector3(
              a * Math.cos(side) - b * Math.sin(side),
              a * Math.sin(side) + b * Math.cos(side),
              0,
            ),
        );
        const active = random() < 0.36;
        if (active) traces.push(path);
        ctx.beginPath();
        path.forEach(({ x, y }) => ctx.lineTo(x, y));
        ctx.lineWidth = active ? 0.014 : 0.011;
        ctx.strokeStyle = active ? "#9d3915" : "#382e2b";
        ctx.stroke();
        const tip = path[3];
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 0.044, 0, 2 * Math.PI);
        ctx.fillStyle = active ? "#ff8630" : "#80442e";
        ctx.fill();
      }
    }
    for (let i = 0; i < 2400; i++) {
      ctx.fillStyle = random() < 0.09 ? "#ff7532" : "#c19a7b80";
      const r = 0.008 + random() * 0.024;
      ctx.fillRect(random() * 16 - 8, random() * 16 - 8, r, r);
    }
  });
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 18),
    new THREE.MeshBasicMaterial({
      map,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  map.colorSpace = THREE.SRGBColorSpace;
  board.rotation.set(-0.98, 0, -0.64);
  board.position.set(0, -0.37, -11);
  // Keep the trails behind every plate, even when the lid is lifted.
  board.renderOrder = -2;
  const positions = [],
    phases = [];
  traces.forEach((path, index) => {
    const start = random();
    for (let j = 0; j <= 96; j++) {
      const p = j / 96;
      const segment = Math.min(2, Math.floor(p * 3));
      const point = path[segment]
        .clone()
        .lerp(path[segment + 1], p * 3 - segment);
      positions.push(point.x, point.y, 0);
      phases.push(start + (index % 2 ? p : 1 - p), 0.19 + 0.03 * (index % 5));
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("phase", new THREE.Float32BufferAttribute(phases, 2));
  const packets = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { time },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
      uniform float time;
      attribute vec2 phase;
      varying float glow;
      void main(){
        glow = exp(-fract(time*phase.y-phase.x)*18.);
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize = 1.+glow*28.;
      }`,
      fragmentShader: `
      varying float glow;
      void main(){
        float r = length(gl_PointCoord-.5)*2.;
        gl_FragColor = vec4(vec3(1.,.24,.035)+exp(-r*22.)*.88,
          glow*(exp(-r*4.)+.7*exp(-r*19.)));
      }`,
    }),
  );
  board.add(packets);
  packets.renderOrder = -1;
  return board;
}

export function createCore() {
  const host = document.querySelector(".core");
  const canvas = host.querySelector("canvas");
  const layers = host.querySelector("#core-layers");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const context = canvas.getContext("webgl2", {
    antialias: true,
    powerPreference: "low-power",
  });
  if (!context) {
    host.dataset.scene = "fallback";
    return;
  }
  const renderer = new THREE.WebGLRenderer({ canvas, context });
  renderer.setClearColor(0x090a0d);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(
    (-view * aspect) / 2,
    (view * aspect) / 2,
    view / 2,
    -view / 2,
    0.1,
    40,
  );
  camera.position.z = 16;
  const time = { value: 0 };
  const { stack, plates, top } = device(time);
  const board = network(time);
  scene.add(board, stack);
  const aim = new THREE.Vector2();
  const tilt = new THREE.Vector2();
  let open = false,
    spread = 0,
    visible = false,
    lost = false;
  let frame = 0,
    last = 0,
    count = 0;
  const still = () =>
    reduced.matches ||
    document.documentElement.classList.contains("motion-paused");
  let exit = 0;
  function followScroll() {
    const rect = host.getBoundingClientRect();
    const inView = rect.bottom > 73 && rect.top < innerHeight;
    if (inView)
      exit = THREE.MathUtils.smoothstep(-rect.top, 0, rect.height * 0.74);
    if (inView !== visible) {
      visible = inView;
      sync();
    }
  }
  function paint() {
    const t = time.value;
    const fold = still() || open ? 0 : exit;
    plates.forEach(({ group, height }) => {
      group.position.z =
        height *
        (1.12 + spread * 0.88 + 0.11 * Math.sin(1.7 * t)) *
        (1 - 0.68 * fold);
    });
    stack.scale.setScalar(1 - 0.12 * spread);
    stack.rotation.set(
      -0.89 + tilt.y * 0.145 - spread * 0.13 + 0.032 * Math.sin(t * 0.8),
      tilt.x * 0.16 + fold * 0.34,
      -0.66 + fold * 0.65 + Math.sin(t * 0.53) * 0.09 + tilt.x * 0.18,
    );
    stack.position.y = 0.09 + Math.sin(t * 1.35) * 0.075;
    renderer.render(scene, camera);
    canvas.dataset.frame = String(++count);
    if (host.dataset.scene !== "webgl") {
      host.dataset.scene = "webgl";
      layers.hidden = false;
    }
  }
  function tick(now) {
    if (still() || lost || !visible || document.hidden) return;
    frame = requestAnimationFrame(tick);
    if (last && now - last < (canvas.width < 900 ? 32 : 16)) return;
    const delta = last ? Math.min((now - last) / 1000, 0.08) : 0;
    last = now;
    time.value += delta;
    const ease = 1 - Math.exp(-delta * 6);
    tilt.lerp(aim, ease);
    spread += (Number(open) - spread) * ease;
    paint();
  }
  function sync() {
    cancelAnimationFrame(frame);
    last = 0;
    if (lost || !visible || document.hidden) return;
    if (still()) {
      spread = Number(open);
      paint();
    } else frame = requestAnimationFrame(tick);
  }
  const resize = new ResizeObserver(() => {
    const h = Math.min(
      960,
      Math.round(canvas.clientHeight * Math.min(devicePixelRatio, 1.65)),
    );
    renderer.setSize(Math.round(h * aspect), h, false);
    followScroll();
    sync();
  });
  resize.observe(canvas);
  followScroll();
  const events = new AbortController();
  const options = { signal: events.signal };
  host.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch" || still()) return;
      const rect = host.getBoundingClientRect();
      aim.set(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        (2 * (e.clientY - rect.top)) / rect.height - 1,
      );
    },
    options,
  );
  host.addEventListener("pointerleave", () => aim.set(0, 0), options);
  layers.addEventListener(
    "click",
    () => {
      open = !open;
      layers.setAttribute("aria-pressed", String(open));
      sync();
    },
    options,
  );
  canvas.addEventListener(
    "webglcontextlost",
    (e) => {
      e.preventDefault();
      lost = true;
      host.dataset.scene = "fallback";
      if (document.activeElement === layers)
        document.querySelector("#motion-toggle").focus({ preventScroll: true });
      layers.hidden = true;
      sync();
    },
    options,
  );
  canvas.addEventListener(
    "webglcontextrestored",
    () => {
      lost = false;
      sync();
    },
    options,
  );
  window.addEventListener("scroll", followScroll, {
    ...options,
    passive: true,
  });
  window.addEventListener("resize", followScroll, options);
  reduced.addEventListener("change", sync, options);
  document.addEventListener("visibilitychange", sync, options);
  window.addEventListener("havvn:motion-change", sync, options);
  window.addEventListener("pageshow", sync, options);
  window.addEventListener(
    "pagehide",
    (event) => {
      cancelAnimationFrame(frame);
      if (event.persisted) return;
      events.abort();
      resize.disconnect();
      top.dispose();
      board.material.map.dispose();
      scene.traverse((item) => {
        item.geometry?.dispose();
        item.material?.dispose();
      });
      renderer.dispose();
    },
    options,
  );
}
