# opencode-debrand

[![CI](https://github.com/GreenSison/OpenCode-Debrand/actions/workflows/ci.yml/badge.svg)](https://github.com/GreenSison/OpenCode-Debrand/actions/workflows/ci.yml)

OpenCode TUI debranding plugin. It removes OpenCode branding from the terminal
UI and hides model/agent identity where configured.

## Features

- Replaces the home wordmark with **ClosedNuke** in the OpenCode 4x5 lowercase
  block font.
- Hides the home footer version.
- Hides the composer metadata row (`agent · model · provider`).
- Hides the agent and model in assistant turn footers, keeping the elapsed time
  and tok/s; the elapsed time is bold and uses the theme's base color.
- Every feature can be enabled or disabled independently.

This replaces the legacy `opencode-hide-model-footer` plugin.

## Install

After publication:

```bash
opencode plugin add opencode-debrand
```

For local development, copy this directory into the OpenCode global plugin
directory:

```text
~/.config/opencode/plugins/opencode-debrand/
  index.ts
  tui.ts
  footer.ts
```

Then reload the TUI (`/reload`) or restart OpenCode.

## Options

```jsonc
{
  "package": "opencode-debrand",
  "options": {
    // Default: true
    "enabled": true,
    // "custom" = ClosedNuke, "hidden" = no logo, "original" = OpenCode logo.
    // Default: "custom"
    "logo": "custom",
    // Default: true
    "homeVersion": true,
    // Legacy alias for homeVersion.
    "version": true,
    // Hide the composer metadata row. Default: true
    "composer": true,
    // Hide agent/model in assistant turn footers. Default: true
    "assistant": true,
    // Default: false. Writes discovery details to the OS temp directory.
    "debug": false,
    // Default: 100 ms. Scan interval.
    "interval": 100
  }
}
```

Examples:

```jsonc
// Only hide model/agent labels, leave OpenCode branding alone
{
  "logo": "original",
  "homeVersion": false,
  "composer": true,
  "assistant": true
}
```

```jsonc
// Only replace the logo and version
{
  "logo": "custom",
  "homeVersion": true,
  "composer": false,
  "assistant": false
}
```

## How it works

- **Home wordmark:** finds the home logo box from the prompt textarea and the
  `height=3` / `height=1` spacers, verifies that the box actually draws block
  glyphs, hides the original children, and injects a custom
  `BoxRenderable`/`TextRenderable` wordmark. The render context is
  `context.renderer.root.ctx`.
- **Composer row:** finds the box immediately after the prompt textarea that
  has one cell of top padding and `flexShrink: 0`, then hides it only when its
  text names the current agent or model.
- **Assistant footer:** rewrites the footer text, dropping agent/model while
  keeping duration and tok/s; duration is bold and accent-colored. It only
  rewrites a short single-line footer that starts with a known agent name and
  has 2-5 ` · ` parts.
- **Home version:** hides the text matching `context.app.version`.

### Safety guards

Every hide and rewrite is gated so a layout change cannot blank a message:

- Nothing inside a Markdown/Code renderable is ever touched, so assistant prose,
  reasoning, and tool output keep their text. This fixes blank replies that
  still drew list markers.
- The composer row is verified by its live agent/model text, not layout shape
  alone.
- The home wordmark box is verified by its block glyphs before children are
  hidden, so a shared container can never be hidden.

Set `OPENCODE_DEBRAND_DEBUG=1` (or `"debug": true`) to write every hide, rewrite,
and rejected candidate (node class, id, text) to `%TEMP%/opencode-debrand.log`.

The home logo can flash the original OpenCode mark for roughly one frame while
the home screen mounts.

## Caveats

- Uses host renderer internals; a future OpenCode release can change the
  layouts and break the hides.
- The logo replacement is unsupported; if OpenCode changes the home layout,
  the wordmark may not appear.
- The assistant footer rewrite assumes the footer shape
  `Agent · Model · duration · tok/s`; narrow terminal layouts can drop fields.
- VS Code terminal naming/icon setup is separate and not part of this plugin.

## Legacy package

`opencode-hide-model-footer` is now legacy. Its features are included here.
Install `opencode-debrand` instead.

## License

MIT
