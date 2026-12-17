/** 成果只读原Task/Step结果，经Catalog当前来源ACL释放；正文仅作普通文本显示。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, QueryState, Select } from "@rental-os/platform-admin/core";
import { ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import type { Selection } from "../../ai/operator/contracts";
import { OperatorResult, type OperatorTaskView } from "../../ai/operator/wire";
import { useAssistantApi } from "./api";
export function AssistantResult({ selection, view, refresh }: { selection: Selection; view: OperatorTaskView; refresh: number }) {
  const api = useAssistantApi(), [chosen, setChosen] = useState<string>();
  const references = view.snapshot.steps.filter(step => step.resultId).map(step => step.resultId!);
  const resultId = chosen && references.includes(chosen) ? chosen : references.at(-1);
  const query = useQuery({ queryKey: [...api.queryKey, "assistant-original-result", selection, view.snapshot.taskId, resultId, refresh], enabled: Boolean(resultId),
    queryFn: ({ signal }) => api.call("result", { selection, taskId: view.snapshot.taskId, resultId }, OperatorResult, signal), retry: false });
  const value = !query.error && !query.isFetching ? query.data : undefined;
  if (!resultId) return <Alert type="info" title="尚无可读取的原成果" description="Task状态不代表业务已经完成。" />;
  return <ListSection title="原任务成果">
    <Select aria-label="选择原成果" value={resultId} onChange={setChosen} options={references.map(value => ({ value, label: value }))} />
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {value?.state !== "released" && value && <Alert type="info" title={value.state === "not_connected" ? "原成果释放接点尚未接入" : "原成果尚未具备完整计量和可读正文"} />}
      {value?.result && <>
        <p>{value.result.text}</p>
        <RecordFacts items={value.result.sources.map((source, index) => ({ key: `source:${index}`, label: source.kind === "knowledge" ? "知识来源" : "业务来源",
          value: `${source.kind === "business" ? `${source.reference.objectType}:${source.reference.objectId}@${source.reference.revision}` : `${source.reference.documentId}@${source.reference.documentVersion} / ${source.reference.chunkId}`} · ${source.observedAt} · ${source.fields.join("、")}` }))} />
        {value.result.missing.map(item => <Alert key={item.field} type="warning" title={item.field} description={item.reason} />)}
        <RecordFacts items={value.result.receiptReferences.map(receipt => ({ key: receipt.operationId, label: "原业务操作",
          value: `${receipt.operationId} · ${receipt.state === "recorded" ? "原收据已记录" : receipt.state === "unknown" ? "原结果待核对" : "当前不可读取"}` }))} />
      </>}
    </QueryState>
  </ListSection>;
}
