/**
 * Session commands for another session: `/compact`, the model selection, and
 * the permission preset.
 *
 * The model switch calls the session's own model selection instead of running
 * a slash-command line: `commands.execute` stamps every run as human input,
 * which would let one agent act with the user's authority.
 *
 * @module dsh-session-handoff/command
 */

import { agentService, errorText, service } from './util.js'
import { resolveTarget } from './sessions.js'

/**
 * Run `/compact` on an idle target.
 *
 * Desktop presets own the compaction backend, so it is not reachable from a
 * Host plugin context. The command runtime resolves `/compact` in the
 * target's own scope, exactly as the composer does. `/compact` sends nothing
 * to the model and grants no authority, so its `user` command record is
 * accurate enough.
 */
async function compact(ctx, target, signal) {
  const controller = service(ctx, 'sessionController')
  const state = await controller.state({ sessionId: target.id }, signal)
  if (state.running === true) {
    return { status: 'busy', text: 'The target session is running a turn. Compaction needs it idle; try again later.' }
  }
  const commands = ctx.get('commands')
  if (commands !== undefined && typeof commands.find === 'function' && commands.find(target, 'compact') !== undefined) {
    try {
      const execution = await commands.execute(target, '/compact', [], signal)
      if (execution === undefined) return { status: 'error', text: '/compact is not available in the target session.' }
      const { kind, text } = execution.result
      return {
        status: kind === 'success' ? 'success' : /not idle|active compaction/iu.test(text ?? '') ? 'busy' : 'error',
        ...(text === undefined ? {} : { text }),
      }
    } catch (error) {
      return { status: 'error', text: `Compaction failed: ${errorText(error)}` }
    }
  }
  let compaction
  try {
    compaction = agentService(ctx, target, 'compaction')
  } catch {
    return { status: 'error', text: 'Neither /compact nor a compaction service is available for the target session.' }
  }
  try {
    const result = await compaction.compactNow(target, signal)
    if (result === null || result === undefined) return { status: 'success', text: 'No compactable history yet.' }
    return {
      status: 'success',
      text: `Compacted ${result.shadowedSeqs?.length ?? 0} history items (~${result.shadowedTokenCount ?? 0} tokens).`,
    }
  } catch (error) {
    const code = error?.code
    if (code === 'busy') return { status: 'busy', text: 'Compaction is busy or the target is not idle.' }
    return { status: 'error', text: `Compaction failed${typeof code === 'string' ? ` (${code})` : ''}: ${errorText(error)}` }
  }
}

/** The live LLM registry, or undefined on a deployment without one. */
function llmOf(ctx) {
  const llm = ctx.get('llm')
  return llm !== undefined && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function' ? llm : undefined
}

/** Available models per provider, as `{ provider, name, models: [{ id, name }] }`, plus provider failures. */
async function modelCatalog(llm) {
  const groups = []
  const failures = []
  for (const provider of llm.listProviders()) {
    try {
      const models = await llm.listModels(provider.id)
      if (models.length > 0) groups.push({ provider: provider.id, name: provider.name, models: models.map(model => ({ id: model.id, name: model.name })) })
    } catch (error) {
      failures.push({ provider: provider.id, error: errorText(error) })
    }
  }
  return { groups, failures }
}

const selectionView = selection => selection === undefined || selection === null ? null : {
  provider: selection.provider,
  model: selection.model,
  ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
}

/**
 * Show or switch the target's model.
 *
 * `set` records a `model/selection` event on the target exactly as the
 * composer's picker does; the next step uses it and DSH adds its own
 * model-switch notice. Unlike the picker, it does not save the selection as
 * the user's default model for new sessions: one agent must not change a
 * user-wide setting for another session.
 */
async function model(ctx, target, args) {
  const action = args.action ?? 'show'
  const current = () => selectionView(target.model?.current?.())
  if (target.model === undefined || typeof target.model.select !== 'function') {
    return { status: 'error', text: 'The target session exposes no model selection.' }
  }
  const llm = llmOf(ctx)
  if (action === 'show') {
    if (llm === undefined || args.list_models !== true) return { status: 'success', model: current() }
    const catalog = await modelCatalog(llm)
    const needle = typeof args.model === 'string' ? args.model.trim().toLowerCase() : ''
    const providerFilter = typeof args.provider === 'string' ? args.provider.trim() : ''
    if (needle.length > 0 || providerFilter.length > 0) {
      catalog.groups = catalog.groups
        .filter(group => providerFilter.length === 0 || group.provider === providerFilter)
        .map(group => ({ ...group, models: group.models.filter(entry => needle.length === 0 || `${entry.id} ${entry.name}`.toLowerCase().includes(needle)) }))
        .filter(group => group.models.length > 0)
    }
    return { status: 'success', model: current(), available: catalog }
  }
  if (action !== 'set') return { status: 'error', text: `model takes show or set, not "${action}".` }
  return switchModel(ctx, target, args)
}

/**
 * Select a model for one session without touching the user's default.
 * @param target - the target Agent.
 * @param args - `provider` (optional when the model id is unique), `model`, optional `reasoning_effort`.
 */
