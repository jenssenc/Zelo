/** HTTP controller for browser GUI inspection, human takeover, pause, cancel,
 * and explicit re-authorized resume over the original Task scope (AGW-06.4). */
import { Body, Controller, Header, HttpCode, HttpException, Inject, Post, Req } from '@nestjs/common';
import { AI_TASK_GUI_CONTROL_HTTP, isAiTaskGuiControlValue } from '@rental-os/platform-contracts';
import { AiTaskRunnerError } from '@rental-os/platform-server/ai-runtime';
import { AiTaskRepositoryError } from './ai-task.repository';
import { respondAiScene } from './scenes/original-scenes.controller';
import { withRequestAbort, type AiRequestAbortSource } from './scenes/request-abort';
import { AI_NATIVE_TASK_CENTER_REQUESTS } from './task-center.application';
import type { RentalTaskControlFence, RentalTaskControlRequest } from './task-center-control-fence';

type ControlRequest = AiRequestAbortSource & RentalTaskControlRequest;

@Controller(AI_TASK_GUI_CONTROL_HTTP.basePath)
export class AiTaskControlFenceController {
  constructor(
    @Inject(AI_NATIVE_TASK_CENTER_REQUESTS)
    private readonly center: { taskControlFence?: RentalTaskControlFence },
  ) {}

  private respond(
    request: ControlRequest,
    value: unknown,
    action: 'read' | 'command' | 'operation',
  ) {
    return respondAiScene(
      () =>
        withRequestAbort(
          request,
          async signal => {
            const controlFence = this.center.taskControlFence;
            if (!controlFence) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');
            const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');

            if (action === 'read') {
              if (!isAiTaskGuiControlValue('AiTaskGuiControlQuery', value)) throw invalid();
              const result = await controlFence.read(value, signal);
              if (
                !isAiTaskGuiControlValue('AiTaskGuiControlObservation', result) ||
                result.fence.taskId !== value.taskId
              ) {
                throw unavailable();
              }
              return result;
            }

            if (action === 'operation') {
              if (!isAiTaskGuiControlValue('AiTaskGuiControlOperationQuery', value)) throw invalid();
              const result = await controlFence.operation(value, signal);
              if (
                !isAiTaskGuiControlValue('AiTaskGuiControlReceipt', result) ||
                result.taskId !== value.taskId ||
                result.operationId !== value.operationId
              ) {
                throw unavailable();
              }
              return result;
            }

            if (!isAiTaskGuiControlValue('AiTaskGuiControlCommand', value)) throw invalid();
            let result;
            try {
              result = await controlFence.command(value, signal, request);
            } catch (error) {
              if (
                error instanceof AiTaskRepositoryError ||
                (error instanceof HttpException && [401, 403].includes(error.getStatus()))
              ) {
                throw error;
              }
              // Lost or ambiguous reply during control command must never infer non-execution.
              throw new AiTaskRunnerError('AI_RESULT_UNKNOWN');
            }
            if (
              !isAiTaskGuiControlValue('AiTaskGuiControlReceipt', result) ||
              result.taskId !== value.taskId ||
              (value.action !== 'inspect_gui' && result.operationId !== value.operationId)
            ) {
              throw new AiTaskRunnerError('AI_RESULT_UNKNOWN');
            }
            return result;
          },
          { maxWaitMs: 8000 },
        ),
      'read_task_control_fence',
    );
  }

  @Post(AI_TASK_GUI_CONTROL_HTTP.read)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  read(@Req() request: ControlRequest, @Body() value: unknown) {
    return this.respond(request, value, 'read');
  }

  @Post(AI_TASK_GUI_CONTROL_HTTP.command)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  command(@Req() request: ControlRequest, @Body() value: unknown) {
    return this.respond(request, value, 'command');
  }

  @Post(AI_TASK_GUI_CONTROL_HTTP.operation)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  operation(@Req() request: ControlRequest, @Body() value: unknown) {
    return this.respond(request, value, 'operation');
  }
}
