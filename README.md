# Clock Widget

Clock Widget is a small, always-on-top desktop clock set beside a quiet lake. Open the AI panel to see today's local Codex and Claude Code token usage, the last logged model, and any quota information available in the logs.

![Clock Widget showing a bunny on a moon-shaped boat beside the clock and the expanded AI usage panel](docs/screenshots/clock-widget.png)

_The screenshot uses sample usage data._

## Install

Download the installer for your system from [GitHub Releases](https://github.com/caodinhtuan/clock-widget/releases).

- **macOS:** Choose the Apple Silicon (`aarch64`) or Intel (`x64`) DMG, open it, and drag the app into Applications.
- **Windows x64:** Run the file ending in `-setup.exe`.

The macOS app is ad-hoc signed without Apple notarization. The Windows installer is unsigned. Your operating system may show a warning when opening either download.

## Using the widget

Drag the clock area to move the widget. The AI panel refreshes every 3 seconds by default. Choose 3, 5, 10, or 30 seconds, or use the reload icon to read the local logs immediately.

The clock cycles through paired scenes in order, waiting 30, 45, or 60 seconds between scenes. Expanding or collapsing shows the awake or sleeping bunny in the current setting. To add a scene, give both WebP images the same filename, such as `12-moon-garden.webp`, and place one in each of `src/assets/clock-bg/sleep/` and `src/assets/clock-bg/awake/`. Filename order controls rotation.

Codex shows the percentage used and reset time when the 5-hour and weekly readings are available. Claude Code shows a reached limit and its reset time when the local log records a rejection. Usage logs stay on your machine.

## Development

Install Node.js, pnpm, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system.

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

- `pnpm build` type-checks and builds the frontend.
- `pnpm format` formats frontend files and configuration. `pnpm format:check` verifies formatting.
- `cargo test --manifest-path src-tauri/Cargo.toml` runs the Rust log parser tests.
- `pnpm tauri build` builds the desktop app and bundles for your current platform.

## License

[MIT](LICENSE)
