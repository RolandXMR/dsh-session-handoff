/**
 * Shared helpers: configuration, service lookup, message text, and refusals.
 *
 * The plugin has zero runtime dependencies. Every Harness service is reached
 * through `ctx.get` at call time, so installing it never has to satisfy an
 * `@deepseek-ai/*` peer, and a missing optional service disables only the
 * feature that needs it.
 *
 * @module dsh-session-handoff/util
 */

import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'

/** Marker that identifies a message this plugin delivered, and its hop count. */
export const HOP_MARKER = 'via dsh-session-handoff · hop'
/** Only the bracketed first line counts, so a quoted marker in a reply body never does. */
const HOP_PATTERN = /^\[[^\n]*via dsh-session-handoff · hop (\d+)/u

/** Defaults for every tunable value; the profile patch row may override each. */
export const DEFAULTS = Object.freeze({
  allowedRoots: ['~'],
  allowCrossWorkspace: true,
  maxHops: 3,
  minSendIntervalSeconds: 10,
  maxSendsPerMinute: 6,
  maxWaitSeconds: 300,
  maxMessageChars: 8000,
  maxReadChars: 2000,
  maxReplyChars: 8000,
  forwardRequests: true,
  // 0: a held request waits for the sender as long as a question waits for the user.
  answerTimeoutSeconds: 0,
  allowSessionDelete: true,
  trashDeletedSessions: true,
})

/**
 * Sessions deleted in this process. Their Agent can stay resident until DSH
 * restarts, so every tool hides them explicitly.
 */
export const deletedIds = new Set()

/** Whether this process deleted a session. */
export function wasDeleted(sessionId) {
  return deletedIds.has(String(sessionId))
}

/** Whether a row value can replace a default: same type, and a number must be finite and not negative. */
function fits(given, value) {
  if (Array.isArray(value)) return Array.isArray(given) && given.every(item => typeof item === 'string')
  if (typeof value === 'number') return typeof given === 'number' && Number.isFinite(given) && given >= 0
  return typeof given === typeof value
}

/** Merge the row config onto the defaults, keeping only known, well-typed keys. */
export function readConfig(raw) {
  const config = { ...DEFAULTS }
  if (raw !== null && typeof raw === 'object') {
    for (const [key, value] of Object.entries(DEFAULTS)) if (fits(raw[key], value)) config[key] = raw[key]
  }
  return Object.freeze(config)
}

/** A string argument trimmed, or undefined when it is missing or blank. */
export function textArg(value) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text.length === 0 ? undefined : text
}

/** Look up a Host service or fail with a reason the model can relay. */
export function service(ctx, name) {
  const found = ctx.get(name)
  if (found === undefined || found === null) {
    throw new Error(`The "${name}" service is not available in this DSH host, so this operation cannot run here.`)
  }
  return found
}

/**
 * Look up a service as one Agent sees it. Preset-scoped services such as
 * `compaction` live on the Agent's context, not on the plugin's Host context.
 */
export function agentService(ctx, agent, name) {
  let found
  try { found = agent?.ctx?.get?.(name) } catch { found = undefined }
  return found ?? service(ctx, name)
}

/** The calling top-level Agent, or a refusal. */
export function callerOf(exec) {
  const agent = exec?.agent
  if (agent === undefined || typeof agent.id !== 'string') {
    throw new Error('session-handoff tools run only inside a conversation.')
  }
  if (!isTopLevel(agent)) {
    throw new Error('session-handoff tools are not available to subagents.')
  }
  return agent
}

/** Whether an Agent is an ordinary top-level session rather than a subagent. */
export function isTopLevel(agent) {
  const header = agent?.session?.header
  if (header === undefined) return false
  return header.origin !== 'subagent' && !(Number(header.delegationDepth ?? 0) > 0)
}

/** Concatenate the text blocks of one message content array. */
export function contentText(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text')
    .map(block => String(block.text ?? ''))
    .join('\n')
    .trim()
}

/** Cut text to a bound and say so, never splitting a surrogate pair. */
export function bound(text, max, cutNote = (count) => `[… ${count} more characters cut]`) {
  const value = String(text ?? '')
  if (value.length <= max) return { text: value, truncated: false }
  let end = max
  const last = value.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return { text: `${value.slice(0, end)}\n${cutNote(value.length - end)}`, truncated: true }
}

