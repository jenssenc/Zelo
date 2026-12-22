/** 本人Task的原创建/观察/成果消费者；没有新Runtime，unknown不再次create或run。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { AssistantId, CustomerBusinessObservation, CustomerReleasedResult, CustomerSourceReference, CustomerTaskLocator, CustomerTaskQuery } from "./contracts";
import { customerDenied, customerMissing, withCustomer } from "./authority";
import type { createCustomerBusinessSources } from "./business";
import type { CustomerAssistantSession, CustomerOriginalStart, CustomerResultRelease, CustomerTaskBindings } from "./ports";

const claim = z.object({ taskId: AssistantId, runId: AssistantId, holderId: AssistantId, expectedTaskRevision: z.number().int().positive(),
  expectedRunRevision: z.number().int().positive(), expectedFencingToken: z.string().regex(/^\d+$/), leaseMs: z.number().int().min(1).max(120000),
  recovery: z.literal(false).optional() }).strict();
export function createCustomerTaskConsumer(input: { session: CustomerAssistantSession; scenes: readonly string[];
  business: ReturnType<typeof createCustomerBusinessSources>; bindings?: CustomerTaskBindings; start?: CustomerOriginalStart; results?: CustomerResultRelease }) {
  const { session, business } = input, scenes = z.array(AssistantId).min(1).max(10).parse(input.scenes);
  const scene = (value: string) => { if (!scenes.includes(value)) customerDenied(); };
  const task = async (taskId: string) => {
    const snapshot = await session.observation.snapshot({ taskId }); scene(snapshot.sceneCode);
    if (!input.bindings) return customerMissing("MM21当前client场景与来源权威未接通");
    await input.bindings.authorizeScene(await session.authority.actions.resolve(taskId, "read_metadata"), snapshot.sceneCode);
    return snapshot;
  };
  const readBindings = async (context: Parameters<CustomerTaskBindings["sources"]>[0], taskId: string) => {
    if (!input.bindings) return customerMissing("MM21原Task业务来源接点未接通");
    const sources = z.array(CustomerSourceReference).max(20).parse(await input.bindings.sources(context, taskId));
    if (new Set(sources.map(value => requestFingerprint(value))).size !== sources.length) customerDenied();
    return sources;
  };
  const creation = (locator: CustomerTaskLocator) => withCustomer(session, async context => {
    scene(locator.sceneCode);
    if (!input.bindings) return customerMissing("MM21原持久输入与当前client发布权威未接通");
    await input.bindings.authorizeInput(context, locator, "read_original");
    const original = await session.tasks.readCreation(locator);
    await input.bindings.authorizeInput(context, locator, "read_original");
    return { locator, original, execution: "not_invoked" as const, businessExecution: false as const };
  });
  return {
    assertTask: (taskId: string) => withCustomer(session, () => task(AssistantId.parse(taskId)), { taskId, operation: "read_metadata" }),
    async list(raw: unknown) {
      const query = CustomerTaskQuery.parse(raw); scene(query.sceneCode);
      return withCustomer(session, async context => {
        if (!input.bindings) return customerMissing("MM21当前client场景发布权威未接通");
        await input.bindings.authorizeScene(context, query.sceneCode);
        const page = await session.observation.list(query);
        for (const row of page.items) scene(row.sceneCode);
        await input.bindings.authorizeScene(context, query.sceneCode);
        return page;
      });
    },
    async snapshot(raw: unknown) {
      const { taskId } = z.object({ taskId: AssistantId }).strict().parse(raw);
      return withCustomer(session, async context => {
        const snapshot = await task(taskId);
        if (!input.bindings) return { snapshot, sourceStatus: "not_connected" as const, cards: [], clientMultiAgent: "not_connected" as const };
        const sources = await readBindings(context, taskId), cards = [];
        for (const reference of sources) cards.push(await business.read(session.principal, reference));
        if (requestFingerprint(await readBindings(context, taskId)) !== requestFingerprint(sources))
          throw new MultimodalError("revision_conflict", "原任务引用已变化，请重读本人任务");
        for (let index = 0; index < sources.length; index++) {
          const current = await business.read(session.principal, sources[index]);
          if (current.sourceHash !== cards[index].sourceHash) throw new MultimodalError("revision_conflict", "原业务内容已变化，请重读任务卡片");
        }
        await task(taskId);
        return { snapshot, sourceStatus: "available" as const, cards, clientMultiAgent: "not_connected" as const };
      }, { taskId, operation: "read_metadata" });
    },
    async events(raw: unknown) {
      const query = z.object({ taskId: AssistantId, after: z.string().regex(/^\d+$/), limit: z.number().int().min(1).max(50).default(20) }).strict().parse(raw);
      return withCustomer(session, async () => { await task(query.taskId); return session.observation.events(query); }, { taskId: query.taskId, operation: "read_events" });
    },
    observeCreation: (raw: unknown) => creation(CustomerTaskLocator.parse(raw)),
    async start(raw: unknown, signal?: AbortSignal) {
      const locator = CustomerTaskLocator.parse(raw), before = await creation(locator);
      if (before.original.state !== "not_observed") return before;
      if (!input.start) return { ...before, execution: "not_connected" as const };
      return withCustomer(session, async context => {
        await input.bindings!.authorizeInput(context, locator, "start");
        signal?.throwIfAborted();
        const disposition = z.enum(["first_start", "observe_only"]).parse(await input.start!.enter(context, locator));
        if (disposition === "observe_only") return creation(locator);
        let created;
        try { created = await session.tasks.create(session.authority.transaction, locator); }
        catch (error) {
          if (error instanceof MultimodalError || error instanceof Error && "code" in error
            && ["AI_ACCESS_DENIED", "AI_INVALID_INPUT", "AI_REVISION_CONFLICT"].includes(String(error.code))) throw error;
          return { ...await creation(locator), execution: "unknown" as const, retryable: false as const };
        }
        if (created.replayed || signal?.aborted) return creation(locator);
        await input.bindings!.authorizeInput(context, locator, "start");
        const command = claim.parse(await input.start!.prepareOriginal(context, created));
        if (command.taskId !== created.taskId || command.runId !== created.runId || command.expectedTaskRevision !== created.revision || created.status !== "queued") customerDenied();
        if (signal?.aborted) return creation(locator);
        try { const outcome = await input.start!.runner.run(command, signal); return { ...await creation(locator), execution: "invoked" as const, outcome }; }
        catch (error) { if (error instanceof MultimodalError) throw error; return { ...await creation(locator), execution: "unknown" as const, retryable: false as const }; }
      });
    },
    async result(raw: unknown) {
      const query = z.object({ taskId: AssistantId, resultId: AssistantId }).strict().parse(raw);
      return withCustomer(session, async context => {
        await task(query.taskId);
        if (!input.results || !input.bindings) return { status: "not_connected" as const, result: null };
        const sources = await readBindings(context, query.taskId), original = await session.tasks.readResult(query);
        if (original.taskId !== query.taskId || original.resultId !== query.resultId) customerDenied();
        if (original.status !== "succeeded" || !original.completeMeasurement || original.payload === null)
          return { status: "not_ready" as const, taskId: query.taskId, resultId: query.resultId, originalStatus: original.status,
            completeMeasurement: original.completeMeasurement, result: null, retryable: false as const };
        const released = CustomerReleasedResult.parse(await input.results.release(context, original));
        if (released.taskId !== query.taskId || released.resultId !== query.resultId
          || released.sources.some(reference => !sources.some(source => requestFingerprint(source) === requestFingerprint(reference)))) customerDenied();
        for (const reference of released.sources) await business.read(session.principal, reference);
        for (const observation of released.business) {
          const actual = CustomerBusinessObservation.parse(await input.results.observeBusiness(context, original, observation.operationId));
          if (requestFingerprint(actual) !== requestFingerprint(observation)) customerDenied();
        }
        if (requestFingerprint(await readBindings(context, query.taskId)) !== requestFingerprint(sources)) customerDenied();
        const after = await session.tasks.readResult(query);
        if (after.status !== "succeeded" || !after.completeMeasurement || after.payload === null || after.contentHash !== original.contentHash) customerDenied();
        return { status: "released" as const, result: released };
      }, { taskId: query.taskId, operation: "read_step_terminal" });
    }
  };
}
