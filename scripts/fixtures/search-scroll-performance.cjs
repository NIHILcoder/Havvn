// node scripts/smoke-release-groups.cjs --lens-hardware
const { app } = require('electron');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

async function sampleWindowsGpu(pids) {
  if (process.platform !== 'win32' || !pids.length) return null;
  const command = `
    $ErrorActionPreference = 'Stop'
    $testPids = @(${pids.join(',')})
    $samples = @(1..5 | ForEach-Object {
      $engines = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine |
        Where-Object { $_.Name -match '^pid_([0-9]+)_.*_engtype_3D$' -and [int]$Matches[1] -in $testPids } |
        ForEach-Object { [double]$_.UtilizationPercentage })
      if ($engines.Count) { ($engines | Measure-Object -Maximum).Maximum }
      Start-Sleep -Milliseconds 650
    })
    ConvertTo-Json -InputObject $samples -Compress
  `;
  try {
    const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 10000 });
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

module.exports = async function measureSearchScroll({ run, wait, output }) {
  const info = await app.getGPUInfo('basic');
  const gpu = app.getGPUFeatureStatus();
  const runs = [];
  for (const quality of ['light', 'full', 'full', 'light']) {
    await run(`paint.paintAppearance({...preset,background:'living',motion:false,quality:'${quality}'});
      document.querySelector('.results-scroll').scrollTop=0`);
    await wait(); await wait(); await wait();
    const processes = app.getAppMetrics();
    const gpuCounters = sampleWindowsGpu(processes.map(proc => proc.pid));
    const frames = await run(`new Promise(resolve => {
      const list = document.querySelector('.results-scroll');
      const filters = [...document.querySelectorAll('.search-results-tools > .glass-refraction,.search-page > .page-header > .glass-refraction')];
      const activeFilters = filters.filter(filter => filter.parentElement.matches('[data-lens-tone]') && getComputedStyle(filter).display !== 'none').length;
      const intervals = [];
      const start = performance.now();
      let previous = start;
      function frame(now) {
        intervals.push(now - previous);
        previous = now;
        const time = Math.max(0, now - start);
        list.scrollTop = time * .6;
        if (time < 5000) requestAnimationFrame(frame);
        else {
          intervals.sort((a,b) => a-b);
          resolve({ activeFilters, frames:intervals.length, over25ms:intervals.filter(ms=>ms>25).length,
            p95Ms:Math.round(intervals[Math.floor(intervals.length*.95)]*10)/10, scrollTop:list.scrollTop });
        }
      }
      requestAnimationFrame(frame);
    })`);
    assert.ok(frames.scrollTop > 2000, 'benchmark must scroll real virtual results');
    runs.push({ quality, ...frames, busiest3dEngineSamples: await gpuCounters });
  }
  const report = { graphics: info.gpuDevice, features: gpu, runs };
  fs.writeFileSync(path.join(output, 'scroll-performance.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ gpu: gpu.gpu_compositing, raster: gpu.rasterization, runs }));
};
