/** 交办前人工核对跨业务关联。查询只走已登记的工作来源，确认与恢复共用业务关联页的锁和原操作号。 */
import { useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { coreObjectKey, type CoreScopeReference } from "@rental-os/core-contracts";
import { CollaborationMappingSchema, type CollaborationCandidate, type CollaborationReference } from "@rental-os/core-contracts/collaboration";
import { usePlatformApplication } from "../../application-context";
import { useLocale } from "../../app/locale";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useCoreSession } from "../../core/useCoreSession";
import { Alert, Button, ConfirmAction, Input, ListSection } from "../../components/ui";
import { RecordFacts } from "../../components/RecordFacts";
import { AssistantBusinessLookup } from "../workbench/WorkSource";
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useAgentTaskReadExpiry } from "../workbench/useAgentTaskReadExpiry";
import { canManageCollaboration, COLLABORATION_PAGE_PATH, useCollaborationApi } from "./client";

type Props = {
  definitionId: string; definitionVersion: number;
  source: { coreId: string; workSourceId: string; objectType: string };
  target: Omit<CollaborationReference, "tenantId">;
  fieldLabels: { source: Record<string, string>; target: Record<string, string> };
  current(): boolean; onRecorded(): void;
};

export function MappingCandidate(props: Props) {
  const runtime = useAdminRuntime(), { sessionVerified, user, tenant } = useAdminSession();
  const { workSources } = usePlatformApplication(), cores = useCoreSession();
  const source = workSources?.find(item => item.kind === "search" && item.coreId === props.source.coreId
    && item.id === props.source.workSourceId);
  if (!source || !sessionVerified || !tenant || !user || user.tenantId !== tenant.tenantId || !canManageCollaboration(user)
    || !cores.canAccess(source.coreId, []) || !cores.canAccess(props.target.coreId, [])) return null;
  const operationKey = "zelo:" + JSON.stringify([tenant.tenantId, user.id, "collaboration-mapping"]);
  const epoch = runtime.currentSessionEpoch();
  return <CandidateReview {...props} key={JSON.stringify([operationKey, epoch, props.definitionId, props.definitionVersion, props.target])}
    operationKey={operationKey} tenantId={tenant.tenantId} workSource={source} current={() => {
      const latest = runtime.getSession();
      return props.current() && epoch === runtime.currentSessionEpoch() && latest.sessionVerified && latest.user?.id === user.id
        && latest.tenant?.tenantId === tenant.tenantId && canManageCollaboration(latest.user)
        && cores.canAccess(source.coreId, []) && cores.canAccess(props.target.coreId, []);
    }} />;
}

type Review = { value: CollaborationCandidate; until: number; selected(): boolean };

