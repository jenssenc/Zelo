/** 原收付款表单的理赔来源选择；只读已有费用，选入原引用，保存仍交原财务服务核权。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, Input, QueryState, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementId } from "../../src/settlements/contracts";
import { claimMovementSource, type ClaimMovementSource } from "./claim-movement-source";
import { settlementPath, useSettlementNavigation } from "./shared";

interface Props { enterpriseId: string; disabled: boolean; initialChargeId?: string; onSelect(source: ClaimMovementSource): void }
export function ClaimMovementSelector(props: Props) {
  const { queryKey } = useCoreRequest();
  return <ClaimMovementPicker key={JSON.stringify([queryKey, props.enterpriseId, props.initialChargeId])} {...props} />;
}
function ClaimMovementPicker({ enterpriseId, disabled, initialChargeId, onSelect }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const initial = SettlementId.safeParse(initialChargeId);
  const [chargeId, setChargeId] = useState(initial.success ? initial.data : ""), [target, setTarget] = useState<string | undefined>(initial.success ? initial.data : undefined),
    [inputError, setInputError] = useState<unknown>();
  const tenantId = session.data?.tenantId, allowed = can("settlements:read") && Boolean(tenantId) && session.isCurrent("multimodal");
  const query = useQuery({ queryKey: [...queryKey, "claim-movement-source", enterpriseId, target], enabled: allowed && Boolean(target),
    queryFn: async ({ signal }) => {
      if (!tenantId || !target) throw new Error("当前企业或原理赔费用尚未选定");
      return claimMovementSource(await request(settlementPath(enterpriseId, `charges/${target}`), { signal, retryAuthentication: false }),
        { tenantId, enterpriseId, chargeId: target });
    } });
  const ready = allowed && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle"
    && !query.error && target === chargeId.trim();
  const lookup = async () => {
    setInputError(undefined);
    try { const id = SettlementId.parse(chargeId.trim()); if (id === target) await query.refetch({ throwOnError: true }); else setTarget(id); }
    catch (error) { setInputError(error); throw error; }
  };
  return <>
    <Form.Item label="原已确认理赔费用编号"><Input value={chargeId} disabled={disabled || !allowed || initial.success} onChange={event => setChargeId(event.target.value)} /></Form.Item>
    <Button disabled={disabled || !allowed || query.isFetching} onClick={lookup}>读取原理赔费用</Button>
    {inputError !== undefined && <Alert type="error" title="理赔来源未读成功" description="请核对原已确认费用编号后重试，原表单输入仍保留。" />}
    {target && <QueryState loading={query.isPending || query.isFetching || query.isPlaceholderData} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {ready && query.data && <><RecordFacts items={[
        { key: "charge", label: "原费用", value: query.data.chargeId }, { key: "claim", label: "原理赔与修订", value: `${query.data.fields.claim.id} · v${query.data.fields.claim.revision}` },
        { key: "direction", label: "原债务方向", value: query.data.directionLabel }, { key: "party", label: "原往来主体", value: query.data.partyName },
        { key: "business", label: "原合同", value: query.data.fields.business.id }
      ]} /><Button disabled={disabled} onClick={() => { if (!ready || !query.data) throw new Error("请先完成当前理赔来源读取"); onSelect(query.data); }}>选入原理赔引用</Button></>}
    </QueryState>}
    {target && query.fetchStatus === "paused" && <Alert type="info" title="理赔来源读取已暂停" description="恢复连接后重新读取，当前不提供旧来源选择。" />}
  </>;
}
