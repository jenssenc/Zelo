/** 嵌入原票据表单；上传、核对和下载沿公共附件寿命，引用仍由原登记动作保存。 */
import { useState, type ComponentProps } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { InvoiceAttachments, useOriginalAttachmentConnection, type AttachmentActivity } from "../attachments";
import { invoiceAttachmentScope, loadInvoiceAttachmentTargets, validInvoiceAttachmentOrigin, type InvoiceAttachmentOrigin } from "./attachment-targets";

type PanelProps = Pick<ComponentProps<typeof InvoiceAttachments>, "disabled" | "readOnly" | "onActivityChange" | "onSelect">;
type Props = PanelProps & { origin: InvoiceAttachmentOrigin; references?: readonly { attachmentId: string; fileName: string }[] };
export function InvoiceFormAttachments(props: Props) {
  return <OriginalAttachments key={invoiceAttachmentScope(props.origin)} {...props} />;
}
function OriginalAttachments({ origin, references, ...panel }: Props) {
  const { queryKey, request } = useCoreRequest(), [selected, setSelected] = useState<string>();
  const [activity, setActivity] = useState<AttachmentActivity>({ dirty: false, busy: false });
  const valid = validInvoiceAttachmentOrigin(origin), scope = invoiceAttachmentScope(origin);
  const query = useQuery({ queryKey: [...queryKey, "invoice-attachment-targets", scope], enabled: valid, retry: false, meta: { liveRefresh: false },
    queryFn: ({ signal }) => loadInvoiceAttachmentTargets(origin, request, signal) });
  const targetKey = (target: { scene: string; id: string }) => `${target.scene}:${target.id}`;
  const target = query.data?.find(value => targetKey(value) === selected) ?? query.data?.[0];
  return <FormSection title={panel.readOnly ? "核对已保存的原文件" : "真实票据原文件"}>
    {references?.length ? <RecordFacts items={references.map(value => ({ key: value.attachmentId, label: value.fileName, value: value.attachmentId }))} /> : null}
    {!valid ? <Alert type="info" title="先填写原费用关联" description="原申请和费用读取成功后，可向其原对象上传或核对票据文件。" />
      : <QueryState loading={query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {target && !query.isFetching && !query.error && <>
          <Select aria-label="附件原归属" value={targetKey(target)} disabled={panel.disabled || activity.busy || activity.dirty}
            options={query.data!.map(value => ({ value: targetKey(value), label: `${value.scene === "invoice_book" ? "原账簿" : value.scene === "invoice_request" ? "原申请" : "原业务"} · ${value.id}` }))} onChange={setSelected} />
          <ConnectedAttachments {...panel} target={target} invoiceBookId={origin.bookId} onActivityChange={value => { setActivity(value); panel.onActivityChange(value); }} />
        </>}
      </QueryState>}
  </FormSection>;
}
function ConnectedAttachments(props: Omit<ComponentProps<typeof InvoiceAttachments>, "connection">) {
  const connection = useOriginalAttachmentConnection(props.target);
  return <InvoiceAttachments {...props} connection={connection} />;
}
