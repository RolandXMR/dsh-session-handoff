/**
 * Session commands for another session: `/compact`, `/goal`, the answerer
 * delegation, and the model selection.
 *
 * These call the owning services (`compaction`, `goals`) directly instead of
 * running a slash-command line. `commands.execute` stamps every run as human
 * input, which would let one agent act with the user's authority.
 *
 * @module dsh-session-handoff/command
 */

import { agentService, errorText, service } from './util.js'
import { resolveTarget } from './sessions.js'

/** Compact view of a goal for tool output. */
function goalView(goal) {
  if (goal === undefined || goal === null) return null
  return {
    objective: goal.objective,
    phase: goal.phase,
    roundsStarted: goal.roundsStarted,
    maxGoalRounds: goal.maxGoalRounds,
    ...(goal.blockedReason === undefined ? {} : { blockedReason: goal.blockedReason.message }),
  }
}

const refOf = goal => ({ id: goal.id, revision: goal.revision })

/**
 * Run `/compact` on an idle target.
 *
 * Desktop presets own the compaction backend, so it is not reachable from a
 * Host plugin context. The command runtime resolves `/compact` in the
 * target's own scope, exactly as the composer does. `/compact` sends nothing
 * to the model and grants no authority, so its `user` command record is
 * accurate enough; `/goal` deliberately avoids this path (see goal()).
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

/** Run one goal action on the target. */
async function goal(ctx, target, args, config, signal) {
  const goals = agentService(ctx, target, 'goals')
  const action = args.action ?? 'show'
  const current = goals.get(target)
  const objective = typeof args.objective === 'string' ? args.objective.trim() : ''
  const rounds = Number.isInteger(args.max_goal_rounds) && args.max_goal_rounds > 0 ? args.max_goal_rounds : undefined
  if ((action === 'pause' || action === 'resume') && !config.allowGoalPauseResume) {
    return { status: 'refused', text: `Goal ${action} from another session is off (allowGoalPauseResume). Ask the user to do it in that session.` }
  }
  try {
    switch (action) {
      case 'show':
        return { status: 'success', goal: goalView(current) }
      case 'set': {
        if (objective.length === 0) return { status: 'error', text: 'objective is required for set.' }
        if (current !== undefined && current.phase !== 'complete') {
          return { status: 'refused', text: `The target already has a ${current.phase} goal. Use action "edit" or "clear" first.`, goal: goalView(current) }
        }
        const created = goals.create(target, { objective, ...(rounds === undefined ? {} : { maxGoalRounds: rounds }) })
        return { status: 'success', text: 'Goal set.', goal: goalView(created), ...(await wakeNote(ctx, target, signal)) }
      }
      case 'edit': {
        if (current === undefined) return { status: 'error', text: 'The target has no goal to edit. Use action "set".' }
        if (objective.length === 0 && rounds === undefined) return { status: 'error', text: 'edit needs objective or max_goal_rounds.' }
        const edited = current.phase === 'complete'
          ? goals.create(target, { objective, ...(rounds === undefined ? {} : { maxGoalRounds: rounds }) })
          : goals.edit(target, refOf(current), { ...(objective.length === 0 ? {} : { objective }), ...(rounds === undefined ? {} : { maxGoalRounds: rounds }) })
        return { status: 'success', text: 'Goal updated.', goal: goalView(edited) }
      }
      case 'clear':
        if (current === undefined) return { status: 'success', text: 'No goal to clear.' }
        goals.clear(target, refOf(current))
        return { status: 'success', text: 'Goal cleared.' }
      case 'pause':
        if (current === undefined) return { status: 'error', text: 'The target has no goal.' }
        return { status: 'success', text: 'Goal paused.', goal: goalView(goals.pause(target, refOf(current))) }
      case 'resume':
        if (current === undefined) return { status: 'error', text: 'The target has no goal.' }
        return { status: 'success', text: 'Goal resumed.', goal: goalView(goals.resume(target, refOf(current))) }
      default:
        return { status: 'error', text: `Unknown goal action "${action}".` }
    }
  } catch (error) {
    return { status: 'error', text: `Goal ${action} failed: ${errorText(error)}` }
  }
}

/** Report whether the target started working after a goal was set. */
async function wakeNote(ctx, target, signal) {
  const controller = ctx.get('sessionController')
  if (controller === undefined) return {}
  await new Promise(resolve => setTimeout(resolve, 1500))
  try {
    const state = await controller.state({ sessionId: target.id }, signal)
    return { targetRunning: state.running === true }
  } catch {
    return {}
  }
}

/** Show, set, or clear which session answers the target's approval prompts and questions. */
function answerer(target, caller, args, config, broker) {
  const action = args.action ?? 'show'
  const view = () => {
    const managerId = broker.managerOf(target.id)
    return managerId === undefined ? 'human' : managerId === caller.id ? 'you' : managerId
  }
  switch (action) {
    case 'show':
      return { status: 'success', answerer: view(), pendingRequests: broker.pending(target.id) }
    case 'set':
      if (!config.allowAgentAnswers) return { status: 'refused', text: 'Agent answers are off (allowAgentAnswers).' }
      broker.setManager(target.id, caller.id)
      return { status: 'success', answerer: 'you', text: 'You now answer this session\'s approval prompts and questions. Unanswered requests go to the user after the timeout.' }
    case 'clear':
      broker.clearManager(target.id)
      return { status: 'success', answerer: 'human', text: 'The user answers this session\'s prompts again.' }
    default:
      return { status: 'error', text: `answerer takes show, set, or clear, not "${action}".` }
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

/** session_command body. */
export async function runCommand(ctx, caller, args, config, signal, broker) {
  const target = await resolveTarget(ctx, caller, args.session_id, config)
  if (args.command === 'answerer') return { sessionId: target.id, command: 'answerer', ...answerer(target, caller, args, config, broker) }
  if (args.command === 'model') return { sessionId: target.id, command: 'model', ...(await model(ctx, target, args)) }
  if (args.command === 'compact') return { sessionId: target.id, command: 'compact', ...(await compact(ctx, target, signal)) }
  if (args.command === 'goal') return { sessionId: target.id, command: 'goal', ...(await goal(ctx, target, args, config, signal)) }
  throw new Error(`Unsupported command "${args.command}". Supported: goal, compact, answerer, model.`)
}
