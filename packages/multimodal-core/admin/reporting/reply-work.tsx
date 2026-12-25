/** 企业办理以服务端核过的本轮材料为准。编辑只保存企业草稿，审核页展示准备报送的字段。 */
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { Alert, Button, Form, Input, Select, useCoreForm, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FileUpload, FormSection, RecordFacts, type FileUploadItem } from "@rental-os/platform-admin/ui";
import { ChangeSupervisionReply, externalReplyText, ReportAttachment, ReportReference, SupervisionReplyDesk, SupervisionReplyDraft } from "../../src/reporting/contracts";
import type { useEnterpriseOperation } from "../operations";
import { permit, reportPath, sourceNames, type ReportingAdminContext } from "./shared";

type Values = Record<string, unknown>;
type Desk = z.infer<typeof SupervisionReplyDesk>;
const permissions = permit("reporting:supervision-reply");
const emptyDraft: SupervisionReplyDraft = { text: "", evidence: "", measures: "", nextSteps: "", disclosure: "", internalReview: "", attachments: [], corrections: [] };

function ReplyPreview({ draft }: { draft: SupervisionReplyDraft }) {
  return <FormSection title="对外答复预览">
    <RecordFacts items={[
      { key: "text", label: "逐项说明", value: draft.text, wide: true },
      { key: "evidence", label: "事实依据", value: draft.evidence, wide: true },
      { key: "measures", label: "已办措施", value: draft.measures || "—", wide: true },
      { key: "plan", label: "未决计划", value: draft.nextSteps || "—", wide: true },
      { key: "disclosure", label: "披露范围", value: draft.disclosure, wide: true },
      { key: "files", label: "回复附件", value: draft.attachments.map(file => file.fileName).join("、") || "无" },
      { key: "links", label: "更正依据", value: draft.corrections.map(ref => sourceNames[ref.kind] + " · " + ref.id + " · " + ref.version).join("、") || "无", wide: true }
    ]} />
  </FormSection>;
}

