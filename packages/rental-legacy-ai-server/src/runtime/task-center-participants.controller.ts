/** Management of an explicit metadata-only relation. The original selected
 * operator HTTP pipeline supplies the current identity; no legacy fallback. */
import { Body, Controller, Header, HttpCode, HttpException, Inject, Post, Req } from '@nestjs/common';
import { AI_TASK_PARTICIPANT_HTTP, isAiTaskParticipantValue } from '@rental-os/platform-contracts';
import { AiTaskRunnerError } from '@rental-os/platform-server/ai-runtime';
import { AiTaskRepositoryError } from './ai-task.repository';
import { respondAiScene } from './scenes/original-scenes.controller';
import { withRequestAbort, type AiRequestAbortSource } from './scenes/request-abort';
import { AI_NATIVE_TASK_CENTER_REQUESTS } from './task-center.application';
import type { RentalTaskParticipants } from './task-center-participants';

@Controller(AI_TASK_PARTICIPANT_HTTP.basePath)
export class AiTaskParticipantsController {
  constructor(@Inject(AI_NATIVE_TASK_CENTER_REQUESTS) private readonly center: { taskParticipants?: RentalTaskParticipants }) {}

  private respond(request: AiRequestAbortSource, value: unknown, action: 'read' | 'replace' | 'operation') {
    return respondAiScene(() => withRequestAbort(request, async signal => {
      const participants = this.center.taskParticipants;
      if (!participants) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');
      const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      if (action === 'read') {
        if (!isAiTaskParticipantValue('AiTaskParticipantQuery', value)) throw invalid();
        const result = await participants.read(value, signal);
        if (!isAiTaskParticipantValue('AiTaskParticipantObservation', result) || result.state === 'observed'
          && (result.participant.taskId !== value.taskId || result.participant.subjectId !== value.subjectId)) throw unavailable();
        return result;
      }
      if (action === 'replace') {
        if (!isAiTaskParticipantValue('AiTaskParticipantCommand', value)) throw invalid();
        let result;
        try { result = await participants.replace(value, signal); }
        catch (error) {
          if (error instanceof AiTaskRepositoryError || error instanceof HttpException && [401, 403].includes(error.getStatus())) throw error;
          // A failed transaction reply is not evidence that the original write rolled back.
          throw new AiTaskRunnerError('AI_RESULT_UNKNOWN');
        }
        if (!isAiTaskParticipantValue('AiTaskParticipantOperation', result) || result.state !== 'committed'
          || result.operationId !== value.operationId || result.participant.taskId !== value.taskId
          || result.participant.subjectId !== value.subjectId || result.participant.state !== value.state
          || result.participant.revision !== (value.expectedRevision ?? 0) + 1
          || value.state === 'active' && Date.parse(result.participant.expiresAt) !== Date.parse(value.expiresAt))
          throw new AiTaskRunnerError('AI_RESULT_UNKNOWN');
        return result;
      }
      if (!isAiTaskParticipantValue('AiTaskParticipantOperationQuery', value)) throw invalid();
      const result = await participants.operation(value, signal);
      if (!isAiTaskParticipantValue('AiTaskParticipantOperation', result) || result.operationId !== value.operationId
        || result.state === 'committed' && (result.participant.taskId !== value.taskId || result.participant.subjectId !== value.subjectId)) throw unavailable();
      return result;
    }, { maxWaitMs: 8000 }), 'read_participant_operation');
  }

  @Post(AI_TASK_PARTICIPANT_HTTP.read) @HttpCode(200) @Header('Cache-Control', 'no-store')
  read(@Req() request: AiRequestAbortSource, @Body() value: unknown) { return this.respond(request, value, 'read'); }

  @Post(AI_TASK_PARTICIPANT_HTTP.replace) @HttpCode(200) @Header('Cache-Control', 'no-store')
  replace(@Req() request: AiRequestAbortSource, @Body() value: unknown) { return this.respond(request, value, 'replace'); }

  @Post(AI_TASK_PARTICIPANT_HTTP.operation) @HttpCode(200) @Header('Cache-Control', 'no-store')
  operation(@Req() request: AiRequestAbortSource, @Body() value: unknown) { return this.respond(request, value, 'operation'); }
}
