# Repository Guidelines

## Project Structure

Clock Widget is a Tauri 2 desktop app with a Vite frontend built with vanilla HTML, CSS, and TypeScript. The root `index.html` is Vite’s entry page and loads `src/style.css`. Clock updates and window drag handling live in `src/main.ts`. When changing frontend behavior, check that the root entry page loads the relevant code.

Native startup and command registration live in `src-tauri/src/`. Window and bundle settings are in `src-tauri/tauri.conf.json`, and desktop permissions are in `src-tauri/capabilities/`. Frontend assets live in `src/assets/` and application icons in `src-tauri/icons/`.

## Build and Development

- `pnpm install` installs frontend dependencies using the checked-in lockfile.
- `pnpm dev` starts Vite on port 1420 for browser-based layout checks.
- `pnpm tauri dev` launches the desktop widget with Vite. It requires Rust and the platform’s Tauri build dependencies.
- `pnpm build` runs the TypeScript checks and builds the frontend into `dist/`. Run `pnpm preview` to inspect that build in a browser.
- `pnpm tauri build` builds and bundles the desktop application.

## Coding Style

Use two-space indentation in TypeScript, HTML, and CSS. Follow the existing camelCase function names (such as `updateClock`) and kebab-case CSS classes (such as `clock-container`). Keep TypeScript compatible with the strict settings in `tsconfig.json`. Use snake_case for Rust functions and format Rust changes with `cargo fmt --manifest-path src-tauri/Cargo.toml`.

## Testing

This checkout has no configured test suite or coverage threshold. Run `pnpm build` for frontend changes. For clock behavior changes, check ticking, date display, and AM/PM formatting in the desktop app. For window changes, verify affected behavior such as dragging, transparency, or always-on-top mode with `pnpm tauri dev`.

## Commits and Pull Requests

Use a short imperative commit subject. In the PR description, summarize the user-visible change, list the checks you ran, and link any related issue. Include a screenshot for visual changes and identify the platform used to verify native window behavior.
