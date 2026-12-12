/** 只把原automation事件交接为有限持久引用；实际发送及attempt/status只归原AsyncJob。 */
import { randomUUID } from "node:crypto";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { PlatformEventState } from "@rental-os/platform-contracts/events";
import { CarrierOutbox } from "./contracts";
import type { CarrierContext, CarrierOutboundSources } from "./ports";
import { fail } from "./rules";
export async function appendCarrierEventIn<Native>(context: CarrierContext<Native>, event: Readonly<CoreEventEnvelope>, state: PlatformEventState, sources: CarrierOutboundSources<Native>, clock = () => new Date()) {
  if (event.tenantId !== context.tenantId || event.coreId !== "multimodal") fail("denied", "事件不属于本Core原租户");
  for (const connection of await context.store.carriers.active()) {
    const capability = connection.capabilities.find(cap => cap.kind === "event" && cap.operation === event.type && cap.version === event.version);
    if (connection.direction === "inbound" || !connection.target || !capability) continue;
    if (await context.store.carriers.outboxEvent(connection.id, event.id)) continue;
    const authorization = await sources.authorizeIn(context, connection, event); if (!authorization.allowed || authorization.sourceSystems.includes(connection.sourceSystem)) continue;
    if (authorization.fields.some(field => !capability.fields.includes(field))) fail("denied", "事件投影超出连接字段范围");
    const sourceSystems = authorization.sourceSystems.at(-1) === "multimodal-platform" ? [...authorization.sourceSystems] : [...authorization.sourceSystems, "multimodal-platform"];
    if (new Set(sourceSystems).size !== sourceSystems.length || sourceSystems.length > 8) continue;
    const reason = state !== "recorded" ? "original-event-needs-review" : !sources.enqueueIn ? "original-job-not-connected" : null;
    let value = CarrierOutbox.parse({ id: randomUUID(), tenantId: context.tenantId, enterpriseId: connection.enterpriseId, connectionId: connection.id,
      connectionRevision: connection.revision, eventId: event.id, eventType: event.type, eventVersion: event.version, target: connection.target,
      objectId: event.object.objectId, objectRevision: event.object.revision, rootEventId: event.rootEventId, causeEventId: event.causeEventId,
      sourceSystems, fields: authorization.fields, occurredAt: event.occurredAt,
      disposition: reason ? "held" : "ready", reason, createdAt: clock().toISOString(), executionId: null, jobId: null, actionKey: null });
    if (!reason && sources.enqueueIn) {
      const job = await sources.enqueueIn(context, value);
      if (!job.executionId || !job.jobId || !job.actionKey) fail("state_conflict", "原公共作业未返回准确引用");
      value = CarrierOutbox.parse({ ...value, ...job });
    }
    await context.store.carriers.appendOutbox(value);
  }
}
