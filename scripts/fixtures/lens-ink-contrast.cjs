const assert = require('node:assert/strict');

const linear = Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255;
  return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
});

// NativeImage bitmaps are BGRA. Compare glyphs with the composited glass at
// exactly the same coordinates, including its backdrop filter and tint.
const luminance = (pixels, index) => .2126 * linear[pixels[index + 2]] +
  .7152 * linear[pixels[index + 1]] + .0722 * linear[pixels[index]];

module.exports = async function measureInkContrast({ run, capture, selector }) {
  const query = `document.querySelector(${JSON.stringify(selector)})`;
  const target = await run(`(() => {
    const element=${query};
    if (!element) return null;
    const {left,top,right,bottom}=element.getBoundingClientRect();
    const x=Math.floor(left),y=Math.floor(top);
    return { clip:{x,y,width:Math.ceil(right)-x,height:Math.ceil(bottom)-y},
      visibility:element.style.getPropertyValue('visibility'), priority:element.style.getPropertyPriority('visibility') };
  })()`);
  assert.ok(target && target.clip.width > 0 && target.clip.height > 0, selector);
  const ink = (await capture(target.clip)).toBitmap();
  let face;
  try {
    await run(`${query}.style.setProperty('visibility','hidden','important')`);
    face = (await capture(target.clip)).toBitmap();
  } finally {
    await run(`${query}.style.setProperty('visibility',${JSON.stringify(target.visibility)},${JSON.stringify(target.priority)})`);
  }
  assert.equal(ink.length, face.length, selector);
  const glyphs = [];
  for (let index = 0; index < ink.length; index += 4) {
    const drawn = luminance(ink, index), covered = luminance(face, index);
    if (Math.abs(drawn - covered) > .025) glyphs.push((Math.max(drawn, covered) + .05) / (Math.min(drawn, covered) + .05));
  }
  assert.ok(glyphs.length >= 8, `No glyph pixels in ${selector}`);
  // Most captured glyph pixels include antialiased edges. Use the upper
  // percentile as a repeatable sample of the more fully covered strokes.
  glyphs.sort((a, b) => a - b);
  return { ratio: +glyphs[Math.floor(glyphs.length * .9)].toFixed(2), pixels: glyphs.length };
};
