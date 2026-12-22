/** 普通凭证与账单复用已读费用来源；用户明确采用原主体后才填表，不触发资金或账单写入。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, QueryState, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementId } from "../../src/settlements/contracts";
import { ConfirmedChargeSelect } from "./charge-select";
import { ordinaryChargeOrigin, type OrdinaryChargeOrigin } from "./charge-origin";
import { settlementPath, useSettlementNavigation } from "./shared";

interface Props { enterpriseId: string; disabled: boolean; purpose: "movement" | "statement"; initialChargeId?: string; onSelect(value: OrdinaryChargeOrigin): void }
export function ChargeOriginPicker(props: Props) {
  const { queryKey } = useCoreRequest();
  return <OriginalChargePicker key={JSON.stringify([queryKey, props.enterpriseId, props.purpose, props.initialChargeId])} {...props} />;
}
function OriginalChargePicker({ enterpriseId, disabled, purpose, initialChargeId, onSelect }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const [selectedChargeId, setChargeId] = useState<string>(), chargeId = initialChargeId ?? selectedChargeId,
    tenantId = session.data?.tenantId, allowed = can("settlements:read") && Boolean(tenantId) && session.isCurrent("multimodal");
  const query = useQuery({ queryKey: [...queryKey, "ordinary-charge-origin", enterpriseId, chargeId], enabled: allowed && Boolean(chargeId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!tenantId || !chargeId) throw new Error("当前企业和原费用尚未选定");
      const id = SettlementId.parse(chargeId);
      return ordinaryChargeOrigin(await request(settlementPath(enterpriseId, `charges/${id}`), { signal }), { tenantId, enterpriseId, chargeId: id });
    } });
  const ready = allowed && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" && !query.error;
  if (!allowed) return null;
  return <>
    {!initialChargeId && <Form.Item label="从已确认费用带入原主体（可选）"><ConfirmedChargeSelect enterpriseId={enterpriseId} value={chargeId} onChange={setChargeId} disabled={disabled} /></Form.Item>}
    {chargeId && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {ready && query.data && <><RecordFacts items={[
        { key: "party", label: query.data.movement.kind === "receipt" ? "原合同客户" : "原供应商", value: query.data.partyName },
        { key: "direction", label: "本企业方向", value: query.data.movement.kind === "receipt" ? "收款／应收" : "付款／应付" },
        { key: "business", label: "原合同编号", value: query.data.charge.business.id }
      ]} />{initialChargeId && <Button disabled={disabled} onClick={() => query.refetch()}>重新读取原费用</Button>}
        <Button disabled={disabled} onClick={() => { if (!ready || !query.data) throw new Error("请先完成原费用读取"); onSelect(query.data); }}>
          {purpose === "movement" ? "采用原收付主体与合同" : "采用原对账主体并选入费用"}</Button>
        <Alert type="info" title={purpose === "movement" ? "凭证金额、实际付款人与收款人按银行原凭证填写" : "本次账单金额逐行确认后保存"}
          description={purpose === "movement" ? "选入费用不代表实收、实付或已核销。" : "选入原费用不会自动提交账单，也不会再次收款。"} /></>}
    </QueryState>}
  </>;
}
