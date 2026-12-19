/** 普通接收只读预览使用原声明；输入／对象／会话变化使旧结果失效，正式提交仍走原确认与原号恢复。 */
import { useEffect, useRef, useState } from "react";
import { Alert, Form, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection } from "@rental-os/platform-admin/ui";
import type { Handover } from "../../../src/handovers/contracts";
import { HandoverWeighingPreview } from "../../../src/handovers/weighing/contracts";
import { MULTIMODAL_HANDOVER_WEIGHING_HTTP } from "../../../src/handovers/weighing/http-contracts";
import { PreviewHandoverWeighing } from "../../../src/handovers/weighing/preview-contracts";
import { PreviewWeighingFacts } from "./facts";

export function HandoverWeighingPreviewField({ handover, enterpriseId, disabled }: { handover: Handover; enterpriseId: string; disabled: boolean }) {
  const form = Form.useFormInstance(), lines = Form.useWatch("lines", form), { request, queryKey } = useCoreRequest(), generation = useRef(0), pending = useRef<AbortController | undefined>(undefined);
  const key = JSON.stringify([queryKey, enterpriseId, handover.id, handover.revision, lines]);
  const [result, setResult] = useState<{ key: string; value: HandoverWeighingPreview }>(), [error, setError] = useState(false);
  useEffect(() => { generation.current++; setResult(undefined); setError(false); return () => { generation.current++; pending.current?.abort(); }; }, [key]);
  if (!handover.lines.some(line => line.originWeighing)) return null;
  return <FormSection title="本次双磅核对"><ActionButton label="预览复磅与原合同容差" successLabel="已读取本次核对" variant="secondary" disabled={disabled}
    onAction={async () => {
      const original = generation.current, command = PreviewHandoverWeighing.parse({ expectedRevision: handover.revision, lines: form.getFieldValue("lines") }),
        controller = new AbortController(), path = MULTIMODAL_HANDOVER_WEIGHING_HTTP.handoverWeighingPreview.path.replace(":enterpriseId", enterpriseId).replace(":id", handover.id);
      pending.current = controller; setError(false); setResult(undefined);
      try {
        const value = HandoverWeighingPreview.parse(await request(`/${path}`, { method: "post", data: command, signal: controller.signal }));
        if (original !== generation.current || controller.signal.aborted || JSON.stringify(command.lines) !== JSON.stringify(PreviewHandoverWeighing.parse({ expectedRevision: handover.revision, lines: form.getFieldValue("lines") }).lines)) throw new Error("本次复磅输入已变化，请重新核对");
        if (value.source.handoverId !== handover.id || value.source.handoverRevision !== handover.revision || value.source.orderId !== handover.orderId || value.source.waybillId !== handover.waybillId) throw new Error("原双磅来源与当前交接不符");
        setResult({ key, value }); return value;
      } catch (failure) { if (original === generation.current && !controller.signal.aborted) setError(true); throw failure; }
      finally { controller.abort(); if (pending.current === controller) pending.current = undefined; }
    }} />{error && <Alert type="warning" title="本次复磅预览未完成" description="输入已保留，请核对当前交接版本、原件关联及本行计量后重新读取。" />}
    {result?.key === key && <PreviewWeighingFacts value={result.value} />}</FormSection>;
}
