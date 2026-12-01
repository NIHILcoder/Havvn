# Havvn

## Terminal output

- Use RTK when available for a first pass over large Git diffs and for verbose test or build output. For Git status, scope the paths or use `git status --short`.
- On Windows, use `rtk` from `PATH` or invoke it with `& (Join-Path $env:USERPROFILE '.codex\mcp-tools\bin\rtk.exe')`. For a targeted Vitest run, pass `test node.exe node_modules/vitest/vitest.mjs run <test-file>` to RTK.
- Read the original scoped diff or rerun the original command when exact output or missing diagnostics matter. Use standard commands if RTK is unavailable.