export async function switchModel(ctx, target, args) {
  const current = () => selectionView(target.model?.current?.())
  if (target.model === undefined || typeof target.model.select !== 'function') {
    return { status: 'error', text: 'The target session exposes no model selection.' }
  }
  const llm = llmOf(ctx)
  if (llm === undefined) return { status: 'error', text: 'This deployment exposes no LLM registry.' }
  const providerId = typeof args.provider === 'string' ? args.provider.trim() : ''
  const modelId = typeof args.model === 'string' ? args.model.trim() : ''
  if (modelId.length === 0) return { status: 'error', text: 'model is required for set (and provider unless the id is unique).' }
  const { groups } = await modelCatalog(llm)
  const matches = groups.flatMap(group => group.models
    .filter(entry => entry.id === modelId && (providerId.length === 0 || group.provider === providerId))
    .map(() => group.provider))
  if (matches.length === 0) {
    const near = groups.flatMap(group => group.models.filter(entry => entry.id.includes(modelId) || modelId.includes(entry.id)).map(entry => `${group.provider}/${entry.id}`))
    return {
      status: 'error',
      text: `Model "${providerId.length === 0 ? '' : `${providerId}/`}${modelId}" is not available. Use action "show" with list_models: true.`,
      ...(near.length === 0 ? {} : { similar: near.slice(0, 10) }),
    }
  }
  if (matches.length > 1) return { status: 'error', text: `Model id "${modelId}" exists in several providers; pass provider.`, providers: matches }
  const effort = typeof args.reasoning_effort === 'string' && args.reasoning_effort.trim().length > 0 ? args.reasoning_effort.trim() : undefined
  const previous = current()
  const selected = { provider: matches[0], model: modelId, ...(effort === undefined ? {} : { reasoningEffort: effort }) }
  try {
    if (typeof llm.resolveCallConfig === 'function') await llm.resolveCallConfig(selected)
    target.model.select(selected)
  } catch (error) {
    return { status: 'error', text: `Model switch failed: ${errorText(error)}`, model: previous }
  }
  return {
    status: 'success',
    text: 'Model selected; the target uses it from its next step. Your default model for new sessions is unchanged.',
    previous,
    model: current(),
  }
}

/** DSH's permission-preset service (the composer's permission picker), or undefined. */
function presetsOf(ctx) {
  const presets = ctx.get('permissionPresets')
  return presets !== undefined && presets !== null && typeof presets.apply === 'function' && typeof presets.current === 'function' ? presets : undefined
}

/** The presets a session can switch to, as the picker lists them. */
function presetOptions(presets) {
  try {
    const options = presets.catalog?.().options
    if (Array.isArray(options)) return options.map(option => ({ preset: option.value, name: option.name, ...(option.description === undefined ? {} : { description: option.description }) }))
  } catch { /* fall back to the names */ }
  return (presets.names ?? []).map(name => ({ preset: name }))
}

/**
 * Switch one session's permission preset (sandbox mode and approval policy)
 * through the same write path as the `/permission` command, without running a
 * slash-command line: `commands.execute` would record it as typed by the user.
 * The user's default preset for new sessions is unchanged.
 */
export function switchPermission(ctx, target, preset) {
  const presets = presetsOf(ctx)
  if (presets === undefined) return { status: 'error', text: 'This deployment has no permission presets.' }
  const name = typeof preset === 'string' ? preset.trim() : ''
  const available = presetOptions(presets).map(option => option.preset)
  if (name.length === 0) return { status: 'error', text: `preset is required. Available: ${available.join(', ')}.` }
  if (!available.includes(name)) return { status: 'error', text: `Unknown preset "${name}". Available: ${available.join(', ')}.` }
  const previous = presets.current(target.session)
  try {
    const approval = ctx.get('approval')
    if (typeof approval?.setPolicy === 'function') presets.apply(target.session, name, policy => approval.setPolicy(target, policy))
    else presets.set(target.session, name)
  } catch (error) {
    return { status: 'error', text: `Permission switch failed: ${errorText(error)}`, permission: previous }
  }
  return {
    status: 'success',
    text: 'Applies from the target\'s next tool call, including in a running turn. The user\'s default for new sessions is unchanged.',
    previous,
    permission: presets.current(target.session),
  }
}

/** Show or switch the target's permission preset. */
function permission(ctx, target, args) {
  const presets = presetsOf(ctx)
  if (presets === undefined) return { status: 'error', text: 'This deployment has no permission presets.' }
  const action = args.action ?? 'show'
  if (action === 'show') return { status: 'success', permission: presets.current(target.session), available: presetOptions(presets) }
  if (action !== 'set') return { status: 'error', text: `permission takes show or set, not "${action}".` }
  return switchPermission(ctx, target, args.preset)
}

/** session_command body. */
export async function runCommand(ctx, caller, args, config, signal) {
  const target = await resolveTarget(ctx, caller, args.session_id, config)
  if (args.command === 'model') return { sessionId: target.id, command: 'model', ...(await model(ctx, target, args)) }
  if (args.command === 'permission') return { sessionId: target.id, command: 'permission', ...permission(ctx, target, args) }
  if (args.command === 'compact') return { sessionId: target.id, command: 'compact', ...(await compact(ctx, target, signal)) }
  throw new Error(`Unsupported command "${args.command}". Supported: compact, model, permission.`)
}
