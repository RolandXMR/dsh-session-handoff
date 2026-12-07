/**
 * Session commands for another session: `/compact` and `/goal`.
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

/** Run `/compact` on an idle target. */
async function compact(ctx, target, signal) {
  const compaction = agentService(ctx, target, 'compaction')
  const controller = service(ctx, 'sessionController')
  const state = await controller.state({ sessionId: target.id }, signal)
  if (state.running === true) {
    return { status: 'busy', text: 'The target session is running a turn. Compaction needs it idle; try again later.' }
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

/** session_command body. */
export async function runCommand(ctx, caller, args, config, signal) {
  const target = await resolveTarget(ctx, caller, args.session_id, config)
  if (args.command === 'compact') return { sessionId: target.id, command: 'compact', ...(await compact(ctx, target, signal)) }
  if (args.command === 'goal') return { sessionId: target.id, command: 'goal', ...(await goal(ctx, target, args, config, signal)) }
  throw new Error(`Unsupported command "${args.command}". Supported: goal, compact.`)
}
