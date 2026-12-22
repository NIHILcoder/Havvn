// Capture the real Electron compositor. These previews have no audio track.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

module.exports = async function recordLens({ frames, fps, folder, file, capture }) {
  fs.mkdirSync(folder, { recursive: true });
  for (let index = 0; index < frames; index++) {
    const image = await capture(index);
    fs.writeFileSync(path.join(folder, `frame-${String(index).padStart(3, '0')}.png`), image.toPNG());
  }
  execFileSync(require('ffmpeg-static'), [
    '-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', path.join(folder, 'frame-%03d.png'),
    '-vf', 'split[a][b];[a]palettegen=max_colors=160[p];[b][p]paletteuse=dither=bayer:bayer_scale=3',
    '-an', '-loop', '0', file,
  ], { windowsHide: true, timeout: 20000 });
};
