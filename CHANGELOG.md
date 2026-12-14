# Changelog

## [0.1.1] - 2026-12-14

- Fix: never hide or rewrite nodes inside Markdown/Code renderables, so assistant
  prose, reasoning, and tool output can no longer lose their text (blank replies
  that still drew list markers).
- The composer metadata row is only hidden when its text names the current
  session's agent or model (live TUI data), not by layout shape alone.
- The assistant footer is only rewritten when it starts with a known agent name
  and has 2-5 ` · ` parts, is single-line, at most 200 chars, and has no Markdown.
- The palette hint is matched against the live shortcut and never inside rich text.
- The home wordmark box is verified by its block glyphs before any child is hidden.
- `OPENCODE_DEBRAND_DEBUG=1` (or the `debug` option) logs every hide/rewrite and
  the rejected candidates to `%TEMP%\opencode-debrand.log`.
- Hardened against OpenTUI 0.9 / OpenCode 2.5 layout changes.
- Repository renamed from `OpenCode-Hide-Model-Footer` to `OpenCode-Debrand`;
  old URLs redirect. README badge and package metadata use the new name. The
  plugin id and npm package name are unchanged.

## [0.1.0] - 2026-10-30

- Initial consolidated release.
- Replace the OpenCode home wordmark with `closednuke` in the OpenCode 4x5
  lowercase block font (variant B `k`).
- Hide the home footer version.
- Hide the composer metadata row.
- Hide assistant footer agent/model, preserve duration and tok/s, bold the
  duration, and use the theme accent color.
- Per-feature options: `logo`, `homeVersion`/`version`, `composer`, `assistant`.
- Consolidates the legacy `opencode-hide-model-footer` plugin.
