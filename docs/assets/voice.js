// Two projected sets of latitude lines. The demo never requests microphone access.
const canvas = document.querySelector(".voice-field");
const ctx = canvas.getContext("2d");
const mic = document.getElementById("room-mic");
const section = document.getElementById("rooms");
const tau = Math.PI * 2;
const { sin, cos } = Math;
const rings = Array.from({ length: 121 }, (_, i) => {
  const angle = (tau * i) / 120;
  return [sin(angle), cos(angle), sin(3 * angle), cos(3 * angle)];
});

function sphere(x, y, radius, phase, warm) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((warm ? -0.44 : 0.57) + 0.21 * sin(phase * 0.45));
  const hue = warm ? "255,90,12" : "120,165,255";
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 1.16);
  core.addColorStop(0, "#0b090f");
  core.addColorStop(0.59, warm ? "#451003" : "#101c40");
  core.addColorStop(0.86, "rgba(" + hue + ",.53)");
  core.addColorStop(1, "rgba(" + hue + ",0)");
  ctx.fillStyle = core;
  ctx.fillRect(-radius * 1.2, -radius * 1.2, radius * 2.4, radius * 2.4);
  const silk = ctx.createLinearGradient(-radius, 0, radius, 0);
  silk.addColorStop(0, warm ? "#ffac58" : "#c2dfff");
  silk.addColorStop(0.25, warm ? "#ff4f04" : "#5185ed");
  silk.addColorStop(0.5, warm ? "#bf2906" : "#4d61ac");
  silk.addColorStop(0.83, warm ? "#ff6729" : "#7fafff");
  silk.addColorStop(1, warm ? "#ffe0c2" : "#e6faff");
  ctx.strokeStyle = silk;
  ctx.globalCompositeOperation = "lighter";
  ctx.lineWidth = Math.max(0.7, radius / 126);
  const pitch = 0.42 * sin(phase * 0.52) + 0.35;
  const count = Math.round(Math.min(92, radius * 0.85));
  for (let i = 1; i < count; i++) {
    const a = (i * Math.PI) / count;
    const h = cos(a),
      r = sin(a);
    const twist = h * 5 + phase;
    const u = sin(twist),
      v = cos(twist);
    ctx.globalAlpha = 0.23 + 0.38 * (0.5 + 0.5 * sin(a * 5 - phase));
    ctx.beginPath();
    for (const [s, c, s3, c3] of rings) {
      const ripple = (s3 * u + c3 * v) * r;
      const X = r * c * (1 + 0.105 * ripple);
      const Y = h + 0.14 * ripple;
      const Z = r * s * (1 + 0.105 * ripple);
      const depth = 1 / (1.08 - 0.23 * (Z * cos(pitch) + Y * sin(pitch)));
      ctx.lineTo(
        radius * X * depth,
        radius * (Y * cos(pitch) - Z * sin(pitch)) * depth,
      );
    }
    ctx.stroke();
  }
  ctx.restore();
}

function draw(time) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  const dpi = Math.min(1.6, devicePixelRatio);
  if (
    canvas.width !== Math.round(w * dpi) ||
    canvas.height !== Math.round(h * dpi)
  ) {
    canvas.width = Math.round(w * dpi);
    canvas.height = Math.round(h * dpi);
  }
  ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const mobile = innerWidth <= 700;
  const y = h * (mobile ? 0.4 : 0.44);
  const spread = mobile ? 0.25 : 0.21;
  const radius = Math.min(h * 0.32, w * (mobile ? 0.177 : 0.13));
  const muted = mic.getAttribute("aria-pressed") === "true";
  const wave = ctx.createLinearGradient(0, 0, w, 0);
  for (const [pos, color] of [
    [0, "#ff4a0000"],
    [0.28, "#ff4e05"],
    [0.48, "#ff9955"],
    [0.56, "#d4daff"],
    [0.71, "#6b9bff"],
    [1, "#86bcff00"],
  ])
    wave.addColorStop(pos, color);
  ctx.strokeStyle = wave;
  ctx.lineWidth = 0.85;
  ctx.globalAlpha = muted ? 0.045 : 0.25;
  ctx.globalCompositeOperation = "lighter";
  for (let j = 0; j < 32; j++) {
    ctx.beginPath();
    const k = j / 31 - 0.5;
    for (let i = 0; i <= 260; i++) {
      const x = i / 260;
      const envelope =
        0.45 +
        0.3 * cos(10 * Math.PI * x + time * 0.9) +
        0.18 * sin(19 * x - time);
      const amp = muted ? 0.04 : 0.85 * envelope;
      const shift =
        sin(x * 29 - time + k * 5) * 0.65 +
        k * cos(15 * x + time) +
        0.25 * sin(x * 76 + time + k);
      ctx.lineTo(w * x, y + radius * amp * shift);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  sphere(w * (0.5 - spread), y, radius, time, true);
  sphere(w * (0.5 + spread), y, radius, time + 2.7, false);
}

let visible = false,
  frame = 0,
  clock = 0,
  last = 0;
function tick(now) {
  if (now - last >= 1000 / 32) {
    if (last) clock += Math.min(65, now - last) * 0.0014;
    last = now;
    draw(clock);
  }
  frame = requestAnimationFrame(tick);
}
function sync() {
  cancelAnimationFrame(frame);
  last = 0;
  if (!visible || document.hidden) return;
  draw(clock);
  if (
    section.classList.contains("is-presenting") &&
    mic.getAttribute("aria-pressed") !== "true"
  )
    frame = requestAnimationFrame(tick);
}
const observer = new IntersectionObserver((entries) => {
  visible = entries.at(-1).isIntersecting;
  sync();
});
observer.observe(canvas);
const changes = new MutationObserver(sync);
changes.observe(section, { attributeFilter: ["class"] });
changes.observe(mic, { attributeFilter: ["aria-pressed"] });
const size = new ResizeObserver(sync);
size.observe(canvas);
document.addEventListener("visibilitychange", sync);
window.addEventListener("pageshow", sync);
window.addEventListener("pagehide", (event) => {
  cancelAnimationFrame(frame);
  if (event.persisted) return;
  observer.disconnect();
  changes.disconnect();
  size.disconnect();
  document.removeEventListener("visibilitychange", sync);
});

// A strand leaves the peer globe, runs behind the screening room and coils
// into the next object. Only the dash offset changes during native scrolling.
function connectScenes() {
  if (!CSS.supports("animation-timeline: view()")) return;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "room-signal");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 1000 1000");
  svg.setAttribute("preserveAspectRatio", "none");
  const count = 18;
  for (let i = 0; i < count; i++) {
    const path = document.createElementNS(svg.namespaceURI, "path");
    const a = (i * tau) / count;
    const points = [];
    for (let j = 0; j <= 180; j++) {
      const t = j / 180;
      const twist = a + t * 10;
      const spread = sin(Math.PI * t);
      const x = 500 + 410 * sin(t * 5.36 + 0.52) + 56 * spread * sin(twist);
      const y = t * 1000 + 29 * spread * cos(twist);
      points.push(x.toFixed(1) + "," + y.toFixed(1));
    }
    path.setAttribute("d", "M" + points.join(" "));
    path.setAttribute("pathLength", "1000");
    path.setAttribute("vector-effect", "non-scaling-stroke");
    path.style.setProperty("--tail", String(Math.round(75 * sin(a * 2))));
    svg.append(path);
  }
  section.prepend(svg);
}
connectScenes();
