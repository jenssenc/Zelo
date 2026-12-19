/** 双磅原件沿原附件字段上传／选择，父表单合并dirty/busy；不存在正式场景时不能借用其他附件权限。 */
import { useCallback, useState } from "react";
import { Alert, Button, Form } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { AttachmentTarget } from "../../../src/attachments/contracts";
import type { Handover } from "../../../src/handovers/contracts";
import { AdminAttachmentField, useOriginalAttachmentConnection, type AttachmentActivity } from "../../attachments";
import { blankMeasurement, MeasurementFields } from "../fields";

export function useWeighingAttachmentActivity() {
  const [values, setValues] = useState<Record<string, AttachmentActivity>>({});
  const change = useCallback((key: string, activity: AttachmentActivity) => setValues(current => {
    if (current[key]?.dirty === activity.dirty && current[key]?.busy === activity.busy) return current;
    return { ...current, [key]: activity };
  }), []);
  return { change, dirty: Object.values(values).some(value => value.dirty), busy: Object.values(values).some(value => value.busy) };
}
function HiddenFileId(_props: { value?: string }) { return null; }
interface FileProps {
  handoverId: string; positionId: string; enterpriseId: string; stage: "origin" | "arrival"; disabled: boolean;
  name: (string | number)[]; fullName: (string | number)[]; onDirty(): void; onActivityChange(activity: AttachmentActivity): void;
}
function ReceiptFileField({ name, fullName, onDirty, ...props }: FileProps) {
  const form = Form.useFormInstance();
  const target = AttachmentTarget.safeParse({ scene: "handover_weighing", id: props.handoverId, positionId: props.positionId,
    recordedEnterpriseId: props.enterpriseId, stage: props.stage });
  return <><Form.Item name={name} hidden rules={[{ required: true, message: "请选入本阶段原磅单文件" }]}><HiddenFileId /></Form.Item>
    <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => <p>本阶段原文件：{getFieldValue(fullName) || "尚未选入"}</p>}</Form.Item>
    {target.success ? <ConnectedFile key={JSON.stringify(target.data)} {...props} target={target.data} onSelect={async (proof, life) => {
      life.assertCurrent(); if (props.disabled) throw new Error("当前双磅表单已失效"); form.setFieldValue(fullName, proof.fileId); onDirty(); life.assertCurrent();
    }} /> : <Alert type="info" title="原交接磅单附件场景尚未接入" description="已填写计量保留。接通本交接、货物位置、录入企业及原发／复磅阶段后再上传或选入，不能以说明文字替代。" />}</>;
}
function ConnectedFile({ target, disabled, onActivityChange, onSelect }: Pick<FileProps, "disabled" | "onActivityChange"> & {
  target: AttachmentTarget; onSelect: NonNullable<Parameters<typeof AdminAttachmentField>[0]["onSelect"]>;
}) {
  const connection = useOriginalAttachmentConnection(target);
  return <AdminAttachmentField title="本阶段磅单原件" locator={{ target }} connection={connection} disabled={disabled} onSelect={onSelect} onActivityChange={onActivityChange} />;
}
export function OriginWeighingFields({ index, handoverId, enterpriseId, disabled, busy, onDirty, activity }: {
  index: number; handoverId?: string; enterpriseId: string; disabled: boolean; busy: boolean; onDirty(): void;
  activity(key: string, value: AttachmentActivity): void;
}) {
  const form = Form.useFormInstance();
  return <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => {
    const path = ["lines", index, "originWeighing"], origin = getFieldValue(path), positionId = getFieldValue(["lines", index, "positionId"]) as string | undefined;
    if (!handoverId) return <p>保存交接草稿后，可沿原交接及本行货物登记原发磅单。</p>;
    return <FormSection title="原发磅单" description="填写本运单起运前的真实原发计量，净重沿本次交出量；原件摘要由服务读取。">
      {origin ? <><MeasurementFields name={[index, "originWeighing", "measurement"]} disabled={disabled || busy} />
        {positionId && <ReceiptFileField handoverId={handoverId} positionId={positionId} enterpriseId={enterpriseId} stage="origin" disabled={disabled}
          name={[index, "originWeighing", "receiptFileId"]} fullName={[...path, "receiptFileId"]} onDirty={onDirty}
          onActivityChange={value => activity(`origin:${index}`, value)} />}
        <Button disabled={disabled || busy} onClick={() => { form.setFieldValue(path, undefined); onDirty(); }}>移除本行待提交原发引用</Button></>
        : <Button disabled={disabled || busy || !positionId} onClick={() => { form.setFieldValue(path, { measurement: blankMeasurement() }); onDirty(); }}>登记本行原发磅单</Button>}
    </FormSection>;
  }}</Form.Item>;
}
export function ArrivalWeighingFileFields({ index, handover, enterpriseId, disabled, onDirty, activity }: {
  index: number; handover: Handover; enterpriseId: string; disabled: boolean; onDirty(): void;
  activity(key: string, value: AttachmentActivity): void;
}) {
  return <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => {
    const positionId = getFieldValue(["lines", index, "positionId"]) as string | undefined, line = handover.lines.find(line => line.positionId === positionId);
    return line ? <ArrivalWeighingOriginalField handoverId={handover.id} line={line} enterpriseId={enterpriseId} disabled={disabled}
      name={[index, "receiptFileId"]} fullName={["lines", index, "receiptFileId"]} onDirty={onDirty} onActivityChange={value => activity(`arrival:${index}`, value)} /> : null;
  }}</Form.Item>;
}
export function ArrivalWeighingOriginalField({ line, ...props }: Omit<FileProps, "positionId" | "stage"> & { line: Handover["lines"][number] }) {
  if (!line.originWeighing) return null;
  return <FormSection title="本次到站复磅原件" description={`对照原发凭证 ${line.originWeighing.measurement.externalReference}，复磅须在本运单实际到达后发生。文件选入不代表接收已确认。`}>
    <ReceiptFileField {...props} positionId={line.positionId} stage="arrival" />
  </FormSection>;
}
