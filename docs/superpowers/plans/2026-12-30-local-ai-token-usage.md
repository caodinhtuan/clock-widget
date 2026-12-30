# Local AI Token Usage Implementation Plan

> **For agentic workers:** Use the steps below to implement and verify the feature in order.

**Goal:** Restore the live clock and add an expandable panel for local AI token totals.

**Architecture:** TypeScript owns the clock, disclosure, and selected polling interval. A Tauri command returns totals from an incremental Rust JSONL reader.

**Tech Stack:** Tauri 2, Rust, TypeScript, Vite, HTML, CSS

**Spec:** [Local AI Token Usage](../specs/2026-12-30-local-ai-token-usage-design.md)

- [x] Load the clock from the Vite entry point, cache its DOM nodes, and wire native drag regions.
- [x] Add the Rust totals command and test cumulative deltas, duplicate messages, partial writes, and local day boundaries with fixture logs.
- [x] Add the disclosure and refresh selector. Verify interval persistence, keyboard navigation, and native window sizing.
- [x] Run the frontend build and Rust tests. Verify live updates against fixture logs in the Linux desktop widget.
