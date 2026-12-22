// One camera and one continuously transforming assembly. Only scroll/resize invalidates a frame.
import * as THREE from "./vendor/three-0.180.0/three.module.min.js";

const turn = Math.PI / 2;
const clamp = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => x * x * (3 - 2 * x);

// Reflections from two strip lights and a warm bounce below the object.
function finish(tint, gloss = 1, fire = 0) {
  return new THREE.ShaderMaterial({
    uniforms: {
      tint: { value: new THREE.Color(tint).convertLinearToSRGB() },
      gloss: { value: gloss },
      fire: { value: fire },
    },
    vertexShader: `
      varying vec3 n, p;
      void main(){
        n = normalMatrix * normal;
        p = (modelMatrix * vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 n, p;
      uniform vec3 tint;
      uniform float gloss, fire;
      float strip(float v, float power){return exp(-power*abs(v));}
      void main(){
        vec3 N=normalize(n);
        vec3 R=reflect(normalize(p-vec3(0.,0.,10.)),N);
        float key=dot(N,normalize(vec3(-.6,.85,.5)));
        float env=.14+.26*R.y+.28*strip(R.x+R.y*.35+.6,3.);
        float spec=strip(R.x+.54-R.y*.45,12.)+.64*strip(R.x-.8,21.)+.82*strip(R.y-.46,18.);
        float rim=pow(1.-abs(N.z),3.);
        float brushed=.015*sin((p.y-p.x*.06)*560.);
        vec3 color=tint*(.5+.34*key+env)+gloss*vec3(.86,.91,1.)*(spec*.56+rim*.46+brushed);
        color*=.84+.16*clamp(p.y+.66,0.,1.);
        color+=vec3(.32,.08,.008)*max(0.,-N.y)*gloss;
        color=mix(color,vec3(1.,.20,.008)+(.24+spec+.35*key+rim+.18*p.y)*vec3(.12,.51,.24),fire);
        color+=(fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))-.5)*.032;
        gl_FragColor=vec4(color,1.);
      }`,
  });
}

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const part = new THREE.Mesh(geometry, material);
  part.position.set(x, y, z);
  parent.add(part);
  return part;
}
function extrude(shape, depth, bevel) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 12,
  });
  geo.center();
  return geo;
}
function panel(w, h, depth, r = 0.2) {
  const bevel = Math.min(0.055, depth / 4, r / 2);
  const x = w / 2 - r,
    y = h / 2 - r;
  const outline = new THREE.Shape();
  for (let i = 0; i < 4; i++) {
    outline.absarc(
      i === 0 || i === 3 ? x : -x,
      i < 2 ? y : -y,
      r - bevel,
      i * turn,
      (i + 1) * turn,
    );
  }
  outline.closePath();
  return extrude(outline, depth, bevel);
}

const glyphs = [
  "M100 68 191 128 100 188Z",
  "M87 85H169Q194 85 200 113L212 166Q217 202 186 186L160 160H96L70 186Q39 202 44 166L56 113Q62 85 87 85ZM81 124H113M97 108V140M157 133h1M176 114h1",
  "M60 86H196M60 128H196M60 170H196M99 70V102M160 112V144M117 154V186",
  "M163 114a49 49 0 1 1-98 0 49 49 0 1 1 98 0ZM150 150 194 194",
  "M149 109a21 21 0 1 0-33 17L109 163H147L140 126Q149 119 149 109Z",
];
function engraving(id) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  ctx.strokeStyle = "#ffffff77";
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.roundRect(6, 6, 244, 244, 18);
  ctx.stroke();
  for (let side = 0; side < 4; side++) {
    for (let i = 0; i < 21; i++) {
      ctx.fillStyle = i === 10 ? "#ff7933" : "#d3d8e380";
      ctx.fillRect(68 + i * 6, 16, 1.3, i % 5 === 0 ? 6 : 3);
    }
    ctx.translate(256, 0);
    ctx.rotate(turn);
  }
  // Recessed fasteners at the corners of each face.
  if (id !== 4) {
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = "#121217";
      ctx.strokeStyle = "#c6c7d277";
      ctx.beginPath();
      ctx.arc(25, 25, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.translate(256, 0);
      ctx.rotate(turn);
    }
  }
  const glyph = new Path2D(glyphs[id]);
  ctx.lineWidth = 10;
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.shadowColor = "#ff4600";
  for (const [blur, color] of [
    [48, "#ff4d00"],
    [14, "#ff7912"],
    [0, "#ffb35a"],
  ]) {
    ctx.shadowBlur = blur;
    ctx.fillStyle = ctx.strokeStyle = color;
    if (id === 4 || id === 0) ctx.fill(glyph);
    else ctx.stroke(glyph);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
  });
}

