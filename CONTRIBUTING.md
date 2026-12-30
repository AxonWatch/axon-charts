# Contributing to Axon Charts

Thank you for considering contributing! This document outlines the guidelines.

## Code of Conduct

Be respectful, constructive, and professional. This is an open-source project and we value every contributor.

## Development Setup

1. Clone the repo
2. `npm install`
3. `npm run build` -- builds `dist/chart.js`, `dist/chart.esm.js`, `dist/chart.cjs` and declarations
4. `npm run dev:serve` -- serves the HTML pages locally against the **local build** (`dist/chart.js`), rewriting the production CDN script tag in served HTML only; open the printed localhost URL
5. For live rebuilds: `npm run dev` (watch) in a second terminal -- the dev server cache-busts the local bundle automatically

The repository HTML files keep their pinned production CDN references; only the locally served response is rewritten. Production Pages continues to use the pinned npm release.

## Testing

- `npm test` -- Node-based regression suite (`node:test`, no extra dependencies; builds if `dist/` is stale)
- `npm run test:browser` -- real-browser smoke tests using system Chrome/Chromium (CDP, deterministic local data, controlled-color pixel assertions for indicator/grid rendering; set `CHROME_PATH` if Chrome is not in a standard location). Failure screenshots are written to `test-artifacts/` (gitignored) and uploaded by CI.
- `npm run typecheck` -- TypeScript strict check
- `npm pack --dry-run` -- inspect the published package contents
- `npm run verify:release` -- final release-only check: exact version agreement across package.json/lock, README badge, docs, hosted pages, CDN pins, built bundle banners/runtime versions and a dated CHANGELOG header. Run after both release commits; not part of intermediate npm test runs.

## Project Structure

```
src/              -- Source code (index.ts, core, ui, series, subpanes, utils, api)
docs/             -- Public documentation
  SETTINGS.md     -- Options reference (167 options)
  API.md          -- API surface reference
  LLM.md          -- LLM integration guide
  STREAMING.md    -- Streaming patterns
html/             -- GitHub Pages hosted files (demos, examples, docs viewer)
```

## Pull Request Process

1. Work on `main` (a feature branch off `main` for larger changes)
2. Ensure `npm run typecheck`, `npm run build`, `npm test` and `npm run test:browser` succeed
3. Verify the local build through `npm run dev:serve` (demo, examples, benchmark pages)
4. Update docs if your change affects the public API or options

## Coding Standards

- TypeScript, ES2020 target, ES module format
- No external runtime dependencies
- Keep bundle size minimal (see the bundle-size badge in README for the current figure)
- All canvas rendering uses sub-pixel precision (no `Math.round` in coordinate calculations)
- New options must have validation in `src/utils/validation.ts`
- New public API additions must be declared in the `IChart` interface in `src/types/index.ts`

## Documentation

All public-facing documentation lives in `docs/`. 
When adding a new feature, update the relevant docs file:
- New option -> `docs/SETTINGS.md`
- New public method -> `docs/API.md`
- New LLM-facing capability -> `docs/LLM.md`
- Streaming/live-ingestion behavior -> `docs/STREAMING.md`

Manual checks still help: use `npm run dev:serve` -> demo (Tick Stream button / 20 ticks per sec simulation, edge cases: empty data, single bar, rapid appends, resize).

## License

By contributing, you agree that your contributions are licensed under Apache-2.0
and may be used in both the open-source and commercial versions of this project.
