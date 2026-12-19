/** Exposes the selected host's paired assistant ports to its current operator.
 * This is a read observation, never a resource grant. */
import { Body, Controller, ForbiddenException, Header, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { AI_ASSISTANT_HOST_HTTP, isAiAssistantHostFeatures, isAiAssistantHostFeaturesQuery } from '@rental-os/platform-contracts';
import { getRequestIdentity } from '@rental-os/platform-server/request-identity';
import { assertRentalBusinessTenantAccessAfterLock, hasRentalBusinessTenantFence } from '@rental-os/rental-core/postgres-business-fence';
import { AiTaskRepositoryError } from '@rental-os/rental-legacy-ai-server/runtime/ai-task.repository';
import { AI_CONVERSATION_REQUESTS, type composeAiConversationRequests } from '@rental-os/rental-legacy-ai-server/runtime/conversation.application';
import { AI_NATIVE_TASK_CENTER_REQUESTS } from '@rental-os/rental-legacy-ai-server/runtime/task-center.application';
import type { RentalTaskControlFence } from '@rental-os/rental-legacy-ai-server/runtime/task-center-control-fence';
import { respondAiScene } from '@rental-os/rental-legacy-ai-server/runtime/scenes/original-scenes.controller';
import { withRequestAbort, type AiRequestAbortSource } from '@rental-os/rental-legacy-ai-server/runtime/scenes/request-abort';
import { RENTAL_AI_BINDING, type RentalAiBinding } from './ai-composition';

@Controller(AI_ASSISTANT_HOST_HTTP.path)
export class RentalAiAssistantHostController {
  constructor(
    @Inject(RENTAL_AI_BINDING) private readonly binding: RentalAiBinding,
    @Inject(AI_CONVERSATION_REQUESTS) private readonly conversations: ReturnType<typeof composeAiConversationRequests>,
    @Inject(AI_NATIVE_TASK_CENTER_REQUESTS)
    private readonly center: { taskControlFence?: Pick<RentalTaskControlFence, 'read' | 'operation'> },
  ) {}

  @Post() @HttpCode(200) @Header('Cache-Control', 'no-store')
  read(@Req() request: AiRequestAbortSource, @Body() value: unknown) {
    return respondAiScene(() => withRequestAbort(request, async signal => {
      if (!isAiAssistantHostFeaturesQuery(value))
        throw new AiTaskRepositoryError('AI_INVALID_INPUT');
      const includeControlRead = value.projection === AI_ASSISTANT_HOST_HTTP.taskControlReadProjection;
      const actor = getRequestIdentity();
      const denied = () => new ForbiddenException('当前经营空间的原成员会话不可用');
      if (!hasRentalBusinessTenantFence() || !actor || actor.audience !== 'operator' || actor.isSaasAdmin !== false || actor.staffApi
        || !actor.tenantId || !actor.workspaceId || !actor.userId || signal.aborted) throw denied();
      const { tenantId, workspaceId, userId: subjectId } = actor;
      return this.binding.database.$transaction(async tx => {
        const lease = await this.binding.rental.auth.lockRequestWorkspaceAccess(tx);
        const check = (user: typeof lease.user) => {
          if (signal.aborted || getRequestIdentity() !== actor || !user.isActive || user.mustChangePassword
            || user.isSaasAdmin || user.tenantId !== tenantId || user.id !== subjectId) throw denied();
        };
        check(lease.user);
        // Same current member, Core assignment, installed data and deployment
        // fence as the original read handlers, including a known stop.
        await assertRentalBusinessTenantAccessAfterLock(tx, tenantId);
        const files = this.conversations.browserFilePorts;
        const control = this.center.taskControlFence;
        // Mounted control handlers do not prove the original dispatch paths
        // honor the fence. Publish commands only when those paths are paired.
        const result = { version: AI_ASSISTANT_HOST_HTTP.version, tenantId, workspaceId, subjectId, ...files,
          taskGuiControl: false, ...(includeControlRead ? {
            taskGuiControlRead: typeof control?.read === 'function' && typeof control.operation === 'function',
          } : {}) };
        check(await lease.revalidate());
        if (!isAiAssistantHostFeatures(result)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
        return result;
      }, { isolationLevel: 'ReadCommitted', maxWait: 2500, timeout: 5000 });
    }, { maxWaitMs: 8000 }));
  }
}
