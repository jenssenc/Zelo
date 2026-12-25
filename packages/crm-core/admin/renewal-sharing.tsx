/** 仅共享当前续租任务的摘要。切换成员后重新读取关系，提交失联只核对原操作。 */
import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import { AI_TASK_PARTICIPANT_MANAGE_PERMISSION, isAiTaskParticipantValue, type AiTaskParticipantCommand,
  type AiTaskParticipantOperation } from "@rental-os/platform-contracts";
import { CRM_CORE_ID, CrmCustomerAccessCandidatesSchema } from "@rental-os/crm-core/contracts";
import { useCoreRequest, useLocale, useOriginalTaskReadExpiry, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS } from "@rental-os/platform-admin/core";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { ActionButton, Alert, Button, ConfirmAction, DatePicker, Input, Modal, QueryState, RecordFacts, Select } from "@rental-os/platform-admin/ui";

const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const path = "/agent/renewals/sharing/";
type Member = ReturnType<typeof CrmCustomerAccessCandidatesSchema.parse>["rows"][number];
type Props = { taskId: string; shareUntil: string; readOnly: boolean; current(): boolean; close(): void };

function matches(command: AiTaskParticipantCommand, receipt: AiTaskParticipantOperation) {
  if (receipt.state !== "committed" || receipt.operationId !== command.operationId) return false;
  const row = receipt.participant;
  return row.taskId === command.taskId && row.subjectId === command.subjectId && row.state === command.state
    && row.revision === (command.expectedRevision ?? 0) + 1 && (command.state !== "active" || row.expiresAt === command.expiresAt);
}

