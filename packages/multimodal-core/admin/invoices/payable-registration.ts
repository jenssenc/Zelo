/** 原应付费用定位供应商来票；只带真实交易关联与待核名称，不把采购金额或税率生成票面。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import type { Charge } from "../../src/settlements/contracts";
import { selectedCharge } from "../settlements/source-selection";
import { destination, permit } from "./shared";

const eligible = (enterpriseId: string, charge: Charge) => charge.enterpriseId === enterpriseId && charge.state === "confirmed"
  && charge.direction === "payable" && charge.source.kind !== "claim" && charge.buyer.enterpriseId === enterpriseId
  && charge.seller.directoryPartyId === charge.counterpartyId;

export function invoicePayableRegistrationAction(enterpriseId: string, charge: Charge): CoreAdminPageAction<unknown> | undefined {
  if (!eligible(enterpriseId, charge)) return;
  return { id: "register-from-payable", kind: "navigate", label: "登记本费用供应商来票", permissions: permit("invoices:register"),
    to: destination("invoice-form", { enterpriseId: charge.enterpriseId, action: "register-from-payable", recordId: charge.id }) };
}

export function invoicePayableRegistration(input: unknown, scope: { tenantId: string; enterpriseId: string; chargeId: string }) {
  const detail = selectedCharge(input, { ...scope, direction: "payable" }), { charge } = detail;
  if (!eligible(scope.enterpriseId, charge)) throw new Error("请从本企业已确认采购应付登记来票；赔付须核原理赔税务依据");
  const party = (value: Charge["seller"]) => ({ kind: value.kind, legalName: value.legalName, taxId: null, addressAndPhone: "", bankDetails: "" });
  return { detail, fields: { colour: "blue" as const, direction: "incoming" as const, counterpartyId: charge.counterpartyId,
    requestId: null, affectedChargeIds: [charge.id], attachments: [], lines: [],
    header: { currency: "CNY" as const, agencyEvidence: null, seller: party(charge.seller), buyer: party(charge.buyer) } } };
}
