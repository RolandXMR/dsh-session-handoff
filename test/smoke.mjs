// Offline smoke test against mocked Host services. Run: node test/smoke.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

const delivered = []
function fakeAgent(id, cwd, extra = {}) {
  const events = []
  let selection = { provider: 'sipo', model: 'gpt-x' }
  return {
    id,
    model: { current: () => selection, select: s => { selection = { ...s } } },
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
      ...(agents['session-new'] ? [{ sessionId: 'session-new', updatedAt: 0, running: false, blank: false, cwd: '/tmp' }] : []),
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
  llm: {
    listProviders: () => [{ id: 'sipo', name: 'Sipo' }, { id: 'cursor-subscription', name: 'Cursor' }, { id: 'broken', name: 'Broken' }],
    listModels: async id => {
      if (id === 'broken') throw new Error('offline')
      return id === 'sipo' ? [{ id: 'gpt-x', name: 'GPT X' }, { id: 'shared', name: 'S' }] : [{ id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen' }, { id: 'shared', name: 'S' }]
    },
    resolveCallConfig: async sel => { if (sel.reasoningEffort === 'bogus') throw new Error('unknown effort'); return sel },
  },
  agents: { withoutInitiator: fn => fn() },
  goals: {
    get: () => goal,
    create: (_a, r) => (goal = { id: 'g1', revision: 1, objective: r.objective, phase: 'active', roundsStarted: 0, maxGoalRounds: 10 }),
    clear: () => { goal = undefined },
    pause: () => { throw new Error('should be refused') },
  },
}
// A fake DSH home so the answerer store and delete never touch ~/.dsh.
const home = mkdtempSync(join(tmpdir(), 'dsh-home-'))
mkdirSync(join(home, 'sessions'), { recursive: true })
const logDir = id => join(home, 'sessions', '--w-two--', id)
services.sessionPersistence = {
  list: async () => [],
  locate: header => ({ kind: 'jsonl', path: join(logDir(header.id), 'session.v4.jsonl.zstd') }),
}
const tools = new Map()
const hooks = {}
const ctx = {
  get: name => services[name],
  effect: fn => fn(),
  on: (name, fn, prepend) => { (hooks[name] ??= [])[prepend ? 'unshift' : 'push'](fn); return () => {} },
  tools: { register: (def, opts) => { tools.set(def.name, { def, opts }); return () => {} } },
}
const waterfall = (name, request, inner) => {
  const chain = [...(hooks[name] ?? [])]
  const dispatch = () => { const fn = chain.shift(); return fn === undefined ? inner() : fn(request, dispatch) }
  return dispatch()
}
apply(ctx, { allowedRoots: [tmpdir(), '~'], minSendIntervalSeconds: 10 })
assert.deepEqual([...tools.keys()].sort(), ['session_command', 'session_create', 'session_delete', 'session_list', 'session_read', 'session_respond', 'session_send'])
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
assert.equal(created.answerer, 'you', 'creator answers by default')
assert.ok(existsSync(join(home, 'storages', 'session-handoff-answerers.json')), 'delegation persisted in the DSH home')
assert.equal((await call('session_list', { query: 'session-new' })).total >= 0, true)

// Answerer: a tool approval in the managed session goes to its creator.
const N = agents['session-new']
const sentBefore = delivered.length
const approval = waterfall('approval/request', { agent: N, toolName: 'bash', reason: 'needs network' }, async () => 'human-said')
await new Promise(resolve => setTimeout(resolve, 10))
const notice = delivered.slice(sentBefore).find(item => item.to === 'session-a')
assert.ok(notice, 'manager notified')
assert.match(notice.m.content[0].text, /needs an answer from you/)
assert.equal(notice.m.source.senderSessionId, 'session-new')
const pendingNow = (await call('session_read', { session_id: 'session-new' })).pendingRequests
assert.equal(pendingNow.length, 1)
await assert.rejects(call('session_respond', { session_id: 'session-new', decision: 'allow' }, D), /Only the managing session/)
assert.equal((await call('session_respond', { session_id: 'session-new', decision: 'allow' })).outcome, 'allowed-once')
assert.equal(await approval, 'allowed-once')

// A computer-use style approval question: allow for this session; "always" is refused by default.
const cuaQuestion = () => waterfall('user-questions/request', { agent: N, questions: [{
  id: 'cua-app-access', question: 'Allow computer use to control X?', detail: 'scope',
  options: [{ label: 'Allow for this session' }, { label: 'Deny' }, { label: 'Always allow' }],
  intent: { kind: 'approval', approve: 'Allow for this session', reject: 'Deny', always: 'Always allow' },
}] }, async () => ({ answers: [{ id: 'cua-app-access', selected: ['Deny'] }] }))
const q1 = cuaQuestion()
await new Promise(resolve => setTimeout(resolve, 10))
await assert.rejects(call('session_respond', { session_id: 'session-new', decision: 'always' }), /Persistent grants are off/)
await assert.rejects(call('session_respond', { session_id: 'session-new', answer: 'sure, go ahead' }), /approval prompt/)
await call('session_respond', { session_id: 'session-new', decision: 'allow' })
assert.deepEqual(await q1, { answers: [{ id: 'cua-app-access', selected: ['Allow for this session'] }] })
const q2 = cuaQuestion()
await new Promise(resolve => setTimeout(resolve, 10))
assert.equal((await call('session_respond', { session_id: 'session-new', decision: 'human' })).status, 'passed-to-user')
assert.deepEqual(await q2, { answers: [{ id: 'cua-app-access', selected: ['Deny'] }] }, 'human answer path')

// Ordinary questions: option label or free text.
const q3 = waterfall('user-questions/request', { agent: N, questions: [{ id: 'q', question: 'Which DB?', options: [{ label: 'sqlite' }, { label: 'postgres' }] }] }, async () => 'unused')
await new Promise(resolve => setTimeout(resolve, 10))
await call('session_respond', { session_id: 'session-new', answer: 'postgres' })
assert.deepEqual(await q3, { answers: [{ id: 'q', selected: ['postgres'] }] })

// A manager blocked waiting on its session gets the request in the wait result instead of a deadlock.
assert.equal((await call('session_command', { session_id: 'session-b', command: 'answerer', action: 'set' }, D)).answerer, 'you')
assert.equal((await call('session_command', { session_id: 'session-b', command: 'answerer' }, A)).answerer, 'session-d')
const realWait = services.sessionController.wait
services.sessionController.wait = (_req, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
const toD = delivered.length
const waiting = call('session_send', { session_id: 'session-b', text: 'do the thing', wait_seconds: 30 }, D)
await new Promise(resolve => setTimeout(resolve, 20))
const heldForD = waterfall('approval/request', { agent: B, toolName: 'write_file' }, async () => 'human-said')
const early = await waiting
assert.equal(early.waitResult, 'needs-answer', JSON.stringify(early))
assert.equal(early.pendingRequests[0].tool, 'write_file')
assert.equal(delivered.slice(toD).some(item => item.to === 'session-d'), false, 'no duplicate notice to a waiting manager')
await call('session_respond', { session_id: 'session-b', request_id: early.pendingRequests[0].requestId, decision: 'deny' }, D)
assert.equal(await heldForD, 'rejected')
services.sessionController.wait = realWait
assert.equal((await call('session_command', { session_id: 'session-b', command: 'answerer', action: 'clear' }, D)).answerer, 'human')

// Sessions without a manager ask the human as before.
assert.equal(await waterfall('approval/request', { agent: B, toolName: 'bash' }, async () => 'human-said'), 'human-said')
// Cancellation while held.
const aborter = new AbortController()
const cancelled = waterfall('approval/request', { agent: N, toolName: 'bash', signal: aborter.signal }, async () => 'human-said')
await new Promise(resolve => setTimeout(resolve, 10))
aborter.abort()
assert.equal(await cancelled, 'cancelled')
assert.equal((await call('session_read', { session_id: 'session-new' })).pendingRequests, undefined)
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

// session_delete against a fake DSH home: <home>/sessions/<project>/session-<id>/
for (const id of ['session-b', 'session-old', 'session-sub', 'session-subsub']) {
  mkdirSync(logDir(id), { recursive: true })
  writeFileSync(join(logDir(id), 'session.v4.jsonl.zstd'), 'x')
}
mkdirSync(join(home, 'rewind-snapshots', 'session-b'), { recursive: true })
mkdirSync(join(home, 'storages', 'session_projcache', 'sessions'), { recursive: true })
writeFileSync(join(home, 'storages', 'session_projcache', 'sessions', 'session-b.json'), '{}')
const headers = [
  { id: 'session-b', cwd: '/w/two' },
  { id: 'session-old', cwd: '/w/two' },
  { id: 'session-sub', cwd: '/w/two', origin: 'subagent', parentSession: 'session-b' },
  { id: 'session-subsub', cwd: '/w/two', origin: 'subagent', parentSession: 'session-sub' },
  { id: 'session-other', cwd: '/w/two', origin: 'subagent', parentSession: 'session-a' },
]
services.sessionPersistence.list = async () => headers.map(header => ({ header }))
const registry = services.workspaceRegistry
const detached = []
registry.archiveSession = async (id, options) => {
  if (id === 'session-b' && B.status === 'running' && options.stopActivity !== true) {
    throw Object.assign(new Error('active'), { name: 'WorkspaceActiveSessionError', activity: [{ kind: 'turn' }] })
  }
  if (options.stopActivity === true) B.status = 'idle'
  registry.archivedSessionIds = [...registry.archivedSessionIds, id]
}
registry.unarchiveSession = async id => { registry.archivedSessionIds = registry.archivedSessionIds.filter(x => x !== id) }
registry.get = id => ({ detachSession: async sid => { detached.push(sid); const w = workspaces.find(x => x.id === id); w.sessionIds = w.sessionIds.filter(x => x !== sid) } })
registry.delete = async id => { workspaces.splice(workspaces.findIndex(w => w.id === id), 1); return true }
services.agents.get = id => agents[id]

await assert.rejects(call('session_delete', { session_id: 'session-a' }), /own session/)
await assert.rejects(call('session_delete', { session_id: 'session-c' }), /No ordinary session/)
B.status = 'running'
assert.equal((await call('session_delete', { session_id: 'session-b' })).status, 'busy', 'running needs stop_running')
assert.equal((await call('session_delete', { session_id: 'session-b', action: 'archive' })).status, 'busy')
const gone = await call('session_delete', { session_id: 'session-b', stop_running: true, remove_empty_workspace: true })
assert.equal(gone.status, 'success', JSON.stringify(gone))
assert.deepEqual(gone.removedSessions, ['session-b', 'session-sub', 'session-subsub'])
assert.equal(existsSync(logDir('session-b')), false)
assert.equal(existsSync(logDir('session-subsub')), false)
assert.equal(existsSync(join(home, 'rewind-snapshots', 'session-b')), false)
assert.equal(existsSync(join(gone.trash, 'sessions', '--w-two--', 'session-b', 'session.v4.jsonl.zstd')), true, 'trash mirrors home')
assert.equal(existsSync(join(gone.trash, 'storages', 'session_projcache', 'sessions', 'session-b.json')), true)
assert.equal(existsSync(logDir('session-old')), true, 'siblings untouched')
assert.equal(existsSync(join(home, 'sessions', '--w-two--')), true, 'non-empty project folder kept')
assert.equal(existsSync(join(home, 'rewind-snapshots')), true, 'side-file parents kept')
assert.deepEqual(detached, ['session-b'])
assert.equal(gone.workspace.removed, false, JSON.stringify(gone.workspace))
assert.equal((await call('session_list', { include_archived: true })).sessions.some(s => s.id === 'session-b'), false, 'deleted is hidden')
await assert.rejects(call('session_delete', { session_id: 'session-b' }), /already deleted/)
await assert.rejects(call('session_send', { session_id: 'session-b', text: 'x' }), /deleted/)

// Archived sessions: readable, unarchivable, deletable.
assert.equal((await call('session_read', { session_id: 'session-old' })).session.archived, true)
assert.equal((await call('session_delete', { session_id: 'session-old', action: 'unarchive' })).status, 'success')
assert.equal(registry.archivedSessionIds.includes('session-old'), false)
assert.equal((await call('session_delete', { session_id: 'session-old', action: 'archive' })).status, 'success')
const old = await call('session_delete', { session_id: 'session-old', remove_empty_workspace: true })
assert.equal(old.status, 'success')
assert.equal(existsSync(join(home, 'sessions', '--w-two--')), false, 'empty project folder removed')
assert.equal(existsSync(join(home, 'sessions')), true)
assert.equal(old.workspace.removed, true, JSON.stringify(old.workspace))
assert.equal(workspaces.some(w => w.id === 'ws2'), false)
assert.ok(homedir())
// model: show, list, set, refusals, and session_create with a model.
{
  const M = agents['session-m'] = fakeAgent('session-m', '/w/two')
  const shown = await call('session_command', { session_id: 'session-m', command: 'model' })
  assert.deepEqual(shown.model, { provider: 'sipo', model: 'gpt-x' })
  assert.equal(shown.available, undefined)
  const listedModels = await call('session_command', { session_id: 'session-m', command: 'model', list_models: true })
  assert.equal(listedModels.available.groups.length, 2)
  assert.equal(listedModels.available.failures[0].provider, 'broken')
  const filtered = await call('session_command', { session_id: 'session-m', command: 'model', list_models: true, model: 'HYDROGEN' })
  assert.deepEqual(filtered.available.groups.map(g => [g.provider, g.models.map(m => m.id)]), [['cursor-subscription', ['gemini-4-hydrogen-high']]])
  assert.equal((await call('session_command', { session_id: 'session-m', command: 'model', list_models: true, provider: 'sipo' })).available.groups.length, 1)
  const set = await call('session_command', { session_id: 'session-m', command: 'model', action: 'set', model: 'gemini-4-hydrogen-high' })
  assert.equal(set.status, 'success')
  assert.deepEqual(set.previous, { provider: 'sipo', model: 'gpt-x' })
  assert.deepEqual(set.model, { provider: 'cursor-subscription', model: 'gemini-4-hydrogen-high' })
  const missing = await call('session_command', { session_id: 'session-m', command: 'model', action: 'set', model: 'hydrogen' })
  assert.equal(missing.status, 'error')
  assert.deepEqual(missing.similar, ['cursor-subscription/gemini-4-hydrogen-high'])
  assert.equal((await call('session_command', { session_id: 'session-m', command: 'model', action: 'set', model: 'shared' })).status, 'error', 'ambiguous id')
  const effort = await call('session_command', { session_id: 'session-m', command: 'model', action: 'set', provider: 'sipo', model: 'gpt-x', reasoning_effort: 'bogus' })
  assert.equal(effort.status, 'error')
  assert.equal(M.model.current().model, 'gemini-4-hydrogen-high', 'failed switch keeps the selection')
  assert.equal((await call('session_command', { session_id: 'session-m', command: 'model', action: 'clear' })).status, 'error')
  delete agents['session-new']
  const made = await call('session_create', { path: tmpdir(), title: 'M', model: 'gemini-4-hydrogen-high', reasoning_effort: 'high' })
  assert.deepEqual(made.model, { provider: 'cursor-subscription', model: 'gemini-4-hydrogen-high', reasoningEffort: 'high' })
  const badModel = await call('session_create', { path: tmpdir(), title: 'M2', model: 'nope' })
  assert.equal(badModel.model, undefined)
  assert.match(badModel.notes.join(' '), /Model not switched/)
}

console.log('smoke ok')
