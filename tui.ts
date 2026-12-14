import { Plugin } from "@opencode/plugin/tui"
import { setupFooter } from "./footer"
import { BoxRenderable, StyledText, TextAttributes, TextRenderable, Yoga } from "@opentui/core"
import { createEffect } from "solid-js"
import { appendFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const DEFAULT_INTERVAL = 100
const MIN_INTERVAL = 250
const MAX_INTERVAL = 5_000
const MAX_DEPTH = 120

type Options = {
  enabled?: boolean
  /** Replace the home wordmark. Default: "custom". */
  logo?: boolean | "custom" | "hidden" | "original"
  /** Hide the home footer version. Default: true. */
  homeVersion?: boolean
  /** Legacy alias for homeVersion. */
  version?: boolean
  /** Hide the composer metadata row. Default: true. */
  composer?: boolean
  /** Hide the agent, model, and tok/s in assistant turn footers. Default: true. */
  assistant?: boolean
  /** Hide the "ctrl+p commands" hint. Default: true. */
  commands?: boolean
  debug?: boolean
  interval?: number
}

/**
 * The OpenCode wordmark is a 4x5 lowercase block font (plus one ascender row
 * for d and one descender row for p). These glyphs mirror the brand SVG.
 *
 * Row 0 is the ascender row; rows 1-5 are the x-height.
 */
const GLYPHS: Record<string, string[]> = {
  c: ["    ", "████", "█   ", "█   ", "█   ", "████"],
  l: [" ", "█", "█", "█", "█", "█"],
  o: ["    ", "████", "█  █", "█  █", "█  █", "████"],
  s: ["    ", "████", "█   ", "████", "   █", "████"],
  e: ["    ", "████", "█  █", "████", "█   ", "████"],
  d: ["   █", "████", "█  █", "█  █", "█  █", "████"],
  n: ["    ", "███ ", "█  █", "█  █", "█  █", "█  █"],
  u: ["    ", "█  █", "█  █", "█  █", "█  █", "████"],
  k: ["    ", "█   ", "█  █", "███ ", "█  █", "█   "],
}

const WORDMARK = "closednuke"
const SPLIT_AT = 6 // "closed" | "nuke"

function buildWordmark() {
  const rows = ["", "", "", "", "", ""]
  let split = 0
  let column = 0

  for (let index = 0; index < WORDMARK.length; index++) {
    const glyph = GLYPHS[WORDMARK[index]]
    if (!glyph) continue
    if (index > 0) {
      for (let row = 0; row < rows.length; row++) rows[row] += " "
      column += 1
    }
    if (index === SPLIT_AT) split = column
    for (let row = 0; row < rows.length; row++) rows[row] += glyph[row]
    column += glyph[0].length
  }

  return {
    lines: rows.map((line) => line.replace(/\s+$/, "")),
    split,
    width: Math.max(0, ...rows.map((line) => line.replace(/\s+$/, "").length)),
  }
}

const art = buildWordmark()

function childrenOf(node: any): any[] {
  try {
    const children = node?.getChildren?.()
    return Array.isArray(children) ? children : []
  } catch {
    return []
  }
}

function isTextarea(node: any): boolean {
  return Boolean(
    node &&
      typeof node === "object" &&
      "extmarks" in node &&
      "plainText" in node &&
      typeof node.getChildren === "function",
  )
}

function plainText(node: any): string {
  try {
    const chunks = node?.content?.chunks
    if (Array.isArray(chunks)) return chunks.map((chunk: any) => chunk?.text ?? "").join("")
  } catch {}
  return ""
}

function anyText(node: any): string {
  const direct = plainText(node)
  if (direct) return direct
  const root = node?.textNode
  if (!root) return ""
  const gather = (current: any): string => {
    if (!current) return ""
    if (typeof current === "string") return current
    if (typeof current.text === "string") return current.text
    if (Array.isArray(current.children)) return current.children.map(gather).join("")
    return ""
  }
  return gather(root)
}

/** Text of the node or any descendant renderable (containers have no own text). */
function deepText(node: any, depth = 0): string {
  const own = anyText(node)
  if (own) return own
  if (depth >= 8) return ""
  let out = ""
  for (const child of childrenOf(node)) out += deepText(child, depth + 1)
  return out
}

function heightOf(node: any): number | undefined {
  try {
    const value = node?.getHeight?.()
    if (typeof value === "number") return value
    if (value && typeof value === "object" && "value" in value) {
      const parsed = Number((value as { value: unknown }).value)
      if (Number.isFinite(parsed)) return parsed
    }
  } catch {}
  return undefined
}

function colorKey(color: any): string {
  return color ? `${color.r},${color.g},${color.b},${color.a}` : ""
}

function setupDebrand(context: any) {
    const options = context.options as Options
    if (options?.enabled === false) return

    const rawInterval = Number(options?.interval)
    const interval = Number.isFinite(rawInterval)
      ? Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, rawInterval))
      : DEFAULT_INTERVAL
    const logoMode: "custom" | "hidden" | "original" =
      options?.logo === false
        ? "original"
        : options?.logo === "hidden" || options?.logo === "original"
          ? options.logo
          : "custom"
    const homeVersion = options?.homeVersion ?? options?.version ?? true
    const debug = options?.debug === true || process.env.OPENCODE_DEBRAND_DEBUG === "1"
    const logPath = join(tmpdir(), "opencode-debrand.log")

    if (debug) {
      try {
        writeFileSync(logPath, "")
      } catch {}
    }

    const log = (line: string) => {
      if (!debug) return
      try {
        appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`)
      } catch {}
    }

    const logged = new Set<string>()
    const logOnce = (line: string) => {
      if (logged.has(line)) return
      logged.add(line)
      log(line)
    }

    const hiddenVersion = new Set<any>()
    let logoBox: any
    let custom: any
    let lastColors = ""
    let stopped = false
    let scans = 0

    const attached = (node: any): boolean => {
      const root = context.renderer?.root
      if (!root) return false
      let cursor: any = node
      while (cursor) {
        if (cursor === root) return true
        cursor = cursor.parent
      }
      return false
    }

    const findLogoBox = (): any => {
      const root = context.renderer?.root
      if (!root) return undefined
      let result: any

      const visit = (node: any, depth: number) => {
        if (!node || result || depth > MAX_DEPTH) return
        if (isTextarea(node)) {
          let parent = node.parent
          while (parent && !result) {
            const children = childrenOf(parent)
            const h3 = children.findIndex((child) => heightOf(child) === 3)
            const h1 = children.findIndex((child) => heightOf(child) === 1)
            if (h3 >= 0 && h1 > h3 + 1) {
              const candidate = children[h3 + 1]
              if (candidate && candidate !== children[h1] && typeof candidate.getChildren === "function") {
                result = candidate
                return
              }
            }
            parent = parent.parent
          }
        }
        for (const child of childrenOf(node)) visit(child, depth + 1)
      }

      visit(root, 0)
      return result
    }

    const makeLogo = (renderContext: any, muted: any, base: any) => {
      const box = new BoxRenderable(renderContext, {
        id: "opencode-debrand-logo",
        flexDirection: "column",
        flexShrink: 0,
        width: art.width,
        height: art.lines.length,
      } as any)

      for (let index = 0; index < art.lines.length; index++) {
        const line = art.lines[index]
        const left = line.slice(0, art.split)
        const right = line.slice(art.split)
        const chunks: any[] = []
        if (left) {
          chunks.push({
            __isChunk: true as const,
            text: left,
            fg: muted,
            attributes: 0,
          })
        }
        if (right) {
          chunks.push({
            __isChunk: true as const,
            text: right,
            fg: base,
            attributes: TextAttributes.BOLD,
          })
        }
        if (chunks.length === 0) continue

        const text = new TextRenderable(renderContext, {
          id: `opencode-debrand-logo-${index}`,
          content: new StyledText(chunks),
          wrapMode: "none",
          width: art.width,
          height: 1,
          selectable: false,
        } as any)
        box.add(text)
      }

      return box
    }

    const hideOriginalChildren = () => {
      if (!logoBox) return
      for (const child of childrenOf(logoBox)) {
        if (child === custom) continue
        try {
          child.visible = false
        } catch {}
      }
    }

    const ensureLogo = () => {
      if (stopped) return
      if (context.ui.router.current()?.type !== "home") return

      const found = findLogoBox()
      if (!found) {
        logOnce("logo box not found")
        return
      }

      if (found !== logoBox) {
        if (logoBox && custom) {
          try {
            logoBox.remove(custom)
          } catch {}
        }
        if (logoBox) {
          for (const child of childrenOf(logoBox)) {
            try {
              child.visible = true
            } catch {}
          }
        }
        logoBox = found
        custom = undefined
        lastColors = ""
      }

      // Only a box that actually draws the wordmark may have its children
      // hidden. Without this, a layout change could hand us a shared container
      // and hide the entire screen. The wordmark is block glyphs only; any
      // letter or digit means we found the wrong box.
      const wordmark = deepText(found)
      const glyphs = wordmark.replace(/\s+/g, "")
      if (!wordmark.includes("\u2588") || glyphs.length === 0 || /[A-Za-z0-9]/.test(glyphs)) {
        logOnce(
          `logo box rejected id=${JSON.stringify(String(found?.id ?? ""))} text=${JSON.stringify(wordmark.slice(0, 40))}`,
        )
        return
      }

      if (logoMode === "original") {
        if (custom) {
          try {
            logoBox.remove(custom)
          } catch {}
          custom = undefined
        }
        for (const child of childrenOf(logoBox)) {
          try {
            child.visible = true
          } catch {}
        }
        lastColors = ""
        return
      }

      if (logoMode === "hidden") {
        if (custom) {
          try {
            logoBox.remove(custom)
          } catch {}
          custom = undefined
        }
        for (const child of childrenOf(logoBox)) {
          try {
            child.visible = false
          } catch {}
        }
        lastColors = ""
        return
      }

      const muted = context.theme.text.muted
      const base = context.theme.text.base
      const key = `${colorKey(muted)}|${colorKey(base)}`

      if (custom && !custom.isDestroyed && attached(custom) && key === lastColors) {
        hideOriginalChildren()
        return
      }

      const renderContext =
        (context.renderer as any)?.renderContext ?? (context.renderer as any)?.root?.ctx
      if (!renderContext) {
        logOnce(
          `render context unavailable rootCtx=${Boolean((context.renderer as any)?.root?.ctx)} keys=${Object.keys(
            (context.renderer as any) ?? {},
          ).join(",")}`,
        )
        return
      }

      if (custom) {
        try {
          logoBox.remove(custom)
        } catch {}
        custom = undefined
      }

      let next: any
      try {
        next = makeLogo(renderContext, muted, base)
      } catch (error) {
        log(`logo create failed: ${String(error)}`)
        return
      }

      hideOriginalChildren()
      try {
        logoBox.add(next)
        custom = next
        lastColors = key
        log(`logo replaced lines=${art.lines.length} split=${art.split}`)
      } catch (error) {
        log(`logo injection failed: ${String(error)}`)
        for (const child of childrenOf(logoBox)) {
          if (child === custom) continue
          try {
            child.visible = true
          } catch {}
        }
      }
    }

    const hideHomeVersion = () => {
      if (!homeVersion || stopped) return
      if (context.ui.router.current()?.type !== "home") return

      const version = context.app.version
      const visit = (node: any, depth: number) => {
        if (!node || depth > MAX_DEPTH) return
        if (anyText(node) === version) {
          const parent = node.parent
          const target = parent && childrenOf(parent).length === 1 ? parent : node
          if (target.visible !== false) {
            try {
              target.visible = false
              hiddenVersion.add(target)
              log("hid home version")
            } catch {}
          }
        }
        for (const child of childrenOf(node)) visit(child, depth + 1)
      }

      visit(context.renderer?.root, 0)
    }

    const tick = () => {
      if (stopped) return
      scans += 1
      ensureLogo()
      hideHomeVersion()
    }

    tick()
    const timer = setInterval(tick, interval)

    let unregisterApp: (() => void) | undefined
    try {
      unregisterApp = context.ui.slot({
        append: "app",
        render: () => {
          createEffect(() => {
            const route = context.ui.router.current()
            if (route.type !== "home") return
            queueMicrotask(tick)
            setTimeout(tick, 0)
          })
          return null as any
        },
      })
    } catch (error) {
      log(`app slot failed: ${String(error)}`)
    }

    return () => {
      stopped = true
      clearInterval(timer)
      try {
        unregisterApp?.()
      } catch {}
      if (logoBox && custom) {
        try {
          logoBox.remove(custom)
        } catch {}
      }
      if (logoBox) {
        for (const child of childrenOf(logoBox)) {
          try {
            child.visible = true
          } catch {}
        }
      }
      for (const node of hiddenVersion) {
        try {
          node.visible = true
        } catch {}
      }
      log(`stopped scans=${scans}`)
    }
}

export default Plugin.define({
  id: "opencode-debrand",
  setup(context) {
    const cleanupFooter = setupFooter(context, { StyledText, TextAttributes, Yoga })
    const cleanupDebrand = setupDebrand(context)
    return () => {
      try {
        cleanupDebrand?.()
      } catch {}
      try {
        cleanupFooter?.()
      } catch {}
    }
  },
})
