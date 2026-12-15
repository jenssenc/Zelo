/** Five standard registered UIArc structured artifact views (AGW-06.5 / §12.4).
 * Strictly uses shared platform UI adapters and semantic CSS tokens; never
 * injects raw HTML, never navigates to model-provided URLs, and never renders
 * missing amounts as zero or unknown states as success. */
import { useMemo } from 'react';
import type { CoreAiContribution } from '@rental-os/core-contracts/ai';
import { ActionButton, Alert, ConfirmAction, DataTableStatus, RecordFacts, type DataTableStatusTone } from '../../components/ui';
import { useLocale } from '../../app/locale';
import {
  isRegisteredStructuredArtifactView,
  parseRegisteredStructuredArtifact,
  type AgentApprovalDiffArtifact,
  type AgentDraftFieldSource,
  type AgentExecutionReceiptArtifact,
  type AgentMoneyDisplay,
  type AgentRegisteredRouteLocator,
  type AgentSchemeComparisonArtifact,
  type AgentStructuredDraftArtifact,
  type AgentVerificationSummaryArtifact
} from './artifact-view-schemas';
import styles from './AgentStructuredArtifactViews.module.css';

export interface AgentStructuredArtifactCallbacks {
  onSelectSchemeOption?(optionId: string): Promise<void>;
  onApprovalDecision?(input: { proposalId: string; proposalRevision: number; payloadHash: string; decision: 'approve' | 'reject' }): Promise<void>;
  onReconcileReceipt?(input: { actionId: string; businessIdempotencyKey: string }): Promise<void>;
  onOpenRegisteredRoute?(locator: AgentRegisteredRouteLocator): Promise<void> | void;
}

function formatMoney(money: AgentMoneyDisplay | null, label: (zh: string, en: string) => string): string {
  if (!money) return label('未提供（不等于 0）', 'Unavailable (not zero)');
  return `${money.amountText} ${money.currencyCode}`;
}

function sourceBadge(source: AgentDraftFieldSource, label: (zh: string, en: string) => string): { text: string; tone: DataTableStatusTone } {
  switch (source) {
    case 'fact': return { text: label('权威事实', 'Authoritative fact'), tone: 'success' };
    case 'user_input': return { text: label('人工输入', 'Human input'), tone: 'info' };
    case 'inferred': return { text: label('模型推断', 'Inferred'), tone: 'warning' };
    case 'unverified_candidate': return { text: label('待人工确认跨 Core 关联', 'Unverified cross-Core link'), tone: 'warning' };
  }
}

export function AgentSchemeComparisonArtifactView({ data, callbacks }: {
  data: AgentSchemeComparisonArtifact;
  callbacks?: Pick<AgentStructuredArtifactCallbacks, 'onSelectSchemeOption'>;
}) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  return (
    <section className={styles.card} aria-label={data.title}>
      <div className={styles.header}>
        <h3 className={styles.title}>{data.title}</h3>
        {data.summary && <p className={styles.meta}>{data.summary}</p>}
      </div>
      <div className={styles.optionList}>
        {data.options.map(option => (
          <div key={option.optionId} className={styles.optionCard}>
            <div className={styles.rowBetween}>
              <strong className={styles.itemTitle}>{option.title}</strong>
              <DataTableStatus tone={option.constraintsMet ? 'success' : 'warning'}>
                {option.constraintsMet ? label('满足约束', 'Constraints met') : label('存在约束缺口', 'Constraint gap')}
              </DataTableStatus>
            </div>
            <RecordFacts items={[
              { key: 'totalAmount', label: label('测算金额', 'Estimated amount'), value: formatMoney(option.totalAmount, label) },
              { key: 'etaText', label: label('预计时效', 'Estimated timeline'), value: option.etaText ?? label('未提供', 'Unavailable') },
              ...(option.recommended ? [{ key: 'recommended', label: label('建议标记', 'Recommendation'), value: label('候选优先方案（须人工确认）', 'Suggested candidate (requires human decision)') }] : [])
            ]} />
            {option.constraintNotes.length > 0 && (
              <p className={styles.meta}>{label('约束说明：', 'Constraints: ')}{option.constraintNotes.join('；')}</p>
            )}
            {option.risks.length > 0 && (
              <p className={styles.meta}>{label('风险提示：', 'Risks: ')}{option.risks.join('；')}</p>
            )}
            {option.missingFacts.length > 0 && (
              <p className={styles.meta}>{label('缺失事实：', 'Missing facts: ')}{option.missingFacts.join('；')}</p>
            )}
            {option.selectable && callbacks?.onSelectSchemeOption && (
              <div className={styles.actions}>
                <ActionButton
                  variant="secondary"
                  label={label('采用此方案准备草稿', 'Prepare draft from option')}
                  onAction={() => callbacks.onSelectSchemeOption!(option.optionId)}
                />
              </div>
            )}
          </div>
        ))}
      </div>
      <p className={styles.meta}>{label('方案比选仅用于只读模拟与准备草稿，选择方案不会直接执行正式业务提交。', 'Scheme comparison is read-only simulation; selecting an option prepares a draft without committing business writes.')}</p>
    </section>
  );
}

