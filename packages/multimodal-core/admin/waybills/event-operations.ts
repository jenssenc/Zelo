/** 草稿办理读原作者收据，正式提交读原发到观察；恢复保留原号、原版本与确认依据，不重新执行。 */
import { TransportEventDraftReceipt, TransportEventDraftReceiptLookup, SubmitTransportEventDraft, TransportEventSubmissionLookup,
  type TransportEventDraft } from "../../src/waybills/event-drafts/contracts";
import { WaybillReceiptSchema } from "../../src/waybills/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";

export function useTransportEventDraftOperation(enterpriseId: string, draftId?: string) {
  return useMultimodalOriginalOperation({ module: "transport-event-drafts", receipt: TransportEventDraftReceipt.parse,
    lookup: TransportEventDraftReceiptLookup.parse,
    identity: receipt => ({ id: receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, subjectId: receipt.requesterUserId }),
    recovery: { lookup: (request, operationId) => request(`/enterprises/${enterpriseId}/transport-event-draft-operations/${operationId}`) }
  }, draftId, enterpriseId);
}

export function useTransportEventSubmissionOperation(draft: TransportEventDraft) {
  return useMultimodalOriginalOperation({ module: "transport-event-submissions", receipt: input => {
    const receipt = WaybillReceiptSchema.parse(input), state = draft.kind === "depart" ? "departed" : "arrived";
    if (receipt.action !== (draft.kind === "depart" ? "depart_trip" : "arrive_trip") || receipt.requesterUserId !== null
      || receipt.records.filter(value => value.kind === "trip").length !== 1
      || receipt.records.filter(value => value.kind === "waybill").length !== draft.source.affected.length
      || new Set(receipt.records.map(value => `${value.kind}:${value.id}`)).size !== receipt.records.length
      || !receipt.records.some(value => value.kind === "trip" && value.id === draft.source.trip.id && value.revision === draft.source.trip.revision + 1 && value.state === state)
      || draft.source.affected.some(source => !receipt.records.some(value => value.kind === "waybill" && value.id === source.id && value.revision === source.revision + 1 && value.state === state)))
      throw new Error("原结果未覆盖本材料的整趟及全部运单");
    return receipt;
  }, lookup: input => {
    const result = TransportEventSubmissionLookup.parse(input);
    return result.status === "unknown" ? { status: "unavailable" } as const : result;
  }, identity: receipt => ({ id: draft.id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }),
  recovery: { command: SubmitTransportEventDraft.parse, lookup: (request, operationId, original) => {
    const command = SubmitTransportEventDraft.parse(original);
    if (command.operationId !== operationId) throw new Error("原提交号与恢复材料不符");
    return request(`/enterprises/${draft.enterpriseId}/transport-event-drafts/${draft.id}/observe`, { method: "post", data: command, retryAuthentication: false });
  } } }, draft.id, draft.enterpriseId);
}
