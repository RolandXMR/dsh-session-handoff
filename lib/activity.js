/**
 * The activity log behind the Sessions card's Activity view: one line for
 * everything a session does to another through this plugin, in the order it
 * happened.
 *
 *   create     A created B (and the workspace it went to)
 *   send       A sent B a message
 *   reply      B's turn on A's message ended: completed, failed, or cancelled
 *   request    B asked A to approve a tool or answer a question
 *   answer     A answered that request, or passed it to the user
 *   command    A compacted B, or switched its model or permission preset
 *   archive, unarchive, delete
 *
 * Each entry is written where the thing happens, not read back from the
 * transcripts: a reply a waiting session_send returned inline, a session that
 * was created, and a command leave no message in any log. The handoff history
 * (lib/board.js) still covers what happened before this log existed, and
 * `since` says where that boundary lies.
 *
 * Stored as `session-handoff/activity.json` under the DSH home.
 *
 * @module dsh-session-handoff/activity
 */

import { join } from 'node:path'
import { JsonFile, dshHome, isoTime, oneLine } from './util.js'

export const ACTIVITY_KINDS = Object.freeze(['create', 'send', 'reply', 'request', 'answer', 'command', 'archive', 'unarchive', 'delete'])

/** Entries kept (newest win) and how far back they reach. */
const MAX_ENTRIES = 1000
const KEEP_DAYS = 60

/** Entries one board read carries. */
const SNAPSHOT_LIMIT = 500

/** Text fields cut to one preview line. */
const TEXT_FIELDS = ['text', 're']

/** Stand-in for tests and hosts that never installed a log. */
export const NO_ACTIVITY = Object.freeze({ record() {} })

export class ActivityLog {
  #store
  /** Oldest first. */
  #entries = []
  /** When this log began: handoffs before it come from the transcripts. */
  #since = Date.now()
  #counter = 0
  /**
   * Session id → the last title an entry carried. A session created a moment
   * ago may not be listed under its title yet when its first message and reply
   * are recorded; the create entry already knew it.
   */
  #titles = new Map()

  constructor(ctx, file = join(dshHome(), 'session-handoff', 'activity.json')) {
    this.#store = new JsonFile(ctx, file, () => this.#serialized(), 1000)
    const data = this.#store.read()
    if (data?.version === 1) {
      if (Number.isFinite(data.since)) this.#since = data.since
      if (Array.isArray(data.entries)) {
        this.#entries = data.entries.filter(entry => typeof entry?.id === 'string' && ACTIVITY_KINDS.includes(entry.kind) && Number.isFinite(entry.at))
        for (const entry of this.#entries) this.#learnTitles(entry)
      }
    } else {
      // The first run writes the boundary at once, so a reload cannot move it.
      this.#store.changed()
    }
    ctx.effect?.(() => () => this.#store.flush(), 'session-handoff: activity lifetime')
  }

  /**
   * Add one entry: `kind`, `from`, `to`, and whatever else says what happened.
   * Never throws: the action it describes has already happened.
   */
  record({ kind, from, to, ...rest }) {
    if (!ACTIVITY_KINDS.includes(kind) || typeof from !== 'string' || typeof to !== 'string') return
    const at = Date.now()
    const entry = { id: `${at.toString(36)}-${(this.#counter++).toString(36)}`, at, kind, from, to }
    for (const [key, value] of Object.entries(rest)) {
      if (value === undefined || value === null || value === '') continue
      entry[key] = TEXT_FIELDS.includes(key) ? oneLine(value) : value
    }
    for (const [id, key] of [[from, 'fromTitle'], [to, 'toTitle']]) {
      if (entry[key] === undefined && this.#titles.has(id)) entry[key] = this.#titles.get(id)
    }
    this.#learnTitles(entry)
    this.#entries.push(entry)
    if (this.#entries.length > MAX_ENTRIES + 100) this.#trim()
    this.#store.changed()
  }

  #learnTitles(entry) {
    if (typeof entry.fromTitle === 'string') this.#titles.set(entry.from, entry.fromTitle)
    if (typeof entry.toTitle === 'string') this.#titles.set(entry.to, entry.toTitle)
  }

  #trim() {
    const oldest = Date.now() - KEEP_DAYS * 86_400_000
    this.#entries = this.#entries.filter(entry => entry.at >= oldest).slice(-MAX_ENTRIES)
  }

  #serialized() {
    this.#trim()
    return JSON.stringify({ version: 1, since: this.#since, entries: this.#entries })
  }

  /** What the board carries: the boundary and the newest entries, newest first. */
  snapshot(limit = SNAPSHOT_LIMIT) {
    return {
      since: isoTime(this.#since),
      entries: this.#entries.slice(-limit).reverse().map(({ at, ...entry }) => ({ ...entry, at: isoTime(at) })),
    }
  }
}
