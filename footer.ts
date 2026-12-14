import { appendFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

let YogaRef: any

const DEFAULT_INTERVAL = 250
const MIN_INTERVAL = 100
const MAX_INTERVAL = 10_000
const ASSISTANT_INTERVAL = 1000
const MAX_DEPTH = 500
const MAX_FOOTER_LENGTH = 200

const DURATION = /^\d[\d.]*\s*(?:ms|s|m|h)(?:\s+\d[\d.]*\s*(?:ms|s|m|h))*$/

/**
 * Live agent and model labels, refreshed at the start of each scan. They let the
 * footer and composer heuristics prove a node really is UI chrome before it is
 * hidden or rewritten. Empty until the TUI data has synced; when empty the
 * heuristics fall back to their older shape-only checks.
 */
let knownAgents: string[] = []
let knownModels: string[] = []
let currentAgent = ""
let currentModel = ""

type Options = {
  /** Set to false to disable the plugin without removing it. */
  enabled?: boolean
  /** How often to look for a new prompt, in milliseconds. */
  interval?: number
  /** Write discovery details to a log file. */
  debug?: boolean
  /** Hide the agent, model, and tok/s in assistant turn footers. Default: true. */
  assistant?: boolean
  /** Hide the composer metadata row. Default: true. */
  composer?: boolean
  /** Hide the "ctrl+p commands" hint. Default: true. */
  commands?: boolean
}

function paddingTop(node: any): number | undefined {
  try {
    const value = node?.getPadding?.(YogaRef?.Edge?.Top)
    if (typeof value === "number") return value
    if (value && typeof value === "object" && "value" in value) {
      const parsed = Number((value as { value: unknown }).value)
      if (Number.isFinite(parsed)) return parsed
    }
  } catch {}
  return undefined
}

function flexShrink(node: any): number | undefined {
  try {
    const value = node?.getFlexShrink?.()
    if (typeof value === "number") return value
  } catch {}
  return undefined
}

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

function nextSibling(node: any): any | undefined {
  const parent = node?.parent
  if (!parent) return undefined
  const siblings = childrenOf(parent)
  const index = siblings.indexOf(node)
  if (index < 0) return undefined
  return siblings[index + 1]
}

/**
 * The composer metadata row is the box rendered immediately after the prompt
 * textarea. In current OpenCode versions it has one cell of top padding and
 * does not shrink.
 *
 * Older or newer layouts may drop the shrink flag, so also accept a padded
 * single-child wrapper whose child has the agent and model group inside it.
 */
function looksLikeMetadataRow(node: any): boolean {
  if (!node || paddingTop(node) !== 1) return false
  if (insideRichText(node)) return false

  // Never hide a row that plausibly holds transcript text: it must be a single
  // short line that names the current agent or model.
  const text = deepText(node).trim()
  if (!text || text.length > MAX_FOOTER_LENGTH || text.includes("\n")) return false
  const lower = text.toLowerCase()
  const exact = [currentAgent, currentModel].filter(Boolean)
  if (exact.length > 0) {
    if (!exact.some((name) => lower.includes(name.toLowerCase()))) return false
  } else {
    const known = [...knownAgents, ...knownModels].filter(Boolean)
    if (known.length > 0 && !known.some((name) => lower.includes(name.toLowerCase()))) return false
  }

  if (flexShrink(node) === 0) return true
  const children = childrenOf(node)
  if (children.length !== 1) return false
  return childrenOf(children[0]).length >= 2
}

function plainText(node: any): string {
  try {
    const chunks = node?.content?.chunks
    if (Array.isArray(chunks)) return chunks.map((chunk: any) => chunk?.text ?? "").join("")
  } catch {}
  return ""
}

function sameColor(a: any, b: any): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a
}

/**
 * Rich text renderables (including assistant footers) keep their spans in a
 * TextNodeRenderable tree. `content` may be empty until a lifecycle pass, so
 * walk the tree as a fallback.
 */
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

/**
 * Text of the node or any descendant renderable. Containers (the composer
 * metadata row, the home wordmark) have no text of their own, so a shallow
 * read would report "" and make the heuristics reject valid chrome.
 */
