// Offline smoke test against mocked Host services. Run: node test/smoke.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

const delivered = []
function fakeAgent(id, cwd, extra = {}) {
  const events = []
  return {
    id,
    session: { header: { id, cwd, agentPreset: 'standard', delegationDepth: 0, ...extra }, ownEvents: () => events },
    events,
    followup: m => delivered.push({ to: id, m, mode: 'queue' }),
    steer: m => delivered.push({ to: id, m, mode: 'steer' }),
    ctx: { get: name => (name === 'compaction' ? { compactNow: async () => ({ shadowedSeqs: [1, 2, 3], shadowedTokenCount: 500 }) } : undefined) },
  }
}
const A = fakeAgent('session-a', '/w/one')
const B = fakeAgent('session-b', '/w/two')
const C = fakeAgent('session-c', '/w/two', { origin: 'subagent', delegationDepth: 1 })
const agents = { 'session-a': A, 'session-b': B, 'session-c': C }
const workspaces = [
  { id: 'ws1', path: '/w/one', title: 'one', sessionIds: ['session-a'] },
  { id: 'ws2', path: '/w/two', title: 'two', sessionIds: ['session-b', 'session-old'] },
]
let goal
const services = {
  sessionController: {
    list: async () => ({ items: [
      { sessionId: 'session-a', updatedAt: 3, running: true, blank: false, cwd: '/w/one', projections: { values: { title: 'Alpha' } } },
      { sessionId: 'session-b', updatedAt: 2, running: false, blank: false, cwd: '/w/two', projections: { values: { title: 'Beta' } } },
      { sessionId: 'session-old', updatedAt: 1, running: false, blank: false, cwd: '/w/two' },
      { sessionId: 'session-c', updatedAt: 4, running: false, blank: false, origin: 'subagent', cwd: '/w/two' },
      { sessionId: 'session-blank', updatedAt: 5, running: false, blank: true },
    ] }),
    resolveAgent: async id => (agents[id] ? { agent: agents[id] } : { error: { message: 'not found' } }),
    events: async () => ({ hasMore: true, records: [
      { type: 'event', event: { type: 'user/message', seq: 8, time: 1, data: { content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 9, time: 2, data: { message: { content: [{ type: 'reasoning', text: 'hmm' }, { type: 'text', text: 'hi there' }] } } } },
      { type: 'event', event: { type: 'user/message', seq: 8.5, time: 1, data: { content: [{ type: 'text', text: '<system-reminder>ctx' }], source: { kind: 'runtime-context', form: 'snapshot' } } } },
      { type: 'event', event: { type: 'user/message', seq: 8.6, time: 1, data: { content: [{ type: 'text', text: 'skills' }], source: { kind: 'skill-catalog', form: 'catalog' } } } },
      { type: 'event', event: { type: 'tool/call', seq: 10, time: 3, data: { name: 'bash', arguments: '{"command":"ls"}' } } },
    ] }),
    state: async () => ({ cursor: 10, running: false, active: true, queue: [], pendingInput: [] }),
    wait: async () => ({ reason: 'idle', state: {}, output: { truncated: false, records: [
      { type: 'event', event: { type: 'assistant/message', seq: 12, data: { message: { content: [{ type: 'text', text: 'done!' }] } } } },
    ] } }),
    create: async req => { agents['session-new'] = fakeAgent('session-new', '/tmp'); return { sessionId: 'session-new', agentPreset: req.agentPreset } },
    rename: async () => ({}),
  },
  workspaceRegistry: {
    list: () => workspaces,
    archivedSessionIds: ['session-old'],
    pinnedSessionIds: ['session-b'],
    resolveByPath: async p => workspaces.find(w => w.path === p),
    create: async p => { const w = { id: 'ws-new', path: p, title: null, sessionIds: [] }; workspaces.push(w); return w },
  },
  sessions: { flush: async () => true },
  agents: { withoutInitiator: fn => fn() },
  goals: {
    get: () => goal,
    create: (_a, r) => (goal = { id: 'g1', revision: 1, objective: r.objective, phase: 'active', roundsStarted: 0, maxGoalRounds: 10 }),
    clear: () => { goal = undefined },
    pause: () => { throw new Error('should be refused') },
  },
}
const tools = new Map()
const ctx = {
  get: name => services[name],
  effect: fn => fn(),
  tools: { register: (def, opts) => { tools.set(def.name, { def, opts }); return () => {} } },
}
apply(ctx, { allowedRoots: [tmpdir(), '~'], minSendIntervalSeconds: 10 })
assert.deepEqual([...tools.keys()].sort(), ['session_command', 'session_create', 'session_list', 'session_read', 'session_send'])
assert.equal(tools.get('session_list').opts.when({ agent: C }), false, 'hidden from subagents')
assert.equal(tools.get('session_list').opts.when({ agent: A }), true)

const signal = new AbortController().signal
const call = (name, args, agent = A, callId = Math.random().toString(36)) => tools.get(name).def.execute(args, { agent, signal, callId })

const listed = await call('session_list', {})
assert.deepEqual(listed.sessions.map(s => s.id), ['session-a', 'session-b'])
assert.equal(listed.sessions[0].isSelf, true)
assert.equal(listed.workspaces.length, 2)
assert.equal((await call('session_list', { include_archived: true })).total, 3)
assert.equal((await call('session_list', { workspace: '/w/two', status: 'idle' })).sessions[0].id, 'session-b')

const read = await call('session_read', { session_id: 'session-b', include_tools: true })
assert.deepEqual(read.messages.map(m => m.role), ['user', 'assistant', 'tool-call'])
assert.equal(read.messages[1].text, 'hi there')
assert.equal(read.nextBeforeSeq, 8)

await assert.rejects(call('session_send', { session_id: 'session-a', text: 'x' }), /own session/)
await assert.rejects(call('session_send', { session_id: 'session-old', text: 'x' }), /archived/)
await assert.rejects(call('session_send', { session_id: 'session-c', text: 'x' }), /subagent/)
const sent = await call('session_send', { session_id: 'session-b', text: 'please do X', wait_seconds: 5 }, A, 'call-1')
assert.equal(sent.delivered, true)
assert.equal(sent.reply[0].text, 'done!')
assert.equal(delivered.at(-1).m.source.kind, 'agent-message')
assert.match(delivered.at(-1).m.content[0].text, /via session-handoff · hop 1\/3/)
assert.match(delivered.at(-1).m.content[0].text, /sender is waiting/)
assert.equal((await call('session_send', { session_id: 'session-b', text: 'please do X' }, A, 'call-1')).replayed, true, 'retry dedupe')
await assert.rejects(call('session_send', { session_id: 'session-b', text: 'again' }), /Rate limit/)

// Hop limit: B's latest user message is a hop-3 peer message.
// Real order: turn/start, the peer message, then context messages DSH appends.
B.events.push(
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: { source: { kind: 'agent-message' }, content: [{ type: 'text', text: '[Message from x via session-handoff · hop 3/3]' }] } },
  { type: 'user/message', data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'ctx' }] } },
  { type: 'user/message', data: { source: { kind: 'time-context' }, content: [{ type: 'text', text: 'time' }] } },
)
await assert.rejects(call('session_send', { session_id: 'session-a', text: 'loop' }, B), /Hop limit/)
// A new turn with a hop-1 peer message sends at hop 2.
const D = fakeAgent('session-d', '/w/two')
agents['session-d'] = D
D.events.push(
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: { source: { kind: 'agent-message' }, content: [{ type: 'text', text: '[Message from y via session-handoff · hop 1/3]' }] } },
  { type: 'user/message', data: { source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: 'skills' }] } },
)
assert.equal((await call('session_send', { session_id: 'session-a', text: 'reply' }, D)).hop, 2)

