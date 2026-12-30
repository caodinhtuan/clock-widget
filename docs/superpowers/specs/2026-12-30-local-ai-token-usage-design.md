# Local AI Token Usage

Keep the clock as the primary display and add a collapsed AI Tokens panel underneath. Show today's total in the header and per-provider counts when opened. Use the local calendar day and let the user select 1, 3, 5, 10, or 30 seconds between refreshes. Default to 3 seconds and remember the selection.

Periodic reads fit the selectable interval and allow simple recovery on the next scan. A filesystem watcher can react sooner but needs platform-specific handling for new and rotated logs. Use the existing Tauri and TypeScript stack to keep the UI runtime small. Rust discovers local Codex and Claude Code JSONL files, reads appended records, and returns aggregate counts. Keep refreshes independent of the clock and allow one scan at a time.

Count Codex's reported total token deltas and Claude Code's input, cache creation, cache read, and output tokens. Deduplicate repeated Claude messages. Report missing sources and scan errors in the panel. Keep logs on the machine and send only aggregate data to the webview.