export function AgentStructuredDraftArtifactView({ data, callbacks }: {
  data: AgentStructuredDraftArtifact;
  callbacks?: Pick<AgentStructuredArtifactCallbacks, 'onOpenRegisteredRoute'>;
}) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const statusMap: Record<AgentStructuredDraftArtifact['status'], { text: string; tone: DataTableStatusTone }> = {
    draft: { text: label('草稿中', 'Draft'), tone: 'neutral' },
    needs_review: { text: label('待人工核对', 'Needs review'), tone: 'warning' },
    superseded: { text: label('已被新版本取代', 'Superseded'), tone: 'error' },
    ready_for_approval: { text: label('可提交审批', 'Ready for approval'), tone: 'info' }
  };
  const status = statusMap[data.status];
  const hasCandidateLink = data.fields.some(f => f.source === 'unverified_candidate') || data.lines.some(l => l.source === 'unverified_candidate');

  return (
    <section className={styles.card} aria-label={data.title}>
      <div className={styles.rowBetween}>
        <h3 className={styles.title}>{data.title}</h3>
        <DataTableStatus tone={status.tone}>{status.text}</DataTableStatus>
      </div>
      <p className={styles.meta}>{label(`草稿编号 ${data.draftId} · 修订 v${data.revision}`, `Draft ${data.draftId} · rev v${data.revision}`)}</p>
      {hasCandidateLink && (
        <Alert
          type="warning"
          title={label('包含待人工确认的跨 Core 候选关联；未转为正式映射前禁止执行跨 Core 写入。', 'Contains unverified cross-Core candidate links; commit actions remain blocked until confirmed as formal mappings.')}
        />
      )}
      {data.fields.length > 0 && (
        <div className={styles.stack}>
          {data.fields.map(field => {
            const badge = sourceBadge(field.source, label);
            return (
              <div key={field.key} className={styles.fieldRow}>
                <div className={styles.fieldMain}>
                  <span className={styles.fieldLabel}>{field.label}</span>
                  <span className={styles.fieldValue}>{field.valueText ?? label('未提供', 'Unavailable')}</span>
                  {field.sourceRef && <span className={styles.meta}>{field.sourceRef}</span>}
                </div>
                <DataTableStatus tone={badge.tone}>{badge.text}</DataTableStatus>
              </div>
            );
          })}
        </div>
      )}
      {data.lines.length > 0 && (
        <div className={styles.stack}>
          {data.lines.map(line => {
            const badge = sourceBadge(line.source, label);
            return (
              <div key={line.lineId} className={styles.lineRow}>
                <div className={styles.rowBetween}>
                  <strong className={styles.itemTitle}>{line.title}</strong>
                  <DataTableStatus tone={badge.tone}>{badge.text}</DataTableStatus>
                </div>
                <p className={styles.meta}>{line.detailText}</p>
                <p className={styles.meta}>{label('明细金额：', 'Line amount: ')}{formatMoney(line.amount, label)}</p>
              </div>
            );
          })}
        </div>
      )}
      {data.editRoute && callbacks?.onOpenRegisteredRoute && (
        <div className={styles.actions}>
          <ActionButton
            variant="secondary"
            label={label('在业务页面打开编辑', 'Open in business GUI')}
            onAction={() => Promise.resolve(callbacks.onOpenRegisteredRoute!(data.editRoute!))}
          />
        </div>
      )}
    </section>
  );
}