const dir = join(mkdtempSync(join(tmpdir(), 'dsh-sh-')), 'new', 'project')
await assert.rejects(call('session_create', { path: dir }), /does not exist/)
await assert.rejects(call('session_create', { path: '/etc/forbidden' }), /outside the allowed roots/)
const created = await call('session_create', { path: dir, create_directory: true, title: 'T', message: 'start' })
assert.equal(existsSync(dir), true)
assert.equal(created.workspace.created, true)
assert.equal(created.sessionId, 'session-new')
assert.equal(created.delivered, true, JSON.stringify(created))
assert.equal(created.agentPreset, 'standard')
const ptc = await call('session_create', { path: dir, preset: 'ptc' })
assert.equal(ptc.agentPreset, 'ptc')

assert.equal((await call('session_command', { session_id: 'session-b', command: 'compact' })).status, 'success', 'fallback: agent-scoped compaction')
// Preferred path: the command runtime resolves /compact in the target's scope.
const runs = []
services.commands = {
  find: (agent, name) => (name === 'compact' ? { name } : undefined),
  execute: async (agent, line) => { runs.push([agent.id, line]); return { commandId: 'c1', result: { kind: 'success', text: 'Compacted 3 history items (~500 tokens).' } } },
}
const viaCommand = await call('session_command', { session_id: 'session-b', command: 'compact' })
assert.equal(viaCommand.status, 'success')
assert.match(viaCommand.text, /Compacted 3/)
assert.deepEqual(runs, [['session-b', '/compact']])
services.commands.execute = async () => ({ commandId: 'c2', result: { kind: 'error', text: 'Compaction is unavailable because this process has an active compaction, or the agent is not idle.' } })
assert.equal((await call('session_command', { session_id: 'session-b', command: 'compact' })).status, 'busy')
delete services.commands
assert.equal((await call('session_command', { session_id: 'session-b', command: 'goal', action: 'set', objective: 'ship it' })).goal.objective, 'ship it')
assert.equal((await call('session_command', { session_id: 'session-b', command: 'goal', action: 'set', objective: 'again' })).status, 'refused')
assert.equal((await call('session_command', { session_id: 'session-b', command: 'goal', action: 'pause' })).status, 'refused')
assert.equal((await call('session_command', { session_id: 'session-b', command: 'goal', action: 'clear' })).status, 'success')
await assert.rejects(call('session_command', { session_id: 'session-a', command: 'compact' }), /own session/)
assert.ok(homedir())
console.log('smoke ok')