function tools(root, metal) {
  const face = panel(2.22, 2.22, 0.13, 0.18);
  const edge = panel(2.15, 2.15, 0.13, 0.14);
  const print = new THREE.PlaneGeometry(2.1, 2.1);
  mesh(root, new THREE.BoxGeometry(2, 2, 2), metal.black);
  for (let i = 0; i < 6; i++) {
    if (i === 3) continue; // This side belongs to the moving chassis.
    const side = new THREE.Group();
    root.add(side);
    if (i < 4) side.rotation.y = i * turn;
    else side.rotation.x = i === 4 ? turn : -turn;
    mesh(side, edge, metal.ember, 0, 0, 1.055);
    mesh(side, face, metal.steel, 0, 0, 1.19);
    if (i < 4) mesh(side, print, engraving(i), 0, 0, 1.26);
    else {
      const rail = panel(1.35, 0.055, 0.02, 0.025);
      for (let j = -4; j <= 4; j++)
        mesh(
          side,
          rail,
          j === 0 ? metal.ember : metal.black,
          0,
          j * 0.16,
          1.26,
        );
    }
  }
  const faces = root.children.slice(1);
  return (p) => {
    // Open the seams briefly between adjacent stops.
    const lift = 0.12 * Math.sin(p * Math.PI) ** 2;
    for (const side of faces)
      side.position.set(0, 0, lift).applyQuaternion(side.quaternion);
    root.rotation.set(
      0.37 + 0.14 * Math.sin(p * turn),
      -0.34 - p * turn,
      -0.12 + 0.05 * Math.sin(p * Math.PI),
      "ZXY",
    );
  };
}

function vault(root, metal) {
  const body = new THREE.Group();
  root.add(body);
  body.position.z = -0.615;
  mesh(body, new THREE.PlaneGeometry(1.83, 1.83), engraving(4), 0, 0, 0.62);
  const arch = new THREE.Group();
  root.add(arch);
  arch.position.set(0, 0.7, -0.615);
  for (const x of [-1.12, 1.12]) {
    for (const y of [-0.7, 0.7])
      mesh(
        body,
        new THREE.CylinderGeometry(0.062, 0.062, 0.025, 20),
        metal.chrome,
        x,
        y,
        0.62,
      ).rotation.x = turn;
  }
  const arc = new THREE.CurvePath();
  const point = (x, y) => new THREE.Vector3(x, y, 0);
  arc.add(new THREE.LineCurve3(point(-0.86, -0.65), point(-0.86, 1.05)));
  arc.add(
    new THREE.CubicBezierCurve3(
      point(-0.86, 1.05),
      point(-0.86, 2.2),
      point(0.86, 2.2),
      point(0.86, 1.05),
    ),
  );
  arc.add(new THREE.LineCurve3(point(0.86, 1.05), point(0.86, 0.05)));
  const shackle = mesh(
    arch,
    new THREE.TubeGeometry(arc, 80, 0.195, 28, false),
    metal.chrome,
  );
  for (let i = 0; i < 9; i++) {
    mesh(
      body,
      panel(0.055, 0.36, 0.025, 0.02),
      i === 4 ? metal.ember : metal.black,
      1.48,
      0,
      (i - 4) * 0.082,
    ).rotation.y = turn;
  }
  for (const x of [-0.86, 0.86]) {
    mesh(
      arch,
      new THREE.CylinderGeometry(0.26, 0.26, 0.12, 32),
      metal.black,
      x,
      0.4,
    );
    mesh(
      arch,
      new THREE.CylinderGeometry(0.24, 0.24, 0.055, 32),
      metal.ember,
      x,
      0.47,
    );
  }
  return (p) => {
    shackle.position.y = 0.68 * (1 - ease(clamp(p * 2 - 0.75)));
  };
}

function dock(tray, root, metal) {
  mesh(tray, panel(2.88, 0.75, 0.05, 0.18), metal.ember, 0, 0, 0);
  mesh(tray, panel(2.78, 0.65, 0.065, 0.16), metal.black, 0, 0, 0.02);
  for (let j = -5; j <= 5; j++)
    mesh(
      tray,
      panel(0.045, 0.25, 0.02, 0.02),
      metal.black,
      j * 0.1,
      -0.86,
      0.005,
    );
  const shape = new THREE.Shape();
  shape.moveTo(-0.34, 1.25);
  for (const [x, y] of [
    [0.34, 1.25],
    [0.34, 0.08],
    [0.98, 0.08],
    [0, -1],
    [-0.98, 0.08],
    [-0.34, 0.08],
  ])
    shape.lineTo(x, y);
  shape.closePath();
  const arrow = mesh(root, extrude(shape, 0.48, 0.07), metal.ember);
  return (p) => {
    arrow.rotation.y = 0.46 + (1 - p) * 0.6;
    arrow.position.y = 1.22 - 1.04 * p;
  };
}

