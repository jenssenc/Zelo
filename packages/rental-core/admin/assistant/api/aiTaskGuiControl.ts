/** Original task control uses the authenticated Rental transport. An explicit
 * command carries one operation ID and is never retried by authentication. */
import { AI_TASK_GUI_CONTROL_HTTP, isAiTaskGuiControlValue, type AiTaskGuiControlCommand, type AiTaskGuiControlObservation,
  type AiTaskGuiControlOperationQuery, type AiTaskGuiControlStateProjection } from '@rental-os/platform-contracts/ai-task-control-fence';
import type { RentalAssistantTransport } from '../transport';

export type ExplicitTaskGuiControlCommand = Exclude<AiTaskGuiControlCommand, { action: 'inspect_gui' }>;

function matchesFence(fence: AiTaskGuiControlStateProjection, taskId: string) {
  return fence.taskId === taskId && (fence.controlState === 'active' || !fence.newDispatchPermitted);
}

export function createAiTaskGuiControlApi({ session }: RentalAssistantTransport, enableCommands = false) {
  const routes = AI_TASK_GUI_CONTROL_HTTP;
  const { runtime, useAuthStore, currentSessionEpoch, currentSessionSignal } = session;
  const member = (auth: ReturnType<typeof useAuthStore.getState>) => JSON.stringify([auth.user, auth.tenant?.tenantId, auth.currentWorkspaceId]);
  async function request(action: 'read' | 'command' | 'operation', data: unknown, signal: AbortSignal) {
    const epoch = currentSessionEpoch(), sessionSignal = currentSessionSignal();
    const active = AbortSignal.any([signal, sessionSignal]), owner = member(useAuthStore.getState());
    const check = () => {
      const auth = useAuthStore.getState();
      if (active.aborted || epoch !== currentSessionEpoch() || sessionSignal !== currentSessionSignal()
        || !auth.token || !auth.sessionVerified || !auth.user || auth.user.isSaasAdmin
        || !auth.tenant?.tenantId || !auth.currentWorkspaceId || member(auth) !== owner) throw Error('AI_SCOPE_CHANGED');
    };
    check();
    const value = await runtime.request<unknown>(`/${routes.basePath}/${routes[action]}`, {
      method: 'post', data, signal: active, timeout: 15_000, retryAuthentication: false,
    });
    check();
    return value;
  }
  async function receipt(action: 'command' | 'operation', input: ExplicitTaskGuiControlCommand | AiTaskGuiControlOperationQuery, signal: AbortSignal) {
    const value = await request(action, input, signal);
    if (!isAiTaskGuiControlValue('AiTaskGuiControlReceipt', value) || value.taskId !== input.taskId || value.operationId !== input.operationId
      || value.state === 'committed' && !matchesFence(value.fence, input.taskId)) throw Error('AI_RESULT_UNKNOWN');
    return value;
  }
  return Object.freeze({
    async read(taskId: string, signal: AbortSignal): Promise<AiTaskGuiControlObservation> {
      const query = { taskId };
      if (!isAiTaskGuiControlValue('AiTaskGuiControlQuery', query)) throw Error('AI_INVALID_INPUT');
      const value = await request('read', query, signal);
      if (!isAiTaskGuiControlValue('AiTaskGuiControlObservation', value) || !matchesFence(value.fence, taskId))
        throw Error('AI_RESOURCE_UNAVAILABLE');
      // An original cancelled Task can have a terminal default projection
      // without ever having written a separate control operation.
      const { controlState, lastControlOperationId } = value.fence;
      if (value.state === 'default_active' && (lastControlOperationId !== null
        || (controlState !== 'active' && controlState !== 'cancelled')))
        throw Error('AI_RESOURCE_UNAVAILABLE');
      // Keep the original observation and receipt path without offering actions
      // that this browser host did not publish.
      return enableCommands ? value : { ...value, allowedActions: [] };
    },
    command(input: ExplicitTaskGuiControlCommand, signal: AbortSignal) {
      if (!enableCommands) return Promise.reject(Error('AI_RESOURCE_UNAVAILABLE'));
      if (!isAiTaskGuiControlValue('AiTaskGuiControlCommand', input)) return Promise.reject(Error('AI_INVALID_INPUT'));
      return receipt('command', structuredClone(input), signal);
    },
    operation(input: AiTaskGuiControlOperationQuery, signal: AbortSignal) {
      if (!isAiTaskGuiControlValue('AiTaskGuiControlOperationQuery', input)) return Promise.reject(Error('AI_INVALID_INPUT'));
      return receipt('operation', { taskId: input.taskId, operationId: input.operationId }, signal);
    },
  });
}

export type AiTaskGuiControlApi = ReturnType<typeof createAiTaskGuiControlApi>;