function deepText(node: any, depth = 0): string {
  const own = anyText(node)
  if (own) return own
  if (depth >= 8) return ""
  let out = ""
  for (const child of childrenOf(node)) {
    out += deepText(child, depth + 1)
    if (out.length > MAX_FOOTER_LENGTH * 2) return out
  }
  return out
}

function nodeLabel(node: any): string {
  const name = String(node?.constructor?.name ?? "node")
  return `${name}#${String(node?.id ?? "")}`
}

/**
 * Markdown prose, reasoning, and code are drawn by rich-text renderables. A
 * footer/hint heuristic must never hide or rewrite anything inside one, or a
 * message body can lose its text while its list markers stay visible.
 */
function insideRichText(node: any): boolean {
  let cursor = node
  let depth = 0
  while (cursor && depth < 65) {
    const name = String(cursor?.constructor?.name ?? "")
    if (/markdown|code|syntax/i.test(name)) return true
    if ("syntaxStyle" in cursor || "filetype" in cursor) return true
    if ("taskMarkers" in cursor || "tableOptions" in cursor || "concealCode" in cursor) return true
    cursor = cursor.parent
    depth += 1
  }
  return false
}

function describe(node: any): string {
  return [
    `id=${JSON.stringify(String(node?.id ?? ""))}`,
    `children=${childrenOf(node).length}`,
    `padTop=${paddingTop(node)}`,
    `shrink=${flexShrink(node)}`,
    plainText(node) ? `text=${JSON.stringify(plainText(node).slice(0, 60))}` : "",
  ]
    .filter(Boolean)
    .join(" ")
}

/**
 * Assistant turn footers look like:
 *
 *   Build · DeepSeek V4.1 Flash · 43.2s · 59.0 tok/s
 *
 * At narrow widths OpenCode drops the model and/or duration. Identify the row
 * by the title-cased agent at the start plus a duration or tok/s segment.
 */
function footerParts(plain: string): string[] | undefined {
  if (!plain || plain.length > MAX_FOOTER_LENGTH || plain.includes("\n")) return undefined
  // Reject anything that looks like Markdown prose rather than a footer row.
  if (plain.includes("`") || plain.includes("**") || plain.trimStart().startsWith("#")) return undefined
  const parts = plain.split(" · ")
  if (parts.length < 2 || parts.length > 5) return undefined
  const hasDuration = parts.some((part) => DURATION.test(part))
  const hasTok = parts.some((part) => part.includes("tok/s"))
  if (!hasDuration && !hasTok) return undefined
  const first = parts[0] ?? ""
  if (!DURATION.test(first)) {
    const known = knownAgents.filter(Boolean)
    if (known.length > 0) {
      if (!known.some((name) => name.toLowerCase() === first.toLowerCase())) return undefined
    } else if (!/^[A-Z][\w .-]{0,24}$/.test(first)) return undefined
  }
  return parts
}