export function useReplyEditor(desk: Desk | undefined, operation: ReturnType<typeof useEnterpriseOperation>, context?: ReportingAdminContext) {
  const [form] = Form.useForm<Values>();
  const [preview, setPreview] = useState(false), [target, setTarget] = useState<string>();
  const [files, setFiles] = useState<FileUploadItem[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const uploaded = useRef(new Map<File, z.infer<typeof ReportAttachment>>());
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const assignment = desk?.assignment, draft = desk?.draft;
  const blocked = !desk || !operation.ready || operation.busy || operation.unknown || !!operation.receipt;
  const change = (input: Record<string, unknown>) => {
    if (!desk || blocked) throw new Error("请核对本轮要求和原操作");
    const { operationId, ...command } = ChangeSupervisionReply.parse({ ...input, operationId: crypto.randomUUID(),
      expectedRevision: desk.caseRevision, workRevision: assignment?.revision ?? 0 });
    return operation.execute(reportPath(desk.enterpriseId, "supervision-cases/" + desk.caseId + "/reply-work"), command, operationId);
  };
  const remaining = (draft?.attachments ?? []).filter(file => !removed.includes(file.attachmentId));
  const editor = useCoreForm({ form, permissions, disabled: blocked || !assignment?.mine || preview, onSave: async fields => {
    if (!desk || files.length + remaining.length > 20 || files.length && !context?.upload) throw new Error("请核对回复附件，最多20份");
    const attachments = [...remaining];
    for (const item of files) {
      let attachment = uploaded.current.get(item.file);
      if (!attachment) {
        attachment = ReportAttachment.parse(await context!.upload!(item.file, { enterpriseId: desk.enterpriseId, signal: lifetime.current.signal }));
        uploaded.current.set(item.file, attachment);
      }
      attachments.push(attachment);
    }
    lifetime.current.signal.throwIfAborted();
    return change({ action: "save", draft: SupervisionReplyDraft.parse({ ...fields, attachments }) });
  } });
  const locked = blocked || editor.busy;
  const dirty = editor.dirty || files.length > 0 || removed.length > 0;
  const actions: CoreAdminPageAction<Values>[] = [];
  const state = { actions, locked, dirty, editor, panel: null };
  if (!desk || operation.unknown || operation.receipt) return state;
  if (!assignment) {
    actions.push({ id: "claim", kind: "command", label: "认领本轮说明", permissions, emphasis: "primary", disabled: locked,
      execute: () => change({ action: "claim" }) });
    return state;
  }
  if (!assignment.mine) return state;
  if (preview && draft) {
    actions.push({ id: "edit", kind: "open", label: "返回编辑", permissions, disabled: locked, open: () => setPreview(false) },
      { id: "submit", kind: "command", label: "提交企业说明", permissions, emphasis: "primary", disabled: locked,
        confirmation: "确认将所示材料提交给本事项监管方？内审意见只保存在企业内部。", execute: () => change({ action: "submit" }) });
    return { ...state, panel: <ReplyPreview draft={draft} /> };
  }
  const targetMember = desk.candidates.find(member => member.userId === target);
  const complete = draft?.text && draft.evidence && draft.disclosure;
  const tooLong = draft && externalReplyText(draft).length > 5000;
  const reason = dirty ? "请先保存本轮修改" : !complete ? "请保存企业说明、事实依据和披露范围" : tooLong ? "对外说明合计不能超过5000字" : undefined;
  actions.push({ id: "save", kind: "save", label: "保存草稿", form, onSave: editor.submit, permissions, disabled: locked || !dirty },
    { id: "preview", kind: "open", label: "审核对外材料", permissions, emphasis: "primary", disabled: locked || !!reason,
      disabledReason: reason, open: () => setPreview(true) });
  if (targetMember) actions.push({ id: "transfer", kind: "command", label: "确认转办", permissions, disabled: locked || dirty,
    confirmation: "将本轮说明和已保存的内部材料转交给" + targetMember.name + "？",
    execute: () => change({ action: "transfer", userId: targetMember.userId, memberRevision: targetMember.memberRevision }) });
  const panel = <Form form={form} layout="vertical" initialValues={draft ?? emptyDraft} {...editor.formProps}>
    <FormSection title="企业说明及更正依据">
      <Form.Item name="text" label="企业说明" extra="按原问题逐项说明，提交前须填写。"><Input.TextArea disabled={locked} maxLength={5000} /></Form.Item>
      <Form.Item name="evidence" label="事实依据" extra="列明原单、日期或凭据来源，提交前须填写。"><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      <Form.Item name="measures" label="已办措施"><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      <Form.Item name="nextSteps" label="未决计划"><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      <Form.Item name="disclosure" label="披露范围" extra="注明本次答复的使用范围，提交前须填写。"><Input disabled={locked} maxLength={500} /></Form.Item>
      {tooLong && !dirty && <Alert type="warning" title="对外说明合计不能超过5000字" />}
      {remaining.map(file => <Form.Item key={file.attachmentId} label={file.fileName}><Button disabled={locked}
        onClick={() => setRemoved(values => [...values, file.attachmentId])}>移除附件</Button></Form.Item>)}
      <FileUpload value={files} onChange={setFiles} disabled={locked || !context?.upload} multiple label="回复附件"
        description={context?.upload ? "最多20份，保存和提交时核对原文件范围。" : "当前宿主尚未接入回复附件上传。"} />
      <Form.List name="corrections">{(fields, controls) => <FormSection title="沿原业务办理的更正结果（可选）">
        {fields.map(field => <FormSection key={field.key} title={"原结果" + (field.name + 1)}>
          <Form.Item name={[field.name, "enterpriseId"]} hidden><Input /></Form.Item>
          <Form.Item name={[field.name, "kind"]} label="原记录类型" rules={[{ required: true }]}><Select disabled={locked} options={ReportReference.shape.kind.options.map(value => ({ value, label: sourceNames[value] }))} /></Form.Item>
          <Form.Item name={[field.name, "id"]} label="原记录编号" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
          <Form.Item name={[field.name, "version"]} label="原记录版本" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
          <Button disabled={locked} onClick={() => controls.remove(field.name)}>移除引用</Button>
        </FormSection>)}
        <Button disabled={locked || fields.length >= 50} onClick={() => controls.add({ enterpriseId: desk.enterpriseId })}>关联更正结果</Button>
      </FormSection>}</Form.List>
    </FormSection>
    <FormSection title="企业内部办理">
      <Form.Item name="internalReview" label="内审意见" extra="仅随本轮草稿保存和转办。"><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      {desk.candidates.length > 0 && <Form.Item label="转办给" extra={dirty ? "请先保存修改，再选择接手人。" : "候选人须能查阅本轮原件和已保存材料。"}>
        <Select disabled={locked || dirty} value={target} allowClear placeholder="选择本企业经办人" aria-label="转办给" onChange={setTarget}
          options={desk.candidates.map(row => ({ value: row.userId, label: row.name + " · " + row.userId.slice(-6) }))} />
      </Form.Item>}
    </FormSection>
  </Form>;
  return { ...state, panel };
}