export function AgentApprovalDiffArtifactView({ data, callbacks }: {
  data: AgentApprovalDiffArtifact;
  callbacks?: Pick<AgentStructuredArtifactCallbacks, 'onApprovalDecision' | 'onOpenRegisteredRoute'>;
}) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const actionable = data.status === 'pending_confirmation';
  const statusMap: Record<AgentApprovalDiffArtifact['status'], { text: string; tone: DataTableStatusTone }> = {
    pending_confirmation: { text: label('待人工批准', 'Pending approval'), tone: 'warning' },
    confirmed: { text: label('已确认批准', 'Confirmed'), tone: 'success' },
    superseded: { text: label('旧版本已失效', 'Superseded'), tone: 'error' },
    cancelled: { text: label('已取消', 'Cancelled'), tone: 'neutral' },
    expired: { text: label('已过期', 'Expired'), tone: 'error' }
  };
  const status = statusMap[data.status];

  return (
    <section className={styles.card} aria-label={label('审批决定材料', 'Approval decision package')}>
      <div className={styles.rowBetween}>
        <h3 className={styles.title}>{label('正式审批决定材料', 'Original approval package')}</h3>
        <DataTableStatus tone={status.tone}>{status.text}</DataTableStatus>
      </div>
      <RecordFacts items={[
        { key: 'proposal', label: label('提案编号 / 修订', 'Proposal / revision'), value: `${data.proposalId} · v${data.proposalRevision}` },
        { key: 'target', label: label('目标命名空间资源', 'Namespaced target'), value: `${data.targetResourceType} / ${data.targetResourceId} (v${data.targetVersion})` },
        { key: 'scope', label: label('受控范围', 'Scope'), value: data.scopeSummary },
        { key: 'amount', label: label('涉及金额', 'Amount'), value: formatMoney(data.amount, label) },
        { key: 'payloadHash', label: label('载荷绑定摘要 (payloadHash)', 'Payload hash'), value: data.payloadHash, wide: true }
      ]} />
      {!actionable && (
        <Alert
          type="warning"
          title={label('当前审批材料非待确认状态，已禁用批准操作；若业务依据已变请重新核对最新版本。', 'Approval actions are disabled because this package is no longer pending confirmation.')}
        />
      )}
      <div className={styles.stack}>
        {data.diffs.map(diff => (
          <div key={diff.field} className={styles.diffRow}>
            <span className={styles.fieldLabel}>{diff.field}</span>
            <span className={styles.diffBefore}>{diff.beforeText ?? label('无原值', 'None')}</span>
            <span className={styles.meta}>→</span>
            <span className={styles.diffAfter}>{diff.afterText ?? label('清空', 'Cleared')}</span>
          </div>
        ))}
      </div>
      <div className={styles.actions}>
        {callbacks?.onApprovalDecision && (
          <>
            <ConfirmAction
              label={label('批准此版本', 'Approve this revision')}
              confirmLabel={label('确认批准', 'Confirm approval')}
              tone="neutral"
              disabled={!actionable}
              onConfirm={() => callbacks.onApprovalDecision!({
                proposalId: data.proposalId,
                proposalRevision: data.proposalRevision,
                payloadHash: data.payloadHash,
                decision: 'approve'
              })}
            />
            <ActionButton
              variant="secondary"
              danger
              disabled={!actionable}
              label={label('拒绝提案', 'Reject proposal')}
              onAction={() => callbacks.onApprovalDecision!({
                proposalId: data.proposalId,
                proposalRevision: data.proposalRevision,
                payloadHash: data.payloadHash,
                decision: 'reject'
              })}
            />
          </>
        )}
        {data.manualRoute && callbacks?.onOpenRegisteredRoute && (
          <ActionButton
            variant="secondary"
            label={label('去业务页面人工处理', 'Handle in business GUI')}
            onAction={() => Promise.resolve(callbacks.onOpenRegisteredRoute!(data.manualRoute!))}
          />
        )}
      </div>
    </section>
  );
}

