// Compare the same live WebRTC stream and wallpaper in matched samples.
const { contentTracing } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

module.exports = async function measureScreenView({ app, win, run, until, pause, capture, out }) {
  await run(() => { fixture.lens('full', 'living'); fixture.setBright(true); });
  win.showInactive();
  await until('Wallpaper moves alongside the live share', () => document.visibilityState === 'visible' &&
    document.getAnimations().some(animation => animation.animationName === 'ap-background-drift'));
  await run(async () => {
    const sender = fixture.sharePeer().getSenders()[0];
    const params = sender.getParameters();
    params.degradationPreference = 'maintain-resolution';
    Object.assign(params.encodings[0], { maxBitrate: 5_000_000, maxFramerate: 30, scaleResolutionDownBy: 1 });
    await sender.setParameters(params);
  });
  // WebRTC ramps up resolution. Wait for 1080p before comparing CPU samples.
  const isFullHD = () => run(() => document.querySelector('.ssv-video').videoWidth === 1920 &&
    document.querySelector('.ssv-video').videoHeight === 1080);
  for (let attempt = 0; attempt < 26 && !(await isFullHD()); attempt++) await pause(1000);
  assert.ok(await isFullHD(), 'The local receiver did not settle at 1080p');
  await pause(2000);
  const source = await run(() => {
    const video = document.querySelector('.ssv-video');
    const { width, height, frameRate } = fixture.sharePeer().getSenders()[0].track.getSettings();
    return { receivedAtStart: [video.videoWidth, video.videoHeight], window: [innerWidth, innerHeight],
      capture: { width, height, frameRate } };
  });
  await capture('viewer-living-background');

  const traceFile = path.join(app.getPath('userData'), 'share-trace.json');
  const samples = [];
  const round = value => Number(value.toFixed(2));
  const frames = () => run(() => {
    const video = document.querySelector('.ssv-video');
    const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
    const animation = document.getAnimations().find(item => item.animationName === 'ap-background-drift');
    return { totalVideoFrames, droppedVideoFrames, wallpaperTime: animation.currentTime, resolution: [video.videoWidth, video.videoHeight] };
  });
  for (const animated of [false, true, true, false, false, true]) {
    await run(`(() => {
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift'}));
      const animation=document.getAnimations().find(item=>item.animationName==='ap-background-drift');
      animation.currentTime=9000;
      animation.${animated ? 'play' : 'pause'}();
    })()`);
    await pause(900);
    await contentTracing.startRecording({ included_categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.frame'] });
    const first = await frames();
    app.getAppMetrics();
    const start = performance.now();
    await pause(4000);
    const last = await frames();
    const seconds = (performance.now() - start) / 1000;
    const metrics = app.getAppMetrics();
    await contentTracing.stopRecording(traceFile);
    assert.deepEqual(first.resolution, [1920,1080], 'Measure only at the selected resolution');
    assert.deepEqual(last.resolution, first.resolution, 'The sender and receiver must hold the same resolution across the sample');
    const { traceEvents } = JSON.parse(fs.readFileSync(traceFile, 'utf8'));
    const count = key => traceEvents.filter(event => event.name === key && event.ph !== 'M').length;
    const sample = { animated, seconds: round(seconds), frames: last.totalVideoFrames - first.totalVideoFrames,
      dropped: last.droppedVideoFrames - first.droppedVideoFrames, wallpaperMs: round(last.wallpaperTime - first.wallpaperTime),
      cpuPercent: round(metrics.reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0)),
      gpuProcessCpuPercent: round(metrics.filter(item => item.type === 'GPU').reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0)),
      draws: count('DrawFrame'), paints: count('Paint'), received: last.resolution };
    assert.ok(sample.frames > 0 && (sample.wallpaperMs > 3000) === animated, JSON.stringify(sample));
    console.log(JSON.stringify(sample));
    samples.push(sample);
  }
  const gpu = app.getGPUFeatureStatus();
  const summary = Object.fromEntries([false, true].map(animated => {
    const group = samples.filter(sample => sample.animated === animated);
    const seconds = group.reduce((sum, sample) => sum + sample.seconds, 0);
    const sum = key => group.reduce((total, sample) => total + sample[key], 0);
    return [animated ? 'animated' : 'paused', { cpuPercent: round(sum('cpuPercent') / group.length),
      gpuProcessCpuPercent: round(sum('gpuProcessCpuPercent') / group.length), fps: round(sum('frames') / seconds),
      frames: sum('frames'), dropped: sum('dropped'), paints: sum('paints'), draws: sum('draws') }];
  }));
  const report = { source, electron: process.versions.electron, gpu, logicalCpus: require('node:os').cpus().length,
    summary, samples };
  fs.writeFileSync(path.join(out, 'living-performance.json'), JSON.stringify(report, null, 2));
  console.log('Living wallpaper and WebRTC:', JSON.stringify(summary));
};
