/** 贡献普通企业核验列表、草稿、人工确认与历史；由中心统一注册菜单和标准包资产。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileCheck2, ShieldCheck } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { EnterpriseEntry, EnterprisePickerList } from "../../transport-resources/shared";
import { Alert, CorePage, DataTableText, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, type DataTableStatusTone, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { Id, MerchantVerificationPage, type MerchantVerificationRecord } from "../../../src/integrations/merchant-verification/contracts";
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
import { MerchantVerificationEditorPage } from "./editor";
import { MerchantVerificationDetailPage, MerchantVerificationHistoryPage } from "./detail";
import { destination, permit, useMerchantVerificationNavigation, verificationPath, verificationProviders, verificationStates } from "./shared";

const verificationTone: Record<MerchantVerificationRecord["state"], DataTableStatusTone> = {
  draft: "neutral",
  verified: "success",
  disabled: "error",
};

function MerchantVerificationHomePage() { const { queryKey } = useCoreRequest(); return <Home key={JSON.stringify(queryKey)} />; }
function Home() {
  const { can, navigate } = useMerchantVerificationNavigation();
  return <EnterpriseEntry pageId="merchant-verifications" render={id => <Records enterpriseId={id} direct />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("merchant-verifications", { enterpriseId: row.id })}>查看核验资料</RowAction>}
    cardActions={(row, afterClose) => <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("merchant-verifications", { enterpriseId: row.id }))}>查看核验资料</NativeButton>}
  /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function MerchantVerificationsPage() { const { params } = useMerchantVerificationNavigation(), { queryKey } = useCoreRequest(); return <Records key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} />; }
function Records({ enterpriseId, direct }: { enterpriseId: string; direct?: boolean }) {
  const { request, queryKey } = useCoreRequest(), { navigate } = useMerchantVerificationNavigation(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "merchant-verifications", enterpriseId, offset, limit], query = useQuery({ queryKey: key, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => MerchantVerificationPage.parse(await request(verificationPath(enterpriseId), { signal, params: { offset, limit } })) });
  const cardView: ListCard<MerchantVerificationRecord> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.name,
    subtitle: row => `${verificationProviders[row.provider]} · ${row.merchantId}`,
    status: row => <>
      <StatusPill tone={verificationTone[row.state]}>{verificationStates[row.state]}</StatusPill>
      <CardBadge>v{row.revision}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FileCheck2}>证据文件：{row.files.length} 份 · 上限 ¥{row.maximumAmount}</CardMetaRow>
          <CardMetaRow icon={ShieldCheck} muted>{row.verification ? `已核验：${shortAt(row.verification.verifiedAt)}` : "尚未人工核验"}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="最近更新" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="商户人工核验资料">
        <CardFacts items={[
          { label: "商户名称", value: row.name },
          { label: "支付渠道", value: verificationProviders[row.provider] },
          { label: "商户号", value: row.merchantId },
          { label: "应用号", value: row.appId },
          { label: "收款限额", value: `CNY ${row.maximumAmount}` },
          { label: "证据文件数", value: `${row.files.length} 份` },
          { label: "状态", value: verificationStates[row.state] },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" disabled={query.isFetching || Boolean(query.error)} onClick={() => afterClose(() => navigate("merchant-verification-detail", { enterpriseId, recordId: row.id }))}>查看办理</NativeButton>
    ),
  };
  return <CorePage title="商户人工核验资料" actions={[
    ...(direct ? [] : [{ id: "back", kind: "navigate" as const, slot: "navigation" as const, label: "选择企业", to: destination("merchant-verification-home") }]),
    { id: "new", kind: "navigate", label: "登记核验草稿", emphasis: "primary", permissions: permit("payment-integrations:manage"), to: destination("merchant-verification-edit", { enterpriseId, recordId: "new" }) }
  ]}>
    <MultimodalList<MerchantVerificationRecord> query={query} queryKey={key} rowKey="id" caption="商户人工核验资料" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      columns={[
        { title: "商户", key: "merchant", ...columnRole.primary(220), render: (_, row) => <DataTableText primary={row.name} secondary={`${verificationProviders[row.provider]} · ${row.merchantId}`} /> },
        { title: "收款限额", key: "limit", ...columnRole.money(120), render: (_, row) => <TabularText>{`CNY ${row.maximumAmount}`}</TabularText> },
        { title: "状态", key: "state", ...columnRole.status(100), render: (_, row) => <StatusPill tone={verificationTone[row.state]}>{verificationStates[row.state]}</StatusPill> },
        { title: "版本", dataIndex: "revision", ...columnRole.compact(76), render: value => <TabularText>{`v${value}`}</TabularText> },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction disabled={query.isFetching || Boolean(query.error)} onClick={() => navigate("merchant-verification-detail", { enterpriseId, recordId: row.id })}>查看办理</RowAction></RowActions> }
      ]} />
  </CorePage>;
}
export function merchantVerificationPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "merchant-verification-home", path: "/merchant-verification", title: "企业商户核验", menu: {}, permissions: permit("payment-integrations:read"), component: MerchantVerificationHomePage },
    { id: "merchant-verifications", path: "/merchant-verification/enterprises/:enterpriseId", title: "核验资料", parent: "merchant-verification-home", permissions: permit("payment-integrations:read"), component: MerchantVerificationsPage },
    { id: "merchant-verification-edit", path: "/merchant-verification/enterprises/:enterpriseId/edit/:recordId", title: "核验草稿", parent: "merchant-verification-home", permissions: permit("payment-integrations:manage"), component: MerchantVerificationEditorPage },
    { id: "merchant-verification-detail", path: "/merchant-verification/enterprises/:enterpriseId/:recordId", title: "人工核验", parent: "merchant-verification-home", permissions: permit("payment-integrations:read"), component: MerchantVerificationDetailPage },
    { id: "merchant-verification-replace", path: "/merchant-verification/enterprises/:enterpriseId/:sourceId/replace", title: "核验换版", parent: "merchant-verification-home", permissions: permit("payment-integrations:manage"), component: MerchantVerificationEditorPage },
    { id: "merchant-verification-history", path: "/merchant-verification/enterprises/:enterpriseId/:recordId/versions/:revision", title: "核验历史", parent: "merchant-verification-home", permissions: permit("payment-integrations:read"), component: MerchantVerificationHistoryPage }
  ];
}