// The last cube face, lock body and receiver are one physical part.
// Its front surface is z=0. All the fittings travel with that surface.
function assembly(scene, metal) {
  const cube = new THREE.Group();
  const plate = new THREE.Group();
  const lock = new THREE.Group();
  const port = new THREE.Group();
  const arrow = new THREE.Group();
  scene.add(cube, plate, arrow);
  plate.add(lock, port);
  const rotate = tools(cube, metal);
  const close = vault(lock, metal);
  const insert = dock(port, arrow, metal);

  const backing = mesh(plate, panel(1, 1, 1, 0.105), metal.steel);
  const seam = mesh(plate, panel(1, 1, 0.1, 0.095), metal.ember);
  const lid = mesh(plate, panel(1, 1, 0.145, 0.09), metal.steel, 0, 0, -0.0725);
  const search = mesh(
    plate,
    new THREE.PlaneGeometry(2.1, 2.1),
    engraving(3),
    0,
    0,
    0.006,
  );
  const lastFace = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    -turn,
  );
  const target = new THREE.Quaternion();
  const angles = new THREE.Euler();
  const center = new THREE.Vector3();
  const mix = THREE.MathUtils.lerp;
  function fit(group, size) {
    group.visible = size > 0.001;
    group.scale.setScalar(Math.max(0.001, size));
  }

  return ({ tool, opening, closing, fold, landing, enter }) => {
    rotate(tool);
    // Fold the other five panels in behind the engraved face.
    fit(cube, 1 - ease(clamp(opening * 1.42)));
    cube.rotation.y += enter * 1.35;
    cube.rotation.x -= enter * 0.48;
    plate.quaternion.copy(cube.quaternion).multiply(lastFace);
    plate.position.set(0, 0, 1.255).applyQuaternion(plate.quaternion);

    target.setFromEuler(
      angles.set(0.12, 0.53 - 1.01 * closing, -0.14 * (1 - closing)),
    );
    plate.quaternion.slerp(target, opening);
    center.set(0, 0, 0.615).applyQuaternion(target);
    center.y -= 0.7 + 0.28 * (1 - closing);
    plate.position.lerp(center, opening);
    fit(search, 1 - ease(clamp(opening * 1.78)));
    const extend =
      ease(clamp((opening - 0.24) / 0.76)) * (1 - ease(clamp(fold * 1.8)));
    lock.visible = extend > 0.001;
    lock.scale.set(1, Math.max(0.001, extend), Math.max(0.001, extend));
    close(closing);

    // Tilt the same chassis onto its back as the shackle retracts.
    target.setFromEuler(angles.set(-1.22, 0, -0.52));
    plate.quaternion.slerp(target, fold);
    center.set(0, 0, 0.44).applyQuaternion(target);
    center.y -= 1.24;
    plate.position.lerp(center, fold);
    plate.position.y += 0.35 * Math.sin(Math.PI * fold);
    const reveal = ease(clamp((fold - 0.34) / 0.66));
    fit(port, reveal);
    fit(arrow, reveal);
    insert(landing);

    const w = mix(mix(2.22, 2.95, opening), 3.65, fold);
    const h = mix(mix(2.22, 2.2, opening), 2.58, fold);
    const thick = mix(mix(0.07, 0.89, opening), 0.46, fold);
    const lip = mix(mix(0, 0.29, opening), 0, fold);
    backing.scale.set(w, h, thick);
    backing.position.z = -0.19 - thick / 2;
    seam.scale.set(w - 0.065 - lip * 0.68, h - 0.065 - lip * 0.68, 1);
    seam.position.z = -0.168;
    lid.scale.set(w - lip, h - lip, 1);
    // Ease back while parts are moving to keep the silhouette in frame.
    const transition = Math.sin(Math.PI * (opening + fold));
    scene.scale.setScalar(1 - 0.09 * transition ** 2 - 0.23 * enter);
  };
}

const journey = document.querySelector(".journey");
const surface = journey.querySelector("canvas");
const stage = surface.parentElement;
const privacy = document.getElementById("privacy");
const download = document.getElementById("download");
const toolsList = [...journey.querySelectorAll(".capability-item")];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const stacked = matchMedia("(max-width: 800px)");

