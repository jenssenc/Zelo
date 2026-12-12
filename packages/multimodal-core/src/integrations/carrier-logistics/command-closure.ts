/** 原命令已准备或作业成功都不是关闭证明；逐次核原结果及完整领域对象。 */
import type { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CarrierConnection } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { LogisticsAuthority } from "./authority";
import type { CarrierLogisticsOptions } from "./ports";
import { OutboundCommandOriginalQuery } from "./command-contracts";
import { createCarrierCommandReader } from "./command-reads";
import { verifyCarrierOutboundBusiness } from "./outbound-closure";
export function createCarrierCommandClosure<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>, authority: LogisticsAuthority<Native>) {
  const reader = createCarrierCommandReader(options, authority);
  return async (context: CarrierContext<Native>, connection: CarrierConnection, userId: string, query: z.infer<typeof OutboundCommandOriginalQuery>, expectedSourceDigest?: string) => {
    const original = await reader.evidenceIn(context, connection, userId, query), view = original?.view, snapshot = original?.source.snapshot;
    if (!view || !snapshot || !view.job?.originalOperationId || view.issues.length || !["completed", "rejected"].includes(view.business)
      || expectedSourceDigest && requestFingerprint(original!.source) !== expectedSourceDigest)
      return { status: "pending_authority" as const, reason: "原命令、原作业及双方业务结果尚未核齐", evidenceDigest: view?.evidenceDigest ?? null };
    return verifyCarrierOutboundBusiness(context, connection, userId, query.anchor, authority,
      { operationId: snapshot.binding.operationId, remote: snapshot.remote, local: snapshot.local }, view.evidenceDigest);
  };
}
