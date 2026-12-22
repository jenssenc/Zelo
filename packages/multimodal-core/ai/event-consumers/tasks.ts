/** 消费原Task持久化和宿主已有Runner。创建、运行、成果分别报告；unknown恢复只读原键，绝不重派。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { EventAnalysisText, EventTaskRequest, eventInputHash, type EventWorkItem } from "./contracts";
import type { EventAnalysisRunner, EventResultRelease, EventTaskFirstStart, EventTaskPersistence, EventTaskSession } from "./ports";
import type { createEventTaskSources } from "./task-sources";

type Sources = ReturnType<typeof createEventTaskSources>;
type Observation = Awaited<ReturnType<EventTaskPersistence["readCreation"]>>;
const resultRequest = EventTaskRequest.extend({ resultId: z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/) }).strict();
const claimSchema = z.object({ taskId: z.string().min(1).max(191), runId: z.string().min(1).max(191), holderId: z.string().min(1).max(191),
  expectedTaskRevision: z.number().int().positive(), expectedRunRevision: z.number().int().positive(),
  expectedFencingToken: z.string().regex(/^\d+$/), leaseMs: z.number().int().positive(), recovery: z.literal(false).optional() }).strict();
function sameInput(before: EventWorkItem, after: EventWorkItem) {
  if (before.key !== after.key || eventInputHash(before) !== eventInputHash(after))
    throw new MultimodalError("revision_conflict", "原事件输入已经变化");
}
export function createEventAnalysisConsumer(input: { sources: Sources; session: EventTaskSession;
  firstStart?: EventTaskFirstStart; execution?: EventAnalysisRunner; results?: EventResultRelease }) {
  const { sources, session } = input;
  const read = async (request: EventTaskRequest) => {
    const before = await sources.readCurrent(request), original = await session.tasks.readCreation(before.locator), after = await sources.readCurrent(request);
    sameInput(before.item, after.item);
    return { item: after.item, original, execution: "not_invoked" as const, businessExecution: false as const };
  };
  return {
    /** 普通当前主体明确点击分析；事件交接本身不等于后台模型委托。 */
    async start(inputRequest: unknown, signal?: AbortSignal) {
      const request = EventTaskRequest.parse(inputRequest), before = await sources.readCurrent(request);
      const original = await session.tasks.readCreation(before.locator);
      if (original.state !== "not_observed") return read(request);
      if (signal?.aborted) throw new MultimodalError("state_conflict", "原分析尚未启动");
      const current = await sources.readCurrent(request); sameInput(before.item, current.item);
      if (current.item.state !== "pending") throw new MultimodalError("revision_conflict", "原待办已处理或更正，只可读原结果");
      if (!input.firstStart) return { ...await read(request), execution: "not_connected" as const };
      const entry = z.enum(["first_start", "observe_only"]).parse(await input.firstStart.enter(current.item, current.locator));
      if (entry === "observe_only") return read(request);
      let task;
      try { task = await session.tasks.create(session.transaction, current.locator); }
      catch (error) {
        // 权限/版本失败仍拒绝；未知存储错误才回读原号。未观察到不能证明提交已回滚。
        if (error instanceof MultimodalError || error instanceof Error && "code" in error
          && ["AI_ACCESS_DENIED", "AI_INVALID_INPUT", "AI_RESOURCE_UNAVAILABLE", "AI_REVISION_CONFLICT"].includes(String(error.code))) throw error;
        const recovered = await read(request);
        const uncertain: Observation = { state: "unknown", creationKey: current.locator.creationKey, retryable: false, nextAction: "reconcile", task: null };
        return { ...recovered, original: recovered.original.state === "not_observed" ? uncertain : recovered.original };
      }
      // 并发同键返回原Task时不再领取；原公开Runner负责其持久租约/计量和恢复。
      if (task.replayed) return read(request);
      const after = await sources.readCurrent(request); sameInput(current.item, after.item);
      if (after.item.state !== "pending" || signal?.aborted) return read(request);
      if (!input.execution) return { ...await read(request), execution: "not_connected" as const };
      const claim = claimSchema.parse(await input.execution.prepareOriginal(after.item, task));
      if (claim.taskId !== task.taskId || claim.runId !== task.runId || claim.expectedTaskRevision !== task.revision || task.status !== "queued")
        throw new MultimodalError("operation_conflict", "Runner领取不属于本原Task/Run");
      const ready = await sources.readCurrent(request); sameInput(after.item, ready.item);
      if (ready.item.state !== "pending" || signal?.aborted) return read(request);
      try {
        const outcome = await input.execution.runner.run(claim, signal);
        return { ...await read(request), execution: "invoked" as const, outcome };
      } catch (error) {
        if (error instanceof MultimodalError) throw error;
        // 不重跑prepare、run，也不自动创建替代任务/模型；保留原Task与真实业务状态。
        return { ...await read(request), execution: "unknown" as const };
      }
    },
    observe: (inputRequest: unknown) => read(EventTaskRequest.parse(inputRequest)),
    async readResult(inputRequest: unknown) {
      const parsed = resultRequest.parse(inputRequest), request = EventTaskRequest.parse({ sceneCode: parsed.sceneCode, inputRef: parsed.inputRef });
      const original = await read(request);
      if (original.original.state !== "observed") return { ...original, result: null, release: "not_observed" as const };
      const task = original.original.task!, result = await session.tasks.readResult({ taskId: task.taskId, resultId: parsed.resultId });
      if (result.taskId !== task.taskId || result.runId !== task.runId) throw new MultimodalError("denied", "成果不属于本原Task/Run");
      const current = await sources.readCurrent(request); sameInput(original.item, current.item);
      const { payload: _payload, ...metadata } = result;
      const base = { ...original, item: current.item, result: metadata };
      if (current.item.state !== "pending" || current.item.currentRevision !== original.item.currentRevision)
        return { ...base, release: "source_changed" as const };
      if (result.status !== "succeeded" || !result.completeMeasurement || result.payload === null)
        return { ...base, release: "not_confirmed" as const };
      if (!input.results) return { ...base, release: "not_connected" as const };
      const released = EventAnalysisText.parse(await input.results.release(current.item, result));
      const after = await sources.readCurrent(request); sameInput(current.item, after.item);
      if (after.item.state !== "pending" || after.item.currentRevision !== current.item.currentRevision
        || released.inputHash !== eventInputHash(after.item) || released.sourceRevision !== after.item.source.revision
        || requestFingerprint(released.target) !== requestFingerprint(after.item.target))
        throw new MultimodalError("revision_conflict", "成果来源或当前对象已变化，正文未释放");
      return { ...base, item: after.item, release: "released" as const, analysis: released };
    }
  };
}