export function AgentExecutionReceiptArtifactView({ data, callbacks }: {
  data: AgentExecutionReceiptArtifact;
  callbacks?: Pick<AgentStructuredArtifactCallbacks, 'onReconcileReceipt' | 'onOpenRegisteredRoute'>;
}) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const statusMap: Record<AgentExecutionReceiptArtifact['actions'][number]['status'], { text: string; tone: DataTableStatusTone }> = {
    reserved: { text: label('执行预占中', 'Reserved'), tone: 'active' },
    committed: { text: label('已取得原收据', 'Committed (original receipt)'), tone: 'success' },
    unknown: { text: label('结果未知 · 待按原键核对', 'Unknown · needs original-key reconciliation'), tone: 'warning' },
    failed_no_effect: { text: label('未产生业务副作用', 'Failed with no effect'), tone: 'error' }
  };

  return (
    <section className={styles.card} aria-label={data.title}>
      <div className={styles.header}>
        <h3 className={styles.title}>{data.title}</h3>
        <p className={styles.meta}>{label(`关联任务：${data.taskId}`, `Task: ${data.taskId}`)}</p>
      </div>
      <div className={styles.stack}>
        {data.actions.map(action => {
          const status = statusMap[action.status];
          return (
            <div key={action.actionId} className={styles.optionCard}>
              <div className={styles.rowBetween}>
                <strong className={styles.itemTitle}>{action.label}</strong>
                <DataTableStatus tone={status.tone}>{status.text}</DataTableStatus>
              </div>
              <RecordFacts items={[
                { key: 'idempotencyKey', label: label('业务幂等原键', 'Business idempotency key'), value: action.businessIdempotencyKey },
                { key: 'receiptId', label: label('Core 原收据编号', 'Core receipt ID'), value: action.receiptId ?? label('尚未取得原收据', 'Not yet observed') }
              ]} />
              {action.detailText && <p className={styles.meta}>{action.detailText}</p>}
              {action.status === 'unknown' && (
                <Alert
                  type="warning"
                  title={label('禁止换键重发：请沿原业务幂等键向 Core 核对真实执行结果。', 'Do not retry with a new key: reconcile against the Core using the original idempotency key.')}
                />
              )}
              <div className={styles.actions}>
                {action.status === 'unknown' && callbacks?.onReconcileReceipt && (
                  <ActionButton
                    variant="secondary"
                    label={label('按原键核对结果', 'Reconcile by original key')}
                    onAction={() => callbacks.onReconcileReceipt!({
                      actionId: action.actionId,
                      businessIdempotencyKey: action.businessIdempotencyKey
                    })}
                  />
                )}
                {action.detailRoute && callbacks?.onOpenRegisteredRoute && (
                  <ActionButton
                    variant="secondary"
                    label={label('查看业务详情', 'Open business record')}
                    onAction={() => Promise.resolve(callbacks.onOpenRegisteredRoute!(action.detailRoute!))}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function AgentVerificationSummaryArtifactView({ data }: { data: AgentVerificationSummaryArtifact }) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const taskMap: Record<AgentVerificationSummaryArtifact['taskExecutionStatus'], { text: string; tone: DataTableStatusTone }> = {
    running: { text: label('执行中', 'Running'), tone: 'active' },
    waiting: { text: label('等待介入/回执', 'Waiting'), tone: 'warning' },
    succeeded: { text: label('任务运行结束', 'Run finished'), tone: 'success' },
    failed: { text: label('执行失败', 'Failed'), tone: 'error' },
    cancelled: { text: label('已取消', 'Cancelled'), tone: 'neutral' },
    unknown: { text: label('状态未知待核', 'Unknown'), tone: 'warning' }
  };
  const bizMap: Record<AgentVerificationSummaryArtifact['businessVerificationStatus'], { text: string; tone: DataTableStatusTone }> = {
    verified: { text: label('交付条件已核实', 'Verified'), tone: 'success' },
    partial: { text: label('部分已核实', 'Partially verified'), tone: 'warning' },
    unverified: { text: label('尚未核实', 'Unverified'), tone: 'warning' },
    failed: { text: label('业务核验未通过', 'Verification failed'), tone: 'error' }
  };
  const ledgerMap: Record<AgentVerificationSummaryArtifact['ledgerSettlementStatus'], { text: string; tone: DataTableStatusTone }> = {
    settled: { text: label('原账已结清', 'Settled'), tone: 'success' },
    pending_settlement: { text: label('存在未结清占用', 'Pending settlement'), tone: 'warning' },
    unknown: { text: label('账务未知待核对', 'Unknown'), tone: 'warning' },
    unavailable: { text: label('账务源暂不可读（不等于 0）', 'Unavailable (not zero)'), tone: 'neutral' }
  };
  const critMap: Record<AgentVerificationSummaryArtifact['criteria'][number]['status'], { text: string; tone: DataTableStatusTone }> = {
    satisfied: { text: label('已核实', 'Satisfied'), tone: 'success' },
    pending: { text: label('等待结果', 'Pending'), tone: 'info' },
    unverified: { text: label('未核实', 'Unverified'), tone: 'warning' },
    degraded: { text: label('来源降级', 'Degraded'), tone: 'error' }
  };

  const fullyComplete = data.taskExecutionStatus === 'succeeded'
    && data.businessVerificationStatus === 'verified'
    && data.ledgerSettlementStatus === 'settled'
    && data.criteria.every(c => c.status === 'satisfied');

  return (
    <section className={styles.card} aria-label={data.title}>
      <h3 className={styles.title}>{data.title}</h3>
      <div className={styles.axisGrid}>
        <div className={styles.axisBox}>
          <span className={styles.meta}>{label('1. 任务执行轴', '1. Task execution')}</span>
          <DataTableStatus tone={taskMap[data.taskExecutionStatus].tone}>{taskMap[data.taskExecutionStatus].text}</DataTableStatus>
        </div>
        <div className={styles.axisBox}>
          <span className={styles.meta}>{label('2. 业务核验轴', '2. Business verification')}</span>
          <DataTableStatus tone={bizMap[data.businessVerificationStatus].tone}>{bizMap[data.businessVerificationStatus].text}</DataTableStatus>
        </div>
        <div className={styles.axisBox}>
          <span className={styles.meta}>{label('3. 模型与资源原账轴', '3. Ledger settlement')}</span>
          <DataTableStatus tone={ledgerMap[data.ledgerSettlementStatus].tone}>{ledgerMap[data.ledgerSettlementStatus].text}</DataTableStatus>
        </div>
      </div>
      {!fullyComplete && (
        <Alert
          type="warning"
          title={label('三轴中仍有未核实或未结清项，当前不可认定为全部完成。', 'Not all three axes are verified and settled; this goal cannot be marked fully complete.')}
        />
      )}
      {data.criteria.length > 0 && (
        <div className={styles.stack}>
          {data.criteria.map(criterion => {
            const c = critMap[criterion.status];
            return (
              <div key={criterion.criterionId} className={styles.fieldRow}>
                <div className={styles.fieldMain}>
                  <span className={styles.fieldValue}>{criterion.title}</span>
                  {criterion.sourceText && <span className={styles.meta}>{criterion.sourceText}</span>}
                </div>
                <DataTableStatus tone={c.tone}>{c.text}</DataTableStatus>
              </div>
            );
          })}
        </div>
      )}
      {data.nextStepAdvice && <p className={styles.meta}>{label('后续建议：', 'Next step: ')}{data.nextStepAdvice}</p>}
    </section>
  );
}

/** Dispatches one of the five registered structured artifact views after verifying
 * BOTH the Core's registered schema and the platform's closed view schema. */
export function AgentRegisteredStructuredArtifactView({
  artifact,
  registration,
  callbacks
}: {
  artifact: { kind: string; payload: unknown };
  registration?: CoreAiContribution['artifactRenderers'][number];
  callbacks?: AgentStructuredArtifactCallbacks;
}) {
  const { locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : zh;

  const parsed = useMemo(() => {
    if (!registration || registration.kind !== artifact.kind || !isRegisteredStructuredArtifactView(registration.view)) {
      return { state: 'unsupported' as const };
    }
    let validated: unknown;
    try {
      validated = registration.schema.parse(artifact.payload);
    } catch {
      return { state: 'invalid' as const };
    }
    const structured = parseRegisteredStructuredArtifact(registration.view, validated);
    if (!structured) return { state: 'invalid' as const };
    return { state: 'ready' as const, structured };
  }, [artifact.kind, artifact.payload, registration]);

  if (parsed.state !== 'ready') {
    return (
      <div className={styles.notice}>
        <Alert
          type="warning"
          title={parsed.state === 'unsupported'
            ? label('此成果视图类型未在平台安全清单登记，未渲染内容。', 'This artifact view role is not registered in the platform allowlist; content was not rendered.')
            : label('成果数据未通过登记 Schema 与安全校验，未渲染内容。', 'Artifact payload failed registered schema and safety validation; content was not rendered.')}
        />
      </div>
    );
  }

  switch (parsed.structured.view) {
    case 'scheme_comparison':
      return <AgentSchemeComparisonArtifactView data={parsed.structured.data} callbacks={callbacks} />;
    case 'structured_draft':
      return <AgentStructuredDraftArtifactView data={parsed.structured.data} callbacks={callbacks} />;
    case 'approval_diff':
      return <AgentApprovalDiffArtifactView data={parsed.structured.data} callbacks={callbacks} />;
    case 'execution_receipt':
      return <AgentExecutionReceiptArtifactView data={parsed.structured.data} callbacks={callbacks} />;
    case 'verification_summary':
      return <AgentVerificationSummaryArtifactView data={parsed.structured.data} />;
  }
}
