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

import { agentService, errorText, service, textArg } from './util.js'
import { resolveTarget } from './sessions.js'
import { NO_ACTIVITY } from './activity.js'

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

/** The target's current model selection, or null. */
function currentModel(target) {
  const selection = target.model?.current?.()
  if (selection === undefined || selection === null) return null
  return {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
  }
}

const NO_MODEL_SELECTION = { status: 'error', text: 'The target session exposes no model selection.' }

/** Show the target's model, and with list_models the available ones (filtered by model and provider). */
async function showModel(ctx, target, args) {
  const llm = llmOf(ctx)
  if (llm === undefined || args.list_models !== true) return { status: 'success', model: currentModel(target) }
  const catalog = await modelCatalog(llm)
  const needle = (textArg(args.model) ?? '').toLowerCase()
  const providerFilter = textArg(args.provider)
  catalog.groups = catalog.groups
    .filter(group => providerFilter === undefined || group.provider === providerFilter)
    .map(group => ({ ...group, models: group.models.filter(entry => `${entry.id} ${entry.name}`.toLowerCase().includes(needle)) }))
    .filter(group => group.models.length > 0)
  return { status: 'success', model: currentModel(target), available: catalog }
}

/**
 * Select a model for one session without touching the user's default.
 *
 * It records a `model/selection` event on the target exactly as the
 * composer's picker does; the next step uses it and DSH adds its own
 * model-switch notice. Unlike the picker, it does not save the selection as
 * the user's default model for new sessions: one agent must not change a
 * user-wide setting for another session.
 * @param target - the target Agent.
 * @param args - `provider` (optional when the model id is unique), `model`, optional `reasoning_effort`.
 */
export async function switchModel(ctx, target, args) {
  if (typeof target.model?.select !== 'function') return NO_MODEL_SELECTION
  const llm = llmOf(ctx)
  if (llm === undefined) return { status: 'error', text: 'This deployment exposes no LLM registry.' }
  const providerId = textArg(args.provider) ?? ''
  const modelId = textArg(args.model) ?? ''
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
  const effort = textArg(args.reasoning_effort)
  const previous = currentModel(target)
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
    model: currentModel(target),
  }
}

const NO_PRESETS = { status: 'error', text: 'This deployment has no permission presets.' }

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
  if (presets === undefined) return NO_PRESETS
  const name = textArg(preset)
  const available = presetOptions(presets).map(option => option.preset)
  if (name === undefined) return { status: 'error', text: `preset is required. Available: ${available.join(', ')}.` }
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

/** Show the target's permission preset and the ones it can switch to. */
function showPermission(ctx, target) {
  const presets = presetsOf(ctx)
  if (presets === undefined) return NO_PRESETS
  return { status: 'success', permission: presets.current(target.session), available: presetOptions(presets) }
}

/** session_command: per command, its show and set bodies (compact has one body). */
const COMMANDS = {
  compact: { run: (ctx, target, _args, signal) => compact(ctx, target, signal) },
  model: {
    show: (ctx, target, args) => (typeof target.model?.select === 'function' ? showModel(ctx, target, args) : NO_MODEL_SELECTION),
    set: (ctx, target, args) => switchModel(ctx, target, args),
  },
  permission: {
    show: (ctx, target) => showPermission(ctx, target),
    set: (ctx, target, args) => switchPermission(ctx, target, args.preset),
  },
}

/** session_command body. A compaction or a switch that took is recorded in `activity`. */
export async function runCommand(ctx, caller, args, config, signal, activity = NO_ACTIVITY) {
  const command = Object.hasOwn(COMMANDS, args.command) ? COMMANDS[args.command] : undefined
  if (command === undefined) throw new Error(`Unsupported command "${args.command}". Supported: ${Object.keys(COMMANDS).join(', ')}.`)
  const action = args.action ?? 'show'
  const run = command.run ?? (Object.hasOwn(command, action) ? command[action] : undefined)
  if (run === undefined) throw new Error(`${args.command} takes show or set, not "${action}".`)
  const target = await resolveTarget(ctx, caller, args.session_id, config)
  const result = await run(ctx, target, args, signal)
  if (result.status === 'success' && (command.run !== undefined || action === 'set')) {
    const value = args.command === 'model' ? result.model?.model : args.command === 'permission' ? result.permission : undefined
    activity.record({ kind: 'command', from: caller.id, to: target.id, command: args.command, ...(value === undefined ? {} : { value: String(value) }) })
  }
  return { sessionId: target.id, command: args.command, ...result }
}
