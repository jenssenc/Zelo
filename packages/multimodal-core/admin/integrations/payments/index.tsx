/** 企业支付普通管理页面贡献；路由菜单、权限及包资产由中心注册。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { CreditCard, ShieldCheck } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { EnterpriseEntry, EnterprisePickerList } from "../../transport-resources/shared";
import { Alert, CorePage, DataTableText, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, type DataTableStatusTone, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { Id, MerchantBindingPage, type MerchantBinding } from "../../../src/integrations/payments/contracts";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  StatusPill,
  TabularText,
} from "../../list-ui";
import { PaymentMerchantEditorPage } from "./editor";
import { PaymentMerchantDetailPage } from "./detail";
import { PaymentOriginalPage } from "./recovery";
import { bindingStates, destination, merchantPath, permit, providerLabels, usePaymentNavigation } from "./shared";

const bindingTone: Record<MerchantBinding["state"], DataTableStatusTone> = {
  draft: "neutral",
  active: "success",
  disabled: "error",
};

function PaymentHomePage() { const { queryKey } = useCoreRequest(); return <Home key={JSON.stringify(queryKey)} />; }
function Home() {
  const { can, navigate } = usePaymentNavigation();
  return <EnterpriseEntry pageId="payment-merchants" render={id => <Merchants enterpriseId={id} direct />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("payment-merchants", { enterpriseId: row.id })}>查看收款渠道</RowAction>}
    cardActions={(row, afterClose) => <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("payment-merchants", { enterpriseId: row.id }))}>查看收款渠道</NativeButton>}
  /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function PaymentMerchantsPage() { const { params } = usePaymentNavigation(), { queryKey } = useCoreRequest(); return <Merchants key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} />; }
function Merchants({ enterpriseId, direct }: { enterpriseId: string; direct?: boolean }) {
  const { request, queryKey } = useCoreRequest(), { navigate } = usePaymentNavigation(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "payment-merchants", enterpriseId, offset, limit], query = useQuery({ queryKey: key, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => MerchantBindingPage.parse(await request(merchantPath(enterpriseId), { signal, params: { offset, limit } })) });
  const cardView: ListCard<MerchantBinding> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.name,
    subtitle: row => `${providerLabels[row.provider]} · ${row.merchantId}`,
    status: row => <>
      <StatusPill tone={bindingTone[row.state]}>{bindingStates[row.state]}</StatusPill>
      <CardBadge>v{row.revision}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={CreditCard}>应用号：{row.appId}</CardMetaRow>
          <CardMetaRow icon={ShieldCheck} muted>{row.verification ? `已核验：${row.verification.legalName}` : `核验引用：${row.verificationReference}`}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="最近更新" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="企业商户绑定">
        <CardFacts items={[
          { label: "商户名称", value: row.name },
          { label: "支付渠道", value: providerLabels[row.provider] },
          { label: "商户号", value: row.merchantId },
          { label: "应用号", value: row.appId },
          { label: "状态", value: bindingStates[row.state] },
          { label: "版本", value: `v${row.revision}` },
          { label: "核验引用", value: row.verificationReference },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" disabled={query.isFetching || Boolean(query.error)} onClick={() => afterClose(() => navigate("payment-merchant-detail", { enterpriseId, bindingId: row.id }))}>查看办理</NativeButton>
    ),
  };
  return <CorePage title="企业商户绑定" actions={[
    ...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("payment-integrations") }]),
    { id: "new", kind: "navigate", label: "登记商户草稿", emphasis: "primary", permissions: permit("payment-integrations:manage"), to: destination("payment-merchant-edit", { enterpriseId, bindingId: "new" }) }
  ]}>
    <MultimodalList<MerchantBinding> query={query} queryKey={key} rowKey="id" caption="企业商户绑定" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      columns={[
        { title: "商户", key: "merchant", ...columnRole.primary(220), render: (_, row) => <DataTableText primary={row.name} secondary={`${providerLabels[row.provider]} · ${row.merchantId}`} /> },
        { title: "应用号", dataIndex: "appId", ...columnRole.code(148), render: value => <TabularText>{value}</TabularText> },
        { title: "状态", key: "state", ...columnRole.status(100), render: (_, row) => <StatusPill tone={bindingTone[row.state]}>{bindingStates[row.state]}</StatusPill> },
        { title: "版本", dataIndex: "revision", ...columnRole.compact(76), render: value => <TabularText>{`v${value}`}</TabularText> },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction disabled={query.isFetching || Boolean(query.error)} onClick={() => navigate("payment-merchant-detail", { enterpriseId, bindingId: row.id })}>查看办理</RowAction></RowActions> }
      ]} />
  </CorePage>;
}
export function paymentIntegrationPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "payment-integrations", path: "/payment-integrations", title: "企业收款渠道", menu: {}, permissions: permit("payment-integrations:read"), component: PaymentHomePage },
    { id: "payment-merchants", path: "/payment-integrations/enterprises/:enterpriseId", title: "企业商户绑定", parent: "payment-integrations", permissions: permit("payment-integrations:read"), component: PaymentMerchantsPage },
    { id: "payment-merchant-detail", path: "/payment-integrations/enterprises/:enterpriseId/:bindingId", title: "商户办理", parent: "payment-integrations", permissions: permit("payment-integrations:read"), component: PaymentMerchantDetailPage },
    { id: "payment-merchant-edit", path: "/payment-integrations/enterprises/:enterpriseId/edit/:bindingId", title: "商户草稿", parent: "payment-integrations", permissions: permit("payment-integrations:manage"), component: PaymentMerchantEditorPage },
    { id: "payment-original", path: "/payment-integrations/enterprises/:enterpriseId/:bindingId/items/:itemId", title: "原号查单", parent: "payment-integrations", permissions: permit("payment-integrations:read"), component: PaymentOriginalPage }
  ];
}
