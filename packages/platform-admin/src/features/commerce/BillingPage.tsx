/** 本租户及经营者目标租户共用原账页面；身份/目标变化重建页面状态，读取不发起支付。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { Info, KeyRound, Layers, Users } from "lucide-react";
import type { CommerceChangePreview } from "@rental-os/platform-contracts/commerce";
import { PageHeading, QueryState, resolveAdminBrandName } from "../../shell";
import { ActionButton, Alert, Button, ConfirmAction, EmptyScene, Input, ListSection, RecordDetailLayout, RecordFacts, Result, Table } from "../../components/ui";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { canReadCommerce, canWriteCommerce, COMMERCE_TENANT_PATH, COMMERCE_OPERATOR_PATH, useCommerceClient, type CommerceInvoiceRow } from "./client";
import { CommerceChangeForm } from "./ChangeForm";
import { CommerceInvoicePayment, CommerceInvoiceRefunds, CommerceInvoiceResolution } from "./InvoiceActions";
import { CommercePreview, CommerceStatus, commerceAmount, commerceDate } from "./presentation";
import { useCommerceCommand, useCommerceOriginalKey, useCommerceText } from "./state";
import styles from "./Commerce.module.css";

export function CommerceBillingWorkspace({ tenantId, operator = false, invoiceId }: { tenantId: string; operator?: boolean; invoiceId?: string }) {
  const text = useCommerceText(), runtime = useAdminRuntime(), session = useAdminSession(), api = useCommerceClient(operator ? tenantId : undefined);
  const epoch = runtime.currentSessionEpoch(), command = useCommerceCommand(operator), navigate = useNavigate();
  const originalVoid = useCommerceOriginalKey(tenantId, `void-invoice:${invoiceId ?? "none"}`);
  const path = operator ? COMMERCE_OPERATOR_PATH : COMMERCE_TENANT_PATH, suffix = operator ? `?tenant=${encodeURIComponent(tenantId)}` : "";
  const canWrite = session.sessionVerified && canWriteCommerce(session.user, operator);
  const active = session.sessionVerified && canReadCommerce(session.user, operator);
  const prefix = ["commerce", epoch, operator ? "operator" : "tenant", tenantId];
  const tenant = useQuery({ queryKey: [...prefix, "subscription"], queryFn: ({ signal }) => api.tenant(signal), enabled: active,
    refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const plans = useQuery({ queryKey: [...prefix, "plans"], queryFn: ({ signal }) => api.plans(signal), enabled: active,
    refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const invoices = useQuery({ queryKey: [...prefix, "invoices"], queryFn: ({ signal }) => api.invoices(signal), enabled: active && !invoiceId,
    refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const invoice = useQuery({ queryKey: [...prefix, "invoice", invoiceId], queryFn: ({ signal }) => api.invoice(invoiceId!, signal), enabled: active && !!invoiceId,
    refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const [preview, setPreview] = useState<CommerceChangePreview>(), [voidReason, setVoidReason] = useState("");
  const openInvoice = (id: string) => navigate(`${path}/invoices/${encodeURIComponent(id)}${suffix}`);
  const refresh = async () => { await Promise.all([tenant.refetch({ throwOnError: true }), plans.refetch({ throwOnError: true }),
    invoiceId ? invoice.refetch({ throwOnError: true }) : invoices.refetch({ throwOnError: true })]); setPreview(undefined); };
  if (!active) return <Result status="403" title="403" />;
  if (invoiceId) {
    const row = invoice.data;
    return <RecordDetailLayout title={text("商业账单", "Commercial statement")} onBack={() => navigate(path + suffix)}
      secondaryActions={<ActionButton variant="secondary" label={text("刷新原账单", "Refresh original invoice")} onAction={refresh} />}>
      <QueryState loading={invoice.isPending} error={invoice.error} onRetry={refresh}>{row && <div className={styles.stack}>
        <CommerceStatus value={row.status} />
        <RecordFacts items={[
          { key: "id", label: text("账单编号", "Invoice ID"), value: row.id, wide: true },
          { key: "plan", label: text("原套餐版本", "Original plan version"), value: row.plan ? `${row.plan.name} · v${row.plan.version}` : text("期末取消", "Period-end cancellation") },
          { key: "created", label: text("建立时间", "Created"), value: commerceDate(row.createdAt) },
          { key: "paid", label: text("到账时间", "Payment confirmed"), value: commerceDate(row.paidAt) },
          { key: "applied", label: text("办理时间", "Applied"), value: commerceDate(row.appliedAt) },
          ...(row.appliedPeriod ? [{ key: "period", label: text("已确认的服务期间", "Confirmed service period"),
            value: `${commerceDate(row.appliedPeriod.startAt)} → ${commerceDate(row.appliedPeriod.endAt)}` }] : []),
          { key: "refunded", label: text("已确认退款", "Confirmed refunds"), value: commerceAmount(row.refunded) }
        ]} />
        <ListSection title={text("原报价", "Original quote")}><CommercePreview value={row.quote} /></ListSection>
        {canWrite ? <CommerceInvoicePayment invoice={row} api={api} operator={operator} refresh={refresh} />
          : <ListSection title={text("付款原结果", "Original payments")}><Table rowKey="id" dataSource={[...row.payments]} pagination={false} columns={[
            { title: text("付款编号", "Payment"), dataIndex: "id" }, { title: text("金额", "Amount"), render: (_: unknown, payment: typeof row.payments[number]) => commerceAmount(payment.amount) },
            { title: text("状态", "Status"), render: (_: unknown, payment: typeof row.payments[number]) => <CommerceStatus value={payment.status} /> }
          ]} /></ListSection>}
        <CommerceInvoiceRefunds invoice={row} api={api} operator={operator} refresh={refresh} />
        {operator && row.status === "paid_pending_review" && <>
          <QueryState loading={tenant.isPending || plans.isPending} error={tenant.error ?? plans.error} onRetry={refresh}>
            {tenant.data && plans.data && <ListSection title={text("新的明确办理预览", "New explicit preview")}>
              <CommerceChangeForm key={tenant.data.revision} tenant={tenant.data} plans={plans.data} api={api} operator
                onInvoice={openInvoice} onPreview={setPreview} previewOnly />
            </ListSection>}
          </QueryState>
          <CommerceInvoiceResolution invoice={row} preview={preview} api={api} refresh={refresh} />
        </>}
        {row.resolution && <ListSection title={text("原处理决定", "Original resolution")}>
          <RecordFacts items={[{ key: "reason", label: text("依据", "Evidence"), value: row.resolution.reason, wide: true },
            { key: "at", label: text("处理时间", "Resolved"), value: commerceDate(row.resolution.resolvedAt) }]} />
          {row.resolution.quote && <CommercePreview value={row.resolution.quote} />}
        </ListSection>}
        {canWrite && row.status === "open" && !row.payments.some(payment => payment.status !== "failed") && <ListSection title={text("作废未付款账单", "Void unpaid invoice")}>
          <div className={styles.stack}>
            {command.error && <Alert type="warning" title={command.error} />}
            {originalVoid.saved && <Alert type="warning" title={text("作废结果待核，请刷新原账单；未确认前不能重发。", "Voiding is unconfirmed. Refresh the original invoice; do not submit again while unconfirmed.")} />}
            <label>{text("作废原因", "Reason")}<Input.TextArea value={voidReason} onChange={e => setVoidReason(e.target.value)} maxLength={512} /></label>
            <ConfirmAction label={text("确认作废", "Confirm void")} disabled={command.busy || !!originalVoid.saved || originalVoid.storageUnavailable || !voidReason.trim()}
              onConfirm={() => command.run(() => originalVoid.submit(id => api.void(id, voidReason), row.id), async result => {
                await refresh(); originalVoid.observed(result.operationKey); setVoidReason("");
              }, true)} />
          </div>
        </ListSection>}
        <p className={styles.note}>{text("商业账单不代替法定税务发票。历史价格、付款及退款均保留原依据。", "This statement is not a statutory tax invoice. Original price, payment and refund evidence is retained.")}</p>
      </div>}</QueryState>
    </RecordDetailLayout>;
  }
  const row = tenant.data;
  const activeSeatsPct = row?.occupancy && row.occupancy.humanLimit > 0
    ? Math.min(100, (row.occupancy.activeMembers / row.occupancy.humanLimit) * 100) : 0;
  const reservedSeatsPct = row?.occupancy && row.occupancy.humanLimit > 0
    ? Math.min(Math.max(0, 100 - activeSeatsPct), (row.occupancy.reservedInvitations / row.occupancy.humanLimit) * 100) : 0;
  const servicePct = row?.occupancy && row.occupancy.serviceLimit > 0
    ? Math.min(100, (row.occupancy.serviceIdentities / row.occupancy.serviceLimit) * 100) : 0;
  const nextPeriodText = row?.scheduledTerm
    ? row.scheduledTerm.status === "unavailable"
      ? text("原账待核", "Pending verification")
      : `${row.scheduledTerm.plan.name} · v${row.scheduledTerm.plan.version}`
    : text("尚未办理", "Not scheduled");

  return <div className={styles.stack}>
    {!operator && <PageHeading title={text("套餐与账单", "Plan and billing")} brandName={resolveAdminBrandName()}
      summary={<span className={styles.summaryRow}>
        <span>{text("月度合同 · UTC", "Monthly contract · UTC")}</span>
        {row?.plan?.policy.mode === "sandbox" && <span className={styles.sandboxPill}>{text("沙箱 · 测试", "Sandbox")}</span>}
      </span>}
      tools={<ActionButton variant="secondary" label={text("刷新原记录", "Refresh original records")} onAction={refresh} />} />}
    <QueryState loading={tenant.isPending} error={tenant.error} onRetry={refresh}>{row && <>
      <section className={styles.heroCard} aria-label={text("当前服务与占用", "Current service and occupancy")}>
        <div className={styles.heroTop}>
          <div className={styles.heroLead}>
            <span className="uxd-symbol" aria-hidden="true"><Layers size={20} strokeWidth={1.75} /></span>
            <div className={styles.heroTitleGroup}>
              <div className={styles.heroTitleRow}>
                <h2>{row.plan?.name ?? text("尚无通用套餐", "No commerce plan")}</h2>
                <CommerceStatus value={row.status} />
              </div>
              <span className={styles.heroSub}>
                {row.plan ? `${row.plan.planCode.toUpperCase()} / v${row.plan.version}` : text("当前未绑定月度沙箱套餐", "No monthly sandbox plan bound")}
              </span>
            </div>
          </div>
          {row.plan && <div className={styles.heroPrice}>
            <strong>{commerceAmount(row.plan.policy.price)}</strong>
            <span>/{text("月", "mo")}</span>
          </div>}
        </div>
        <div className={styles.periodGrid}>
          <div className={styles.periodCell}>
            <span>{text("本期开始", "Period starts")}</span>
            <strong>{commerceDate(row.startAt)}</strong>
          </div>
          <div className={styles.periodCell}>
            <span>{text("本期截止", "Period ends")}</span>
            <strong>{commerceDate(row.endAt)}</strong>
          </div>
          <div className={styles.periodCell}>
            <span>{text("下期服务", "Next service period")}</span>
            <strong>{nextPeriodText}</strong>
          </div>
        </div>
      </section>

      {row.occupancy && <div className={styles.occupancyGrid}>
        <section className={styles.occupancyCard} aria-label={text("员工席位", "Human seats")}>
          <div className={styles.occupancyHead}>
            <span className={styles.occupancyTitle}><Users size={16} aria-hidden="true" />{text("员工席位", "Human seats")}</span>
            <span className={styles.occupancyFigure}>
              {row.occupancy.activeMembers} + {row.occupancy.reservedInvitations} <small>/ {row.occupancy.humanLimit}</small>
            </span>
          </div>
          <div className={styles.meterTrack} role="progressbar" aria-valuenow={row.occupancy.activeMembers + row.occupancy.reservedInvitations} aria-valuemax={row.occupancy.humanLimit}>
            <span className={styles.meterPrimary} style={{ width: `${activeSeatsPct}%` }} />
            <span className={styles.meterReserved} style={{ width: `${reservedSeatsPct}%` }} />
          </div>
          <p className={styles.occupancyHint}>
            {text(`${row.occupancy.activeMembers} 位在用（含管理员）· ${row.occupancy.reservedInvitations} 个邀请预留`,
              `${row.occupancy.activeMembers} active (including admins) · ${row.occupancy.reservedInvitations} reserved invitations`)}
          </p>
        </section>

        <section className={styles.occupancyCard} aria-label={text("服务身份", "Service identities")}>
          <div className={styles.occupancyHead}>
            <span className={styles.occupancyTitle}><KeyRound size={16} aria-hidden="true" />{text("服务身份", "Service identities")}</span>
            <span className={styles.occupancyFigure}>
              {row.occupancy.serviceIdentities} <small>/ {row.occupancy.serviceLimit}</small>
            </span>
          </div>
          <div className={styles.meterTrack} role="progressbar" aria-valuenow={row.occupancy.serviceIdentities} aria-valuemax={row.occupancy.serviceLimit}>
            <span className={styles.meterViolet} style={{ width: `${servicePct}%` }} />
          </div>
          <p className={styles.occupancyHint}>{text("当前企业已登记的服务身份", "Registered service identities in this tenant")}</p>
        </section>
      </div>}

      {row.cancelAtPeriodEnd && <Alert type="info" title={text("已登记期末取消，当前期间保留。", "Period-end cancellation is recorded; the current period is retained.")} />}
      {row.occupancy?.overLimit && <Alert type="warning" title={text("已有占用超过当前限额", "Current occupancy exceeds the limit")}
        description={text("历史成员和原数据保留；新增或恢复将重新核额。", "Existing members and data are retained. New or restored occupancy is checked again.")} />}
      {row.scheduledTerm && <ListSection title={text("下期服务", "Next service period")}>
        {row.scheduledTerm.status === "unavailable" ? <Alert type="warning" title={text("下期原账待核，暂不能调整。", "The next period cannot be changed until its original invoice is verified.")} />
          : <div className={styles.stack}>
            <RecordFacts items={[
              { key: "plan", label: text("下期套餐", "Next plan"), value: `${row.scheduledTerm.plan.name} · v${row.scheduledTerm.plan.version}` },
              { key: "start", label: text("生效时间", "Starts"), value: commerceDate(row.scheduledTerm.startAt) },
              { key: "end", label: text("截止时间", "Ends"), value: commerceDate(row.scheduledTerm.endAt) }
            ]} />
            {row.scheduledTerm.cancelAtPeriodEnd && <Alert type="info" title={text("已登记下期结束后取消，已付款期间仍保留。", "Cancellation is scheduled for the end of the paid period.")} />}
            <div className={styles.actions}><Button onClick={() => {
              if (row.scheduledTerm?.status === "confirmed") openInvoice(row.scheduledTerm.invoiceId);
            }}>{text("核对下期原账单", "View original invoice")}</Button></div>
          </div>}
      </ListSection>}
      {row.usage.length > 0 && <ListSection title={text("版本化周期用量", "Versioned period usage")}><Table rowKey="code" dataSource={[...row.usage]} pagination={false} columns={[
        { title: text("计量项目", "Meter"), dataIndex: "code" },
        { title: text("已用 / 限额", "Used / limit"), render: (_: unknown, usage: typeof row.usage[number]) => `${usage.used ?? text("待核", "Unavailable")} / ${usage.limit} ${usage.unit}` },
        { title: text("UTC期间", "UTC period"), render: (_: unknown, usage: typeof row.usage[number]) => usage.periodStart ? `${commerceDate(usage.periodStart)} → ${commerceDate(usage.periodEnd)}` : text("即时占用", "Current occupancy") }
      ]} /></ListSection>}
      {canWrite && <ListSection title={text("办理套餐变化", "Change plan")}><QueryState loading={plans.isPending} error={plans.error} onRetry={refresh}>
        {plans.data && <CommerceChangeForm key={row.revision} tenant={row} plans={plans.data} api={api} operator={operator} onInvoice={openInvoice} />}
      </QueryState></ListSection>}
    </>}</QueryState>
    <section aria-label={text("原账单", "Invoices")}>
      <div className={styles.tableHeaderRow}>
        <h3>{text("原账单", "Invoices")}</h3>
        <span>{text("金额单位 USD", "Currency USD")}</span>
      </div>
      <QueryState loading={invoices.isPending} error={invoices.error} onRetry={refresh}>
        <Table<CommerceInvoiceRow> rowKey="id" dataSource={invoices.data ?? []} pagination={{ pageSize: 20 }}
          locale={{ emptyText: <EmptyScene compact scene="empty" title={text("暂无商业账单记录", "No commercial invoices")} /> }}
          columns={[
            { title: text("账单编号", "Invoice"), dataIndex: "id", render: (id: string) => <Button type="link" style={{ paddingInline: 0 }} onClick={() => openInvoice(id)}>{id}</Button> },
            { title: text("建立时间 · UTC", "Created · UTC"), render: (_: unknown, invoice) => commerceDate(invoice.createdAt) },
            { title: text("金额", "Amount"), render: (_: unknown, invoice) => <span className={styles.price}>{commerceAmount(invoice.quote.price)}</span> },
            { title: text("状态", "Status"), render: (_: unknown, invoice) => <CommerceStatus value={invoice.status} /> },
            { title: text("操作", "Action"), render: (_: unknown, invoice) => <Button type="link" style={{ paddingInline: 0 }} onClick={() => openInvoice(invoice.id)}>{text("查看账单", "View invoice")}</Button> }
          ]} />
      </QueryState>
    </section>
    <p className={styles.footerHint}><Info size={14} aria-hidden="true" /><span>{text("商业账单用于核对套餐办理记录，不代替法定税务发票。", "Commercial statements track plan transactions and do not replace statutory tax invoices.")}</span></p>
  </div>;
}

export function CommerceTenantPage() {
  const runtime = useAdminRuntime(), session = useAdminSession(), { invoiceId } = useParams();
  if (!session.sessionVerified || !session.user || !canReadCommerce(session.user)) return <Result status="403" title="403" />;
  return <CommerceBillingWorkspace key={`${runtime.currentSessionEpoch()}:${session.user.tenantId}:${invoiceId ?? ""}`}
    tenantId={session.user.tenantId} invoiceId={invoiceId} />;
}
