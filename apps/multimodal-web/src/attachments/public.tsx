/** 公开门户只消费当前发布媒体的受控传输，不接受或回显私有对象URL，也不建立匿名操作主体。 */
import { useLayoutEffect, useRef, useState } from "react";
import type { ClientLifetime } from "@rental-os/platform-client-contracts";
import { ActionButton, Alert, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import type { AttachmentProof } from "@rental-os/multimodal-core/client-attachments";
import type { AttachmentClientBridge } from "./bridge";
export interface PublicAttachmentReference { contentId: string; revision: number; mediaIndex: number }
export interface PublicPortalAttachmentPort {
  /** 原currentMediaIn/currentIn按匿名公开受众回核，不能复用operator或上一客户上下文。 */
  current(reference: PublicAttachmentReference, life: ClientLifetime): Promise<{ reference: PublicAttachmentReference; proof: AttachmentProof }>;
  /** 已注册的本源传输逐次再核当前发布，no-store、不跳转对象地址；不存在时保持未接。 */
  open(reference: PublicAttachmentReference, proof: AttachmentProof, life: ClientLifetime): Promise<void>;
}
export function PublicPortalAttachment(props: { reference: PublicAttachmentReference; port?: PublicPortalAttachmentPort; lifetime: ClientLifetime; bridge: AttachmentClientBridge }) {
  return <PublicFile key={JSON.stringify(props.reference)} {...props} />;
}
function PublicFile({ reference, port, lifetime, bridge }: Parameters<typeof PublicPortalAttachment>[0]) {
  const [proof, setProof] = useState<AttachmentProof>(), [failure, setFailure] = useState(false), [opened, setOpened] = useState(false), [busy, setBusy] = useState(false);
  const live = useRef(false), locked = useRef(false), local = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => {
    const controller = new AbortController(); local.current = controller; live.current = true; setProof(undefined); setOpened(false);
    const stop = lifetime.onCancel(() => { controller.abort(); setProof(undefined); setOpened(false); setFailure(true); });
    return () => { controller.abort(); live.current = false; stop(); };
  }, [lifetime]);
  return <FormSection title="公开内容原文件">
    {!port && <Alert type="warning" title="门户当前受众文件传输尚未接入" />}
    {failure && <Alert type="error" title="当前发布文件不可用或已撤回" />}
    {proof && <RecordFacts items={[{ key: "file", label: "文件", value: proof.fileName }, { key: "id", label: "原 ID", value: proof.fileId },
      { key: "version", label: "冻结版本", value: proof.version }, { key: "hash", label: "摘要 SHA-256", value: proof.sha256 }]} />}
    {opened && <Alert type="info" title="已打开当前受控传输" description="此状态不代表完整下载。" />}
    <ActionButton label="打开当前发布文件" successLabel="已打开传输" disabled={!port || busy || !lifetime.current()} onAction={async () => {
      if (locked.current || !port) throw new Error("公开文件传输不可用");
      const signal = local.current?.signal ?? AbortSignal.abort();
      const life: ClientLifetime = { current: () => !signal.aborted && lifetime.current(), assertCurrent() {
        lifetime.assertCurrent(); if (signal.aborted) throw new Error("原公开文件页面已关闭");
      }, onCancel(listener) { if (signal.aborted) { listener(); return () => {}; }
        signal.addEventListener("abort", listener, { once: true }); return () => signal.removeEventListener("abort", listener); } };
      locked.current = true; setBusy(true); setFailure(false); setProof(undefined); setOpened(false);
      try {
        bridge.targetKey({ scene: "portal_content", id: reference.contentId });
        if (!Number.isSafeInteger(reference.revision) || reference.revision < 1 || !Number.isSafeInteger(reference.mediaIndex) || reference.mediaIndex < 0) throw new Error("原发布定位无效");
        life.assertCurrent(); const current = await port.current(reference, life); life.assertCurrent();
        if (JSON.stringify(current.reference) !== JSON.stringify(reference)) throw new Error("原发布版本变化");
        const value = bridge.proof(current.proof); await port.open(reference, value, life); life.assertCurrent();
        if (live.current) { setProof(value); setOpened(true); }
      } catch (error) { if (live.current) { setProof(undefined); setFailure(true); } throw error; }
      finally { locked.current = false; if (live.current) setBusy(false); }
    }} />
  </FormSection>;
}