// Time is measured along the actual text, so changing language, opening a
// disclosure, resizing or scrolling backwards all give the same pose.
function sample() {
  const box = stage.getBoundingClientRect();
  const top =
    parseFloat(getComputedStyle(stage).top) +
    (stacked.matches ? box.height : 0);
  const height = innerHeight - top;
  const line = top + height * 0.47;
  const range = (x, start, end) => ease(clamp((x - start) / (end - start)));
  const centers = toolsList.map((item) => {
    const rect = item.getBoundingClientRect();
    return rect.top + rect.height / 2;
  });
  let tool = 0;
  for (let i = 1; i < centers.length; i++) {
    const length = centers[i] - centers[i - 1];
    tool += range(
      line,
      centers[i - 1] + 0.1 * length,
      centers[i] - 0.1 * length,
    );
  }
  const lockTop = privacy.getBoundingClientRect().top;
  const dockTop = download.getBoundingClientRect().top;
  const before = Math.min(height * 0.32, lockTop - centers.at(-1) - 25);
  const opening = range(lockTop, line + before, top + 0.38 * height);
  const closing = range(lockTop, top + 0.38 * height, top + 0.015 * height);
  const fold = range(dockTop, top + 0.82 * height, top + 0.39 * height);
  const landing = range(dockTop, top + 0.39 * height, top + 0.015 * height);
  const enter = range(
    box.top,
    top - (stacked.matches ? box.height : 0),
    innerHeight,
  );
  if (
    reduced.matches ||
    document.documentElement.classList.contains("motion-paused")
  ) {
    const lock = Number(lockTop < line);
    const arrow = Number(dockTop < line);
    return {
      tool: 0,
      opening: lock,
      closing: lock,
      fold: arrow,
      landing: arrow,
      enter: 0,
    };
  }
  return { tool, opening, closing, fold, landing, enter };
}

function start() {
  const context = surface.getContext("webgl2", {
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  if (!context) return;
  const renderer = new THREE.WebGLRenderer({
    canvas: surface,
    context,
    alpha: true,
  });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1.4, 0.1, 30);
  camera.position.z = 10;
  const metal = {
    steel: finish(0x272932, 0.52),
    chrome: finish(0x858790, 1.05),
    ember: finish(0xff6319, 1, 1),
    black: finish(0x101115, 0.15),
  };
  let frame = 0,
    visible = false,
    lost = false,
    last = "",
    update;
  function draw() {
    frame = 0;
    if (!visible || lost || document.hidden) return;
    const pose = sample();
    const h = Math.min(
      780,
      Math.round(
        surface.clientHeight * Math.min(2, Math.max(1.3, devicePixelRatio)),
      ),
    );
    const key = Object.values(pose)
      .map((v) => v.toFixed(4))
      .join(",");
    if (!h || (key === last && surface.height === h)) return;
    if (!update) update = assembly(scene, metal);
    if (surface.height !== h) renderer.setSize(Math.round(h * 1.4), h, false);
    update(pose);
    renderer.render(scene, camera);
    last = key;
    for (const [part, value] of Object.entries(pose))
      stage.dataset[part] = value.toFixed(4);
  }
  function request() {
    if (!frame && visible && !lost && !document.hidden)
      frame = requestAnimationFrame(draw);
  }
  journey.classList.add("has-stage");
  const observer = new IntersectionObserver(
    (entries) => {
      visible = entries.at(-1).isIntersecting;
      request();
    },
    { rootMargin: "500px 0px" },
  );
  observer.observe(journey);
  const sizing = new ResizeObserver(request);
  for (const node of [document.body, stage, privacy, download, ...toolsList])
    sizing.observe(node);

  const events = new AbortController();
  const options = { signal: events.signal, passive: true };
  surface.addEventListener(
    "webglcontextlost",
    (event) => {
      event.preventDefault();
      lost = true;
      last = "";
      journey.classList.remove("has-stage");
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "webglcontextrestored",
    () => {
      lost = false;
      journey.classList.add("has-stage");
      request();
    },
    options,
  );
  for (const event of ["scroll", "resize", "pageshow", "havvn:motion-change"])
    window.addEventListener(event, request, options);
  document.addEventListener("visibilitychange", request, options);
  reduced.addEventListener("change", request, options);
  window.addEventListener(
    "pagehide",
    (e) => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (e.persisted) return;
      events.abort();
      observer.disconnect();
      sizing.disconnect();
      const resources = new Set(Object.values(metal));
      scene.traverse((obj) => {
        if (!obj.geometry) return;
        resources.add(obj.geometry);
        resources.add(obj.material);
        if (obj.material.map) resources.add(obj.material.map);
      });
      resources.forEach((resource) => resource.dispose());
      renderer.dispose();
    },
    options,
  );
}

if ("IntersectionObserver" in window && "ResizeObserver" in window) start();
