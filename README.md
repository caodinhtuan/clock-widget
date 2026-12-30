# Clock Widget

A Tauri desktop clock with an expandable panel for local Codex and Claude Code usage. Drag the clock area to move the widget.

The panel shows token totals and the latest model recorded today in your local time zone. It refreshes every 3 seconds by default. Choose 1, 3, 5, 10, or 30 seconds in the panel to change the interval.

Codex 5-hour and weekly limits show the percentage used and reset time from local log snapshots. Claude Code shows a reached limit and reset time when the local log records a rejection. A missing reading means the widget has no corresponding report for the current day. The widget reads local JSONL logs and sends aggregate usage to its own interface.

## Development

- `pnpm install` installs frontend dependencies.
- `pnpm tauri dev` launches the widget using Vite. Install Rust and the Tauri system prerequisites for your platform first.
- `pnpm build` type-checks and builds the frontend.
- `cargo test --manifest-path src-tauri/Cargo.toml` tests the local log parser.
- `pnpm tauri build` builds the desktop app and platform bundles.
