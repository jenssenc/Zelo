/** 银行核实页只展示原凭证和保存时的账户；实际到账确认仍由原资金服务办理。 */
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { MovementDetailSchema, type MoneyMovement } from "../../src/settlements/contracts";
import { at } from "./shared";

export function movementVerificationSource(input: unknown, target: { tenantId: string; enterpriseId: string; movementId: string }) {
  const { movement } = MovementDetailSchema.parse(input);
  if (movement.tenantId !== target.tenantId || movement.enterpriseId !== target.enterpriseId || movement.id !== target.movementId
    || movement.accountSnapshot.id !== movement.accountId || !["pending", "unknown"].includes(movement.state))
    throw new Error("请从当前获权的待核实收付款凭证办理银行核实");
  return movement;
}

export function MovementVerificationReview({ value }: { value: MoneyMovement }) {
  return <RecordFacts items={[
    { key: "id", label: "原收付款凭证", value: value.id },
    { key: "state", label: "原核实状态", value: value.state === "unknown" ? "银行结果尚未核明" : "凭证待核实" },
    { key: "amount", label: value.kind === "receipt" ? "待核实收款金额" : "待核实付款金额", value: `${value.currency} ${value.amount}` },
    { key: "occurred", label: "凭证发生时间", value: at(value.occurredAt) },
    { key: "payer", label: "实际付款人", value: value.actualPayer },
    { key: "payee", label: "实际收款人", value: value.actualPayee },
    { key: "account", label: "本企业账户名称", value: value.accountSnapshot.accountName },
    { key: "bank", label: "开户银行", value: value.accountSnapshot.bankName },
    { key: "number", label: "原凭证账户尾号", value: value.accountSnapshot.accountNumber.slice(-4) },
    { key: "party", label: "原交易往来方编号", value: value.counterpartyId },
    { key: "business", label: "原业务", value: value.business
      ? `${value.business.kind === "transport" ? "运输合同" : "服务合同"} · ${value.business.id}` : "未指定合同的预收或预付", wide: true },
    ...(value.claim ? [{ key: "claim", label: "原理赔", value: `${value.claim.id} · 修订 ${value.claim.revision}`, wide: true }] : []),
    { key: "voucher", label: "原凭证依据", value: value.voucherEvidence, wide: true },
    ...(value.bankReference ? [{ key: "reference", label: "上次登记的银行引用", value: value.bankReference, wide: true }] : []),
    ...(value.verificationEvidence ? [{ key: "verification", label: "上次核实说明", value: value.verificationEvidence, wide: true }] : [])
  ]} />;
}