function CandidateReview({ current, onRecorded, operationKey, tenantId, workSource, source, target,
  definitionId, definitionVersion, fieldLabels }: Props & { operationKey: string; tenantId: string;
  workSource: NonNullable<ReturnType<typeof usePlatformApplication>["workSources"]>[number] }) {
  const runtime = useAdminRuntime(), api = useCollaborationApi(), navigate = useNavigate();
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [review, setReview] = useState<Review>(), [reason, setReason] = useState("");
  const [state, setState] = useState<"reading" | "failed" | "saving" | "changed" | "recorded" | "pending" | "unavailable">();
  const flight = useRef<AbortController | undefined>(undefined);
  const operationState = () => {
    try {
      if (localStorage.getItem(operationKey) !== null) return "pending" as const;
      if (!navigator.locks) return "unavailable" as const;
    } catch { return "unavailable" as const; }
  };
  useLayoutEffect(() => {
    const withdraw = () => {
      flight.current?.abort();
      setReview(undefined);
      setReason("");
      setState(operationState());
    };
    const sync = (event: StorageEvent) => { if (!event.key || event.key === operationKey) withdraw(); };
    withdraw();
    document.addEventListener("visibilitychange", withdraw);
    window.addEventListener("storage", sync);
    return () => {
      flight.current?.abort();
      document.removeEventListener("visibilitychange", withdraw);
      window.removeEventListener("storage", sync);
    };
  }, [operationKey]);
  useAgentTaskReadExpiry(review?.until ?? Infinity, () => { setReview(undefined); setReason(""); });

  const inspect = async (objectId: string, container: CoreScopeReference["container"], selected: () => boolean, lifetime: AbortSignal) => {
    if (state === "saving" || lifetime.aborted || !current() || !selected() || document.hidden) return;
    flight.current?.abort();
    const controller = new AbortController(), until = performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
    flight.current = controller;
    setReview(undefined); setReason(""); setState("reading");
    lifetime.addEventListener("abort", () => {
      setReview(undefined); setReason("");
      setState(previous => previous === "reading" ? undefined : previous);
    }, { once: true, signal: controller.signal });
    const signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal(), lifetime]);
    const pair = { source: { tenantId, coreId: source.coreId, objectType: source.objectType, objectId, container },
      target: { ...target, tenantId } };
    try {
      const value = await api.candidate({ definitionId, definitionVersion, ...pair }, signal);
      if (signal.aborted) return;
      if (value.definitionId !== definitionId || value.definitionVersion !== definitionVersion
        || coreObjectKey(value.source.reference) !== coreObjectKey(pair.source) || coreObjectKey(value.target.reference) !== coreObjectKey(pair.target)
        || value.target.reference.revision !== target.revision || !selected() || !current() || performance.now() >= until) throw Error("AI_SCOPE_CHANGED");
      setReview({ value, until, selected: () => !signal.aborted && selected() });
      setState(undefined);
    } catch {
      if (!signal.aborted) setState("failed");
    }
  };

  const valid = (row: Review) => current() && row.selected() && !document.hidden && row.until > performance.now();
  const save = async (row: Review) => {
    const controller = flight.current;
    if (!navigator.locks || !controller || controller.signal.aborted || !valid(row)) throw Error("AI_SCOPE_CHANGED");
    setState("saving");
    try {
      await navigator.locks.request(operationKey, { ifAvailable: true }, async lock => {
        if (!lock || controller.signal.aborted || !valid(row) || operationState()) throw Error("mapping_operation_pending");
        const operationId = crypto.randomUUID(), { value } = row;
        const command = { operationId, definitionId, definitionVersion, expectedRevision: 0, active: true, candidateId: value.candidateId,
          source: value.source.reference, target: value.target.reference, reason: reason.trim() };
        localStorage.setItem(operationKey, operationId);
        const result = await api.save(command);
        if (controller.signal.aborted || !current() || localStorage.getItem(operationKey) !== operationId || result.operationId !== operationId)
          throw Error("mapping_receipt_unknown");
        if (result.state === "not_submitted") {
          localStorage.removeItem(operationKey);
          throw Error("mapping_not_submitted");
        }
        const mapping = CollaborationMappingSchema.parse(result.mapping);
        if (!mapping.active || mapping.revision !== 1 || mapping.definitionId !== definitionId || mapping.definitionVersion !== definitionVersion
          || mapping.createdBy !== runtime.getSession().user?.id || mapping.reason !== command.reason
          || mapping.source.revision !== command.source.revision || mapping.target.revision !== command.target.revision
          || coreObjectKey(mapping.source) !== coreObjectKey(command.source) || coreObjectKey(mapping.target) !== coreObjectKey(command.target))
          throw Error("mapping_receipt_mismatch");
        localStorage.removeItem(operationKey);
        setState("recorded");
        onRecorded();
      });
    } catch (error) {
      if (!controller.signal.aborted) setState(operationState() ?? "changed");
      throw error;
    } finally {
      if (!controller.signal.aborted) { setReview(undefined); setReason(""); }
    }
  };
  const facts = (item: CollaborationCandidate, side: "source" | "target") => {
    const { reference, fields } = item[side];
    return [
      { key: side, label: side === "source" ? text("来源记录", "Source") : text("目标记录", "Target"),
        value: [reference.container?.id, reference.objectId, reference.revision].filter(Boolean).join(" · ") },
      ...Object.entries(fieldLabels[side]).map(([key, label]) => ({ key: side + key, label, value: String(fields[key] ?? "—") })),
    ];
  };
  return <ListSection title={text("核对未关联的记录", "Review unlinked records")}>
    {state === "pending" ? <Alert type="warning" title={text("请在业务关联中核对原操作。", "Check the original operation in Business mappings.")}
      action={<Button onClick={() => navigate(COLLABORATION_PAGE_PATH + "?view=mappings")}>{text("业务关联", "Business mappings")}</Button>} />
      : state === "unavailable" ? <Alert type="warning" title={text("浏览器无法保留原操作，请检查站点存储和锁权限。", "Check site storage and browser lock support.")} />
      : <AssistantBusinessLookup source={workSource} onCandidate={inspect} />}
    {state === "reading" && <span role="status">{text("正在核对双方资料…", "Checking both records…")}</span>}
    {state === "failed" && <Alert type="warning" title={text("无法列为候选，请核对原关联、双方权限与版本。", "Check existing links, access and revisions.")} />}
    {state === "changed" && <Alert type="warning" title={text("请重新读取双方资料后确认。", "Review both records again.")} />}
    {state === "recorded" && <Alert type="success" title={text("已建立关联，请重新核对关联记录。", "Link saved. Refresh the linked records.")} />}
    {review && valid(review) && <>
      <strong>{text("待确认关联", "Unconfirmed link")} · {new Date(review.value.observedAt).toLocaleString(locale)}</strong>
      <RecordFacts items={[...facts(review.value, "source"), ...facts(review.value, "target")]} />
      <Input placeholder={text("填写确认依据", "Reason for linking")} aria-label={text("确认依据", "Reason for linking")}
        maxLength={300} value={reason} disabled={state === "saving"} onChange={event => setReason(event.target.value)} />
      <ConfirmAction key={review.value.candidateId} disabled={!navigator.locks || !reason.trim() || state === "saving"} label={text("确认关联", "Confirm link")}
        prompt={text("确认双方记录属于同一业务？保存后将供后续协作使用。", "Link these records for future collaboration?")}
        onConfirm={() => save(review)} />
    </>}
  </ListSection>;
}