export function setupFooter(context: any, deps: { StyledText: any; TextAttributes: any; Yoga: any }) {
    YogaRef = deps.Yoga
    const StyledText = deps.StyledText
    const TextAttributes = deps.TextAttributes
    const options = context.options as Options
    if (options?.enabled === false) return

    const rawInterval = Number(options?.interval)
    const interval = Number.isFinite(rawInterval)
      ? Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, rawInterval))
      : DEFAULT_INTERVAL
    const debug = options?.debug === true || process.env.OPENCODE_DEBRAND_DEBUG === "1"
    const assistant = options?.assistant !== false
    const composer = options?.composer !== false
    const commands = options?.commands !== false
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

    // The palette hint is drawn as "<shortcut> commands". Match the live
    // shortcut instead of assuming ctrl+p.
    let hint = "ctrl+p commands"

    /** Refresh the agent/model labels and palette hint the heuristics rely on. */
    const refreshKnown = () => {
      try {
        const shortcut = context.keymap?.shortcuts?.("command.palette.show")?.[0]
        if (shortcut) hint = `${shortcut} commands`
      } catch {}
      try {
        const location = context.location ?? context.data.location.default()
        const agents = context.data.location.agent.list(location) ?? []
        const models = context.data.location.model.list(location) ?? []
        knownAgents = agents
          .flatMap((agent: any) => [String(agent?.name ?? ""), String(agent?.id ?? "")])
          .filter(Boolean)
        knownModels = models
          .flatMap((model: any) => [String(model?.name ?? ""), String(model?.id ?? "")])
          .filter(Boolean)

        const route = context.ui.router.current()
        const sessionID = route?.type === "session" ? route.sessionID : undefined
        const session = sessionID ? context.data.session.get(sessionID) : undefined
        const agentID = String(session?.agent ?? "")
        const modelID = String(session?.model?.id ?? "")
        const providerID = String(session?.model?.providerID ?? "")
        const model = models.find(
          (item: any) => item?.id === modelID && (!providerID || item?.providerID === providerID),
        )
        currentAgent = agentID
        currentModel = String(model?.name ?? modelID)
      } catch {
        knownAgents = []
        knownModels = []
        currentAgent = ""
        currentModel = ""
      }
    }

    const hidden = new Set<any>()
    const hiddenText = new Set<any>()
    const originalText = new Map<any, string>()
    const rewritten = new WeakSet<any>()
    let current: any
    let stopped = false
    let scans = 0
    let found = 0
    let assistantScans = 0
    let assistantRewrites = 0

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

    const hideCommandsHint = (node: any) => {
      if (!commands || !node || isTextarea(node) || node.visible === false) return
      if (insideRichText(node)) return
      if (anyText(node).trim() !== hint) return
      node.visible = false
      hiddenText.add(node)
      const sibling = nextSibling(node)
      if (sibling) {
        const text = anyText(sibling).trim()
        if (text === "·" || text === "•" || text === "|") {
          sibling.visible = false
          hiddenText.add(sibling)
        }
      }
      log(`commands hint hidden (${nodeLabel(node)})`)
    }

    const scan = () => {
      if (stopped || !composer) return
      if (current && !current.isDestroyed && current.visible === false && attached(current)) return

      refreshKnown()
      scans += 1
      let match: any
      let textareas = 0

      const visit = (node: any, depth: number) => {
        if (!node || match || depth > MAX_DEPTH) return
        hideCommandsHint(node)
        if (isTextarea(node)) {
          textareas += 1
          const candidate = nextSibling(node)
          if (candidate && looksLikeMetadataRow(candidate)) {
            match = candidate
            return
          }
          if (candidate && scans <= 3) {
            log(
              `metadata rejected ${nodeLabel(candidate)} ${describe(candidate)} text=${JSON.stringify(
                deepText(candidate).trim().slice(0, 80),
              )} agent=${JSON.stringify(currentAgent)} model=${JSON.stringify(currentModel)}`,
            )
          }
          if (scans <= 5) log(`textarea ${describe(node)} -> ${candidate ? describe(candidate) : "no next sibling"}`)
        }
        for (const child of childrenOf(node)) visit(child, depth + 1)
      }

      try {
        visit(context.renderer?.root, 0)
      } catch (error) {
        log(`scan error: ${String(error)}`)
      }

      if (match) {
        if (match.visible !== false) {
          match.visible = false
          hidden.add(match)
          current = match
          found += 1
          log(`hidden ${nodeLabel(match)} ${describe(match)}`)
        }
        return
      }

      if (scans <= 5) log(`scan ${scans}: ${textareas} textarea(s), no model row`)
    }

    const rewriteAssistantFooter = (node: any) => {
      if (!node || isTextarea(node)) return
      if (insideRichText(node)) return

      const plain = anyText(node)
      if (rewritten.has(node)) {
        const chunks = node.content?.chunks
        if (Array.isArray(chunks) && chunks.length > 0 && !footerParts(plain)) {
          const accent = context.theme.text.base
          const muted = context.theme.text.muted
          const next = chunks.map((chunk: any, index: number) => {
            const desired = index === 0 && DURATION.test(chunk?.text ?? "") ? accent : muted
            return sameColor(chunk?.fg, desired) ? chunk : { ...chunk, fg: desired }
          })
          if (next.some((chunk: any, index: number) => chunk !== chunks[index])) {
            try {
              node.content = new StyledText(next)
              log(`assistant footer recolored ${nodeLabel(node)}`)
            } catch {}
          }
          return
        }
        rewritten.delete(node)
      }

      const parts = footerParts(plain)
      if (!parts) {
        const tail = plain.split(" · ").pop() ?? ""
        if (plain.includes(" · ") && DURATION.test(tail) && plain.length < 120) {
          logOnce(
            `footer rejected ${nodeLabel(node)} ${JSON.stringify(plain)} agents=${JSON.stringify(
              knownAgents.slice(0, 6),
            )}`,
          )
        }
        return
      }

      const remainingParts = parts.filter((part, index) => {
        if (DURATION.test(part)) return true
        if (part.includes("tok/s")) return false
        if (index === 0 && !DURATION.test(parts[0] ?? "")) return false
        if (index === 1 && !DURATION.test(parts[0] ?? "")) return false
        return index > 1 || DURATION.test(parts[0] ?? "")
      })
      const remaining = remainingParts.join(" · ")
      if (!remaining) {
        if (node.visible !== false) {
          node.visible = false
          hiddenText.add(node)
          log(`assistant footer hidden ${nodeLabel(node)} ${JSON.stringify(plain)}`)
        }
        return
      }
      if (remaining === plain) return

      const chunks = node.content?.chunks
      const last = Array.isArray(chunks) ? (chunks[chunks.length - 1] ?? {}) : {}
      const muted = last.fg ?? context.theme.text.muted
      const accent = context.theme.text.base
      const next: any[] = []
      remainingParts.forEach((part, index) => {
        if (index > 0) {
          next.push({
            __isChunk: true as const,
            text: " · ",
            fg: muted,
            bg: last.bg,
            attributes: 0,
            link: last.link,
          })
        }
        const duration = DURATION.test(part)
        next.push({
          __isChunk: true as const,
          text: part,
          fg: duration ? accent : muted,
          bg: last.bg,
          attributes: duration ? TextAttributes.BOLD : 0,
          link: last.link,
        })
      })
      if (!originalText.has(node)) originalText.set(node, plain)
      try {
        node.content = new StyledText(next)
        rewritten.add(node)
        assistantRewrites += 1
        log(`assistant footer ${nodeLabel(node)} ${JSON.stringify(plain)} -> ${JSON.stringify(remaining)}`)
      } catch (error) {
        log(`assistant footer rewrite failed: ${String(error)}`)
      }
    }

    const scanAssistant = () => {
      if (stopped) return
      refreshKnown()
      assistantScans += 1
      const visit = (node: any, depth: number) => {
        if (!node || depth > MAX_DEPTH) return
        hideCommandsHint(node)
        rewriteAssistantFooter(node)
        for (const child of childrenOf(node)) visit(child, depth + 1)
      }
      try {
        visit(context.renderer?.root, 0)
      } catch (error) {
        log(`assistant scan error: ${String(error)}`)
      }
    }

    scan()
    const timer = setInterval(scan, interval)

    let assistantTimer: ReturnType<typeof setInterval> | undefined
    const stops: Array<() => void> = []
    if (assistant) {
      scanAssistant()
      assistantTimer = setInterval(scanAssistant, ASSISTANT_INTERVAL)
      for (const event of ["session.step.ended", "session.step.failed", "session.retry.scheduled"] as const) {
        try {
          stops.push(context.data.on(event, () => setTimeout(scanAssistant, 60)))
        } catch {}
      }
    }

    return () => {
      stopped = true
      clearInterval(timer)
      if (assistantTimer) clearInterval(assistantTimer)
      for (const stop of stops) {
        try {
          stop()
        } catch {}
      }
      for (const row of hidden) {
        try {
          row.visible = true
        } catch {}
      }
      for (const node of hiddenText) {
        try {
          node.visible = true
        } catch {}
      }
      for (const [node, text] of originalText) {
        try {
          if (node && !node.isDestroyed) {
            node.content = new StyledText([
              {
                __isChunk: true as const,
                text,
                fg: context.theme.text.muted,
                attributes: 0,
              },
            ])
          }
        } catch {}
      }
      log(
        `stopped (scans=${scans}, hidden=${found}, assistantScans=${assistantScans}, assistantRewrites=${assistantRewrites})`,
      )
    }
}
