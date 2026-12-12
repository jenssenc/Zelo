/** 本人合作材料和原账票消费者；选入的是准确原file/version，最终业务动作仍来自原Client贡献。 */
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ClientLifetime } from "@rental-os/platform-client-contracts";
import { AttachmentBrowserError, type AttachmentProof } from "@rental-os/multimodal-core/client-attachments";
import { CustomerAttachmentPanel, type CustomerAttachmentPanelProps } from "./panel";
import type { AttachmentClientBridge } from "./bridge";

export function cooperationFileSelection(bridge: AttachmentClientBridge, raw: AttachmentProof, caption: string) {
  const proof = bridge.proof(raw), kind = ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(proof.mimeType) ? "image" as const
    : ["video/mp4", "video/webm"].includes(proof.mimeType) ? "video" as const : proof.mimeType === "application/pdf" ? "document" as const : undefined;
  if (!kind || !caption.trim() || caption.trim().length > 300) throw new AttachmentBrowserError("invalid", "请填写有效的文件说明，并选择原材料支持的文件类型");
  return { reference: { fileId: proof.fileId, version: proof.version, kind, caption: caption.trim() }, proof };
}
/** 客户端原文本动作的材料字段可消费此字符串；不得传任意URL、丢version或自动提交。 */
export function cooperationMaterialLine(bridge: AttachmentClientBridge, material: string, raw: AttachmentProof, caption: string) {
  const { reference } = cooperationFileSelection(bridge, raw, caption);
  // 现有原Client文本解析器固定document；图片/视频必须由具名结构化父表单消费，不伪写document。
  if (reference.kind !== "document") throw new AttachmentBrowserError("invalid", "当前合作材料表单只支持 PDF");
  if (!material.trim() || material.trim().length > 200 || /[|：\r\n]/.test(material) || /[|\r\n]/.test(caption)) throw new AttachmentBrowserError("invalid", "材料名称和说明不能包含换行或分隔符");
  return `${material.trim()} | ${reference.fileId} | ${reference.version} | ${reference.caption}`;
}
export function CustomerCooperationAttachments(props: Omit<CustomerAttachmentPanelProps, "onSelect" | "readOnly"> & {
  /** 候选必须来自原已保存机会/申请的要求，不在此创建材料类别。 */
  materialNames: readonly string[];
  structuredMedia?: boolean;
  onMaterial: (value: { materialName: string; reference: ReturnType<typeof cooperationFileSelection>["reference"]; proof: AttachmentProof; fieldLine?: string }, life: ClientLifetime) => Promise<void>;
}) {
  const { connection, materialNames, onMaterial, ...panel } = props;
  return <CooperationFields key={JSON.stringify([connection.view.getSnapshot().generation, connection.locator])}
    connection={connection} materialNames={materialNames} onMaterial={onMaterial} {...panel} />;
}
function CooperationFields({ connection, materialNames, onMaterial, onActivityChange, structuredMedia, ...props }: Parameters<typeof CustomerCooperationAttachments>[0]) {
  const [materialName, setMaterial] = useState<string>(), [caption, setCaption] = useState(""), [busy, setBusy] = useState(false);
  const prefix = useId(), activity = useRef({ dirty: false, busy: false }), alive = useRef(false), callback = useRef(onActivityChange);
  callback.current = onActivityChange;
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; callback.current({ dirty: false, busy: false }); }; }, []);
  const report = (name = materialName, note = caption) => { if (alive.current) callback.current({ dirty: activity.current.dirty || Boolean(name || note), busy: activity.current.busy }); };
  const t = (cn: string, en: string) => props.locale === "en-US" ? en : cn;
  if (!["portal_application", "portal_cooperation"].includes(connection.locator.target.scene)) throw new Error("须提供原已保存机会或本人申请");
  return <section aria-label={t("本人合作材料", "My cooperation materials")}>
    <label htmlFor={`${prefix}-material`}>{t("材料名称", "Material")}<select id={`${prefix}-material`} value={materialName ?? ""} disabled={props.disabled || busy}
      onChange={event => { setMaterial(event.target.value); report(event.target.value); }}><option value="">{t("请选择原要求中的材料", "Choose a requested material")}</option>{materialNames.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
    <label htmlFor={`${prefix}-caption`}>{t("文件说明", "File description")}<input id={`${prefix}-caption`} value={caption} maxLength={300} disabled={props.disabled || busy} onChange={event => { setCaption(event.target.value); report(materialName, event.target.value); }} /></label>
    <CustomerAttachmentPanel {...props} connection={connection} onActivityChange={value => { activity.current = value; setBusy(value.busy); report(); }}
      onSelect={async (proof, life) => {
        if (!materialName || !materialNames.includes(materialName)) throw new AttachmentBrowserError("invalid", t("请选择原要求中的材料名称", "Choose a material from the original request"));
        const selected = cooperationFileSelection(connection.bridge, proof, caption);
        if (selected.reference.kind !== "document" && !structuredMedia) throw new AttachmentBrowserError("invalid", t("当前合作材料表单只支持 PDF", "This material form accepts PDF files"));
        const fieldLine = selected.reference.kind === "document" ? cooperationMaterialLine(connection.bridge, materialName, proof, caption) : undefined;
        life.assertCurrent(); await onMaterial({ materialName, ...selected, fieldLine }, life);
      }} />
  </section>;
}
export function CustomerInvoiceAttachments(props: Omit<CustomerAttachmentPanelProps, "onSelect" | "readOnly">) {
  if (!["invoice_business", "invoice_request", "invoice_book"].includes(props.connection.locator.target.scene)) throw new Error("须提供原账票对象");
  return <CustomerAttachmentPanel {...props} title={props.locale === "en-US" ? "My original invoice file" : "本人账票原文件"} readOnly />;
}
export function CustomerCloseoutAttachments(props: Omit<CustomerAttachmentPanelProps, "onSelect" | "readOnly"> & { source?: "customer_closeout_files" }) {
  if (props.connection.locator.target.scene !== "closeout_business") throw new Error("须提供原结单业务对象");
  // 当前冻结的finance文件权威明确拒绝client结单附件。由中心接真实本人来源后再供给该来源标识；标识不授权限。
  if (props.source !== "customer_closeout_files") return <p role="status">本人结单附件来源尚未接入，请在原业务页面查看结单摘要。</p>;
  return <CustomerAttachmentPanel {...props} title="本人结单原证据" readOnly />;
}
