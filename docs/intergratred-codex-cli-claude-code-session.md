# Task: Integrate Codex CLI and Claude Code Session Discovery into the Tauri Application

You are working on an existing Tauri 2 application written in Rust, TypeScript, and React/Vue (follow the framework already used in this repository).

Your task is to inspect the existing codebase and implement cross-platform discovery and parsing of local AI coding agent conversation history.

## 1. Supported AI Agents

Implement support for:

- OpenAI Codex CLI
- Anthropic Claude Code CLI

Supported operating systems:

- Windows
- Linux
- macOS

## 2. Session Storage Locations

### OpenAI Codex CLI

Default configuration directory:

- Windows: `%USERPROFILE%\.codex`
- Linux: `~/.codex`
- macOS: `~/.codex`

Support the `CODEX_HOME` environment variable.

Discover session transcripts recursively from:

- `CODEX_HOME/sessions/`
- `CODEX_HOME/archived_sessions/`

Typical transcript files:

`rollout-*.jsonl`

Do not confuse `history.jsonl` with full conversation transcripts.

### Claude Code CLI

Default configuration directory:

- Windows: `%USERPROFILE%\.claude`
- Linux: `~/.claude`
- macOS: `~/.claude`

Support the `CLAUDE_CONFIG_DIR` environment variable.

Discover session transcripts recursively from:

`CLAUDE_CONFIG_DIR/projects/`

Include nested directories such as subagent transcript directories when applicable.

## 3. Implementation Requirements

Before writing code:

1. Inspect the entire existing project structure.
2. Identify the current Rust architecture and Tauri command registration.
3. Identify existing models, services, repositories, state management, and frontend integration patterns.
4. Check whether session discovery or JSONL parsing already exists.
5. Reuse existing abstractions instead of creating duplicate implementations.
6. Follow the project's existing coding conventions.

Do not blindly copy standalone code into the project.

### Discovery layer

Implement a dedicated discovery service for each agent.

Responsibilities:

- Detect the user's home directory cross-platform.
- Resolve environment-variable overrides.
- Check whether directories exist.
- Recursively discover JSONL files.
- Avoid following symbolic links.
- Handle inaccessible directories and malformed filesystem entries gracefully.
- Avoid duplicate file paths.
- Return normalized absolute paths.
- Distinguish Codex and Claude Code sessions.

### Parsing layer

Implement separate JSONL parsers for Codex and Claude Code.

Requirements:

- Read files incrementally using buffered I/O.
- Do not load entire JSONL files into memory.
- Handle incomplete final lines caused by sessions currently being written.
- Skip or report malformed JSON records without crashing the application.
- Preserve timestamps, message roles, content, session IDs, project paths, and relevant metadata.
- Preserve tool calls and tool results where the source format provides them.
- Do not assume Codex and Claude Code share the same JSONL schema.

Inspect actual available record structures and implement parsers based on their real formats.

### Unified data model

Create or reuse a common data model that allows the frontend to display conversations from both agents.

Suggested structure:

- `AgentType`
- `Session`
- `Message`
- `MessageContent`
- `ToolCall`
- `SessionMetadata`

Keep agent-specific metadata when necessary instead of discarding information that cannot fit into the unified model.

## 4. Tauri Integration

Integrate the functionality using the existing Tauri command architecture.

Provide commands for:

- Discovering all supported agent sessions.
- Discovering sessions for a specific agent.
- Reading/parsing a selected session.
- Refreshing the discovered session list.

Requirements:

- Follow existing command naming conventions.
- Use asynchronous commands where appropriate.
- Do not block the UI thread with filesystem scanning or parsing.
- Return serializable data compatible with the existing frontend.
- Handle errors with meaningful messages.
- Respect the application's existing permission and security model.

## 5. Frontend Integration

Inspect the existing UI before implementing anything.

Integrate discovered sessions into the existing application interface.

The UI should:

- Identify the source agent (Codex or Claude Code).
- Display session title or a meaningful fallback.
- Display project path.
- Display last activity timestamp.
- Allow users to select a session.
- Display the conversation messages.
- Support refreshing the session list.
- Show loading, empty, and error states.

Do not redesign unrelated UI components.

## 6. Performance and Reliability

Pay special attention to:

- Large JSONL files.
- Many session files.
- Files being modified while scanning.
- Missing configuration directories.
- Invalid JSON records.
- Unicode and Windows path handling.
- Symlinks and filesystem permission errors.
- Duplicate sessions.
- Cross-platform compatibility.

Consider metadata caching or incremental scanning if the existing architecture supports it.

Do not introduce unnecessary dependencies.

## 7. Privacy and Security

These files may contain sensitive conversations, source code, credentials, and tool outputs.

Therefore:

- Read files locally only.
- Never upload session contents to external servers.
- Never execute commands or scripts found in transcripts.
- Never modify or delete source JSONL files.
- Avoid logging message contents or sensitive information.
- Do not request elevated permissions unnecessarily.
- Do not scan unrelated directories outside the configured agent storage locations.

## 8. Testing

Add tests for:

- Home directory resolution.
- Environment-variable overrides.
- Codex session discovery.
- Claude Code session discovery.
- Nested JSONL discovery.
- Malformed JSON records.
- Empty files.
- Incomplete final JSONL lines.
- Large transcript files.
- Cross-platform path handling.

Use temporary directories and fixture JSONL files. Do not depend on actual user conversation history for automated tests.

## 9. Documentation

Document:

- Supported agents.
- Default storage locations.
- Environment-variable overrides.
- How discovery works.
- How to add another agent in the future.

## 10. Execution Instructions

Work directly in the existing repository.

Follow this workflow:

1. Analyze the existing architecture.
2. Present a concise implementation plan.
3. Implement the Rust discovery and parser layers.
4. Integrate Tauri commands.
5. Integrate the frontend.
6. Add tests.
7. Run formatting, linting, and relevant tests.
8. Fix any issues introduced by your changes.

Use the project's existing package manager and scripts.

Do not modify unrelated functionality.

Do not stop after presenting a plan. Implement the feature.

At the end, provide:

- Summary of changed files.
- Architecture and implementation decisions.
- New Tauri commands.
- Test results.
- Any limitations or assumptions.
- Any manual steps required to test the feature.