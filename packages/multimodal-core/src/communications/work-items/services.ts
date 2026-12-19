/** 普通待办来源仅消费根已有服务与原事务；期间及业务下钻沿原权威，不装配Task、Runner或C06。 */
import { MultimodalError } from "../../contracts";
import { MultimodalService, type MultimodalExecution } from "../../service";
import { createMultimodalReportingSources } from "../../finance-reporting-sources";
import { readReportingReferenceIn } from "../../reporting/references";
import { createPostgresEventNatives } from "./natives";
import { createPostgresEventRecords } from "./postgres";
import { MultimodalEventConsumerService } from "./service";
import type { EventNatives, EventServices } from "./ports";

export function createEventConsumerSources(core: MultimodalService, natives: EventNatives): EventServices {
  if (!(core instanceof MultimodalService)) throw new MultimodalError("state_conflict", "原待办须使用根已有Core服务实例");
  const original = createMultimodalReportingSources(() => core);
  return { core, reporting: { referenceIn: (context, reference) => natives.withNative(context, async () => {
    const current = await core.reporting.authorizeReportIn(context.store, context.access, context.principal, reference.enterpriseId);
    return readReportingReferenceIn(current, original, reference);
  }) } };
}

export function createPostgresEventConsumerServices(input: { execution: MultimodalExecution; core: MultimodalService; clock?: () => Date }) {
  const natives = createPostgresEventNatives(), records = createPostgresEventRecords(natives);
  const sources = createEventConsumerSources(input.core, natives);
  return { eventConsumers: new MultimodalEventConsumerService(input.execution, records, sources, input.clock), natives };
}