export function RenewalSharing({ taskId, shareUntil, readOnly, current, close }: Props) {
  const { request, queryKey } = useCoreRequest(), { locale } = useLocale(), session = useAdminSession();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const time = (date: string) => new Date(date).toLocaleString(locale);
  const key = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "task-sharing", taskId]);
  const read = () => readSettingsReference(storage(), key, value =>
    isAiTaskParticipantValue("AiTaskParticipantCommand", value) && value.taskId === taskId ? value : null);
  const [journal, setJournal] = useState(read), [busy, setBusy] = useState(false);
  const [sharedOnly, setSharedOnly] = useState(readOnly), [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<string[]>([]), after = cursors.at(-1);
  const [selection, setSelection] = useState<string>(), [notice, setNotice] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [expiry, setExpiry] = useState<ComponentProps<typeof DatePicker>["value"]>(null);
  const [generation, refresh] = useState(0);
  const mounted = useRef(false);
  const allowed = () => mounted.current && current() && session.user?.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION);
  const clear = () => { setSelection(undefined); setExpiry(null); setNotice(undefined); setConflict(false); };
  useLayoutEffect(() => {
    mounted.current = true;
    const changed = (event: StorageEvent) => {
      if (!event.key || event.key === key) { clear(); setJournal(read()); refresh(value => value + 1); }
    };
    window.addEventListener("storage", changed);
    return () => { mounted.current = false; window.removeEventListener("storage", changed); };
  }, [key]);
  const pending = journal.pending;
  const candidates = useQuery({ queryKey: [...queryKey, "sharing-members", taskId, sharedOnly, search, after, generation],
    enabled: !pending, retry: false, gcTime: 0, meta: { liveRefresh: false }, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const started = performance.now();
      const page = CrmCustomerAccessCandidatesSchema.parse(await request("/agent/renewals/" + encodeURIComponent(taskId) + "/sharing/candidates",
        { method: "post", data: { search, after, sharedOnly, limit: 12 }, signal }));
      if (!allowed() || signal.aborted || page.next && cursors.includes(page.next)) throw Error("AI_SCOPE_CHANGED");
      return { ...page, until: started + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS };
    } });
  const page = !candidates.error && !candidates.isFetching && candidates.data && performance.now() < candidates.data.until ? candidates.data : undefined;
  const member = page?.rows.find(item => item.memberId === selection);
  const observation = useQuery({ queryKey: [...queryKey, "sharing", taskId, selection, generation],
    enabled: !!member && !pending, retry: false, gcTime: 0, meta: { liveRefresh: false }, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const started = performance.now(), query = { taskId, subjectId: selection };
      const value = await request(path + "read", { method: "post", data: { query }, signal });
      if (!allowed() || signal.aborted || !isAiTaskParticipantValue("AiTaskParticipantObservation", value)
        || value.state === "observed" && (value.participant.subjectId !== selection || value.participant.taskId !== taskId))
        throw Error("AI_SCOPE_CHANGED");
      const record = value.state === "observed" ? value.participant : null;
      return { record, until: Math.min(started + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS,
        record?.state === "active" ? started + Math.max(0, Date.parse(record.expiresAt) - Date.now()) : Infinity) };
    } });
  const observed = !observation.error && !observation.isFetching && observation.data && performance.now() < observation.data.until
    ? observation.data : undefined;
  const until = Math.min(candidates.data?.until ?? Infinity, member ? observation.data?.until ?? Infinity : Infinity);
  useOriginalTaskReadExpiry(until, () => { if (allowed() && !pending && !busy) refresh(value => value + 1); });
  const record = observed?.record;
  const disabled = busy || journal.blocked || !navigator.locks;
  const share = async (target: Member, state: "active" | "revoked") => {
    if (!allowed() || !observed || disabled || performance.now() >= until || !navigator.locks) throw Error("AI_SCOPE_CHANGED");
    const locator = { taskId, subjectId: target.memberId, operationId: crypto.randomUUID() };
    const command = state === "active" && !readOnly && expiry?.isValid()
      ? { ...locator, state, expectedRevision: record?.revision ?? null, expiresAt: expiry.toISOString() }
      : state === "revoked" && record?.state === "active" ? { ...locator, state, expectedRevision: record.revision } : null;
    if (!isAiTaskParticipantValue("AiTaskParticipantCommand", command)) throw Error("AI_INVALID_INPUT");
    setBusy(true); setNotice(undefined); setConflict(false);
    try {
      await navigator.locks.request(key, { ifAvailable: true }, async lock => {
        const saved = read();
        if (!lock || saved.blocked || saved.pending || !allowed() || performance.now() >= until) throw Error("AI_SCOPE_CHANGED");
        retainSettingsReference(storage(), key, command);
        const receipt = await request(path + "replace", { method: "post", data: { command }, retryAuthentication: false }).catch(error => {
          if (error?.response?.status === 409 && error.response.data?.code === "sharing_not_submitted") {
            clearSettingsReference(storage(), key, command);
            setConflict(true);
          }
          throw error;
        });
        if (!allowed() || !isAiTaskParticipantValue("AiTaskParticipantOperation", receipt) || !matches(command, receipt))
          throw Error("AI_RESULT_UNKNOWN");
        clearSettingsReference(storage(), key, command);
        setNotice(state === "active" ? text("已登记共享", "Sharing recorded") : text("已收回共享", "Sharing revoked"));
      });
    } finally {
      setExpiry(null); setBusy(false); setJournal(read()); refresh(value => value + 1);
    }
  };
  async function reconcile() {
    if (!pending || !navigator.locks || !allowed()) throw Error("AI_SCOPE_CHANGED");
    setBusy(true);
    try {
      await navigator.locks.request(key, { ifAvailable: true }, async lock => {
        if (!lock || !allowed() || JSON.stringify(read().pending) !== JSON.stringify(pending)) throw Error("AI_SCOPE_CHANGED");
        const { taskId, subjectId, operationId } = pending;
        const receipt = await request(path + "operation", { method: "post", data: { query: { taskId, subjectId, operationId } } });
        if (!allowed() || !isAiTaskParticipantValue("AiTaskParticipantOperation", receipt) || !matches(pending, receipt)) throw Error("AI_RESULT_UNKNOWN");
        clearSettingsReference(storage(), key, pending);
        clear(); setCursors([]); setSharedOnly(true); setSearch("");
        setNotice(pending.state === "active" ? text("已核实原共享操作", "Original grant verified") : text("已核实原撤回操作", "Original revocation verified"));
      });
    } finally { setBusy(false); setJournal(read()); refresh(value => value + 1); }
  }
  const validExpiry = expiry?.isValid() && expiry.valueOf() > Date.now() && expiry.valueOf() <= Date.parse(shareUntil);
  const next = page?.next;
  return <Modal open title={text("管理任务共享", "Manage task sharing")} onCancel={close} footer={null}>
    <p>{text("客户续租跟进", "Renewal follow-up")} · {taskId}</p>
    <p>{text("成员只能查看本项任务的编号、进度、版本和时间。客户资料、对话、草稿和审批均保密。",
      "Members can see this task’s ID, status, revision and dates. Customer details, conversations, drafts and approvals stay private.")}</p>
    {notice && <Alert type="success" title={notice} />}
    {conflict && <Alert type="warning" title={text("共享条件已变，本次未提交。请核对成员、期限和最新记录。",
      "Sharing changed before submission. Check the member, expiry and latest record.")} />}
    {(journal.blocked || !navigator.locks) && <Alert type="warning" title={text("当前无法保留原操作号，暂时只能查看。", "Operation storage is unavailable. View only.")} />}
    {pending ? <Alert type="warning" title={text("共享结果待核对", "Check the sharing result")} description={pending.operationId}
      action={<ActionButton label={text("核对原操作", "Check receipt")} disabled={disabled} onAction={reconcile} />} /> : <>
      {!readOnly && <Button disabled={busy} onClick={() => { clear(); setSearch(""); setCursors([]); setSharedOnly(!sharedOnly); }}>
        {sharedOnly ? text("添加成员", "Add member") : text("查看已共享成员", "View shared members")}</Button>}
      {!sharedOnly && <Input aria-label={text("搜索企业成员", "Search members")} placeholder={text("搜索企业成员", "Search members")}
        maxLength={80} disabled={busy} value={search} onChange={event => { clear(); setCursors([]); setSearch(event.target.value); }} />}
      <QueryState loading={candidates.isFetching} error={candidates.error} onRetry={() => candidates.refetch()}>
        <Select<string> aria-label={text("选择成员", "Select member")} placeholder={text("选择成员", "Select member")}
          options={page?.rows.map(item => ({ value: item.memberId, label: item.displayName })) ?? []} value={member?.memberId}
          disabled={busy || !page} onChange={value => { clear(); setSelection(value); }} />
        {page && !page.rows.length && <p>{sharedOnly ? text("本页暂无共享成员", "No shared members on this page") : text("本页暂无可选成员", "No eligible members on this page")}</p>}
        {after && <Button disabled={busy} onClick={() => { clear(); setCursors(cursors.slice(0, -1)); }}>{text("上一页", "Previous")}</Button>}
        {next && <Button disabled={busy} onClick={() => { clear(); setCursors([...cursors, next]); }}>{text("下一页", "Next")}</Button>}
      </QueryState>
      {member && <QueryState loading={observation.isFetching} error={observation.error} onRetry={() => observation.refetch()}>
        {observed && <>
          <RecordFacts items={[
            { key: "member", label: text("成员", "Member"), value: member.displayName + " · " + member.memberId },
            { key: "state", label: text("共享记录", "Access record"), value: !record ? text("尚未共享", "Not shared")
              : record.state === "revoked" ? text("已收回", "Revoked") : record.state === "expired" ? text("已到期", "Expired")
                : text("仅查看，截止 ", "View only until ") + time(record.expiresAt) },
          ]} />
          {!readOnly && <>
            <p>{text("最晚可共享至 ", "Latest expiry ")}{time(shareUntil)}</p>
            <DatePicker aria-label={text("共享截止时间", "Share until")} placeholder={text("共享截止时间", "Share until")}
              showTime value={expiry} disabled={disabled} onChange={value => setExpiry(value ?? null)} />
            {expiry && !validExpiry && <Alert type="warning" title={text("请选择当前时间之后、最晚期限以内的时间。",
              "Choose a future date within the sharing window.")} />}
            <ConfirmAction key={JSON.stringify([selection, record?.revision, expiry?.valueOf()])} disabled={disabled || !validExpiry}
              label={record?.state === "active" ? text("修改期限", "Change expiry") : text("共享摘要", "Share summary")}
              prompt={text("允许这位成员在所选期限内查看任务摘要？", "Allow this member to view the summary until the chosen expiry?")}
              onConfirm={() => share(member, "active")} />
          </>}
          {record?.state === "active" && <ConfirmAction key={record.subjectId + record.revision} disabled={disabled}
            label={text("收回共享", "Revoke sharing")} prompt={text("收回这位成员的任务摘要查看权限？", "Revoke this member’s access to the task summary?")}
            onConfirm={() => share(member, "revoked")} />}
        </>}
      </QueryState>}
    </>}
  </Modal>;
}