/** UTC wall clock for a frame line: `2026-12-08 13:18:32Z`. */
export function stampTime(ms) {
  const iso = new Date(typeof ms === 'number' ? ms : Date.now()).toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}Z`
}

/** Expand `~`, require an absolute path, and normalize it. */
export function absolutePath(input) {
  const raw = String(input ?? '').trim()
  if (raw.length === 0) throw new Error('A path is required.')
  const expanded = raw === '~' ? homedir() : raw.startsWith('~/') ? resolve(homedir(), raw.slice(2)) : raw
  if (!isAbsolute(expanded)) throw new Error(`"${raw}" is not an absolute path.`)
  return resolve(expanded)
}

/**
 * Resolve symlinks through the nearest existing ancestor, so a path that does
 * not exist yet compares correctly with real roots (macOS /var → /private/var).
 */
export function realOrSelf(path) {
  const rest = []
  let current = path
  for (;;) {
    try { return join(realpathSync(current), ...rest.reverse()) } catch { /* climb */ }
    const parent = dirname(current)
    if (parent === current) return path
    rest.push(basename(current))
    current = parent
  }
}

/** Whether `path` lies at or under one of the configured roots. */
export function insideRoots(path, roots) {
  const target = realOrSelf(path)
  return roots.some(root => {
    const base = realOrSelf(absolutePath(root))
    return target === base || target.startsWith(base.endsWith(sep) ? base : base + sep)
  })
}

/**
 * Whether two paths name the same directory, symlinks included. macOS reports
 * `/tmp` and `/private/tmp` for one directory, and workspace rows and session
 * headers can disagree on which spelling the user opened.
 */
export function sameDirectory(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  return left === right || realOrSelf(left) === realOrSelf(right)
}

/** Deep-freeze a plain JSON value. */
function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/**
 * One durable peer message. It uses Harness's own `agent-message` source
 * (the shape `send_message` between agents writes), so the target renders it
 * as a message from another agent and never counts it as human input.
 */
export function peerMessage(senderId, text) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'agent-message', form: 'relay', senderSessionId: senderId },
  })
}

/**
 * Highest peer-message hop admitted in the current turn (0 when none).
 *
 * The scan covers every user-role message since the latest `turn/start`,
 * because DSH appends context messages (runtime context, skill catalog,
 * time) after the message that opened the turn.
 */
export function currentHop(session) {
  let events
  try { events = session.ownEvents() } catch { return 0 }
  let hop = 0
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event?.type === 'turn/start') break
    if (event?.type !== 'user/message') continue
    const message = event.data
    if (message?.source?.kind !== 'agent-message') continue
    const match = HOP_PATTERN.exec(contentText(message.content))
    if (match !== null) hop = Math.max(hop, Number(match[1]))
  }
  return hop
}

/** The DSH home: `$DSH_HOME` when set, else `~/.dsh`. */
export function dshHome() {
  const configured = process.env.DSH_HOME?.trim()
  return configured === undefined || configured === '' ? join(homedir(), '.dsh') : configured
}

/** Write a file whole or not at all: a temporary file, then a rename. */
export function writeFileAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, text)
  renameSync(temporary, file)
}

/**
 * One JSON cache file under the DSH home, written a moment after it changes
 * (so a burst of changes costs one write) and synchronously on unload, the only
 * write an unload lets finish. `serialize` returns the text to store.
 */
export class JsonFile {
  #ctx
  #file
  #serialize
  #delay
  #timer
  #dirty = false

  constructor(ctx, file, serialize, delay = 3000) {
    this.#ctx = ctx
    this.#file = file
    this.#serialize = serialize
    this.#delay = delay
  }

  /** The stored value, or undefined when there is none or it does not parse. */
  read() {
    try { return JSON.parse(readFileSync(this.#file, 'utf8')) } catch { return undefined }
  }

  /** Mark a change that rides along with the next write instead of causing one. */
  touch() {
    this.#dirty = true
  }

  /** Mark a change and write it soon. */
  changed() {
    this.#dirty = true
    if (this.#timer !== undefined) return
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      this.#save().catch(error => this.#ctx.logger?.warn?.(`session-handoff: ${basename(this.#file)} not saved: ${errorText(error)}`))
    }, this.#delay)
    this.#timer.unref?.()
  }

  async #save() {
    this.#dirty = false
    const text = this.#serialize()
    await mkdir(dirname(this.#file), { recursive: true })
    const temporary = `${this.#file}.${process.pid}.async.tmp`
    await writeFile(temporary, text)
    await rename(temporary, this.#file)
  }

  /** Write now if anything changed. For unload. */
  flush() {
    clearTimeout(this.#timer)
    this.#timer = undefined
    if (!this.#dirty) return
    this.#dirty = false
    try {
      writeFileAtomic(this.#file, this.#serialize())
    } catch (error) {
      this.#ctx.logger?.warn?.(`session-handoff: ${basename(this.#file)} not saved: ${errorText(error)}`)
    }
  }
}

/** Collapse whitespace into one line and cut it with an ellipsis; null when empty. */
export function oneLine(text, max = 220) {
  if (text === undefined || text === null) return null
  const flat = String(text).replace(/\s+/gu, ' ').trim()
  if (flat.length === 0) return null
  if (flat.length <= max) return flat
  let end = max - 1
  const last = flat.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return `${flat.slice(0, end).trimEnd()}…`
}

/** ISO 8601 UTC timestamp. */
export function isoTime(ms) {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

/** Error text without stack noise. */
export function errorText(error) {
  if (error instanceof Error) return error.message
  if (error !== null && typeof error === 'object' && typeof error.message === 'string') return error.message
  return String(error)
}

/** Sleep that observes cancellation. */
export function sleep(ms, signal) {
  return new Promise((resolveSleep, reject) => {
    if (signal?.aborted) { reject(signal.reason); return }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolveSleep() }, ms)
    const onAbort = () => { clearTimeout(timer); reject(signal.reason) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
