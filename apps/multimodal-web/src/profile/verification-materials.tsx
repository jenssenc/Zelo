/** 本人认证材料逐项上传，原上传结果经当前页面复核后才选入本次提交。 */
import { useLayoutEffect, useRef, useState } from "react";
import { ClientError, type ClientLifetime, type ClientScope } from "@rental-os/platform-client-contracts";
import type { ClientActionFieldContext } from "@rental-os/platform-client-web/customer";
import type { AttachmentProof } from "@rental-os/multimodal-core/client-attachments";
import type { CustomerAttachmentServices } from "../attachments/runtime";
import { Button } from "@/registry/components/button/button";

type Verification = NonNullable<CustomerAttachmentServices["verification"]>;
type Task = "upload" | "recover" | "release";
type Props = {
  context: ClientActionFieldContext;
  verification: Verification;
  inPage<T>(context: ClientActionFieldContext, slot: string, work: (scope: ClientScope, life: ClientLifetime) => Promise<T>): Promise<T>;
};

export function VerificationMaterials({ context, verification, inPage }: Props) {
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [proofs, setProofs] = useState<Record<string, AttachmentProof | undefined>>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false), current = useRef(context);
  current.current = context;
  const slot = "verification-materials:" + context.generation;
  const dirty = Object.values(files).some(Boolean);
  useLayoutEffect(() => { current.current.onActivityChange({ dirty, busy }); }, [dirty, busy]);
  useLayoutEffect(() => () => {
    current.current.view.runtime.cancel(slot);
    current.current.onActivityChange({ dirty: false, busy: false });
  }, [slot]);

  async function resolveFile(kind: string, task: Task, scope: ClientScope, life: ClientLifetime) {
    const inputs = await verification.materialInputs(context.request.params, scope, life, context.page.actionBasis);
    const input = inputs.find(item => item.kind === kind);
    if (!input) throw new ClientError("stale");
    const { browser } = input;
    const original = await browser.pending();
    if (task === "upload") {
      const file = files[kind];
      if (original || !file) throw new ClientError("unavailable");
      const result = await browser.upload(file);
      if (!result.proof) throw new ClientError("unavailable");
      return result.proof;
    }
    if (!original) return;
    if (task === "release" && original.fileId && original.fileId === proofs[kind]?.fileId) {
      await browser.releaseOriginal(original);
      return;
    }
    if (task === "release") throw new ClientError("stale");
    const result = await browser.recover(original);
    if (result.status === "failed") {
      await browser.releaseOriginal(result.reference);
      return;
    }
    if (result.status !== "completed" || !result.proof) throw new ClientError("unavailable");
    return result.proof;
  }

  async function run(kind: string, task: Task) {
    if (context.disabled || locked.current) return;
    locked.current = true;
    setBusy(true);
    setNotice("");
    try {
      const { life, proof } = await inPage(context, slot, async (scope, life) => ({
        life, proof: await resolveFile(kind, task, scope, life)
      }));
      life.assertCurrent();
      const next = { ...proofs, [kind]: proof };
      const documents = Object.entries(next).flatMap(([kind, item]) => item ? [{ kind, proof: item }] : []);
      current.current.setFields({ documents: documents.length ? JSON.stringify(documents) : "" }, life);
      setProofs(next);
      if (proof) {
        setFiles(previous => ({ ...previous, [kind]: undefined }));
        if (documents.some(item => item.kind !== kind && item.proof.sha256 === proof.sha256)) {
          setNotice("两项材料内容相同，请更换其中一份再提交。");
        }
      } else setNotice("当前材料尚未选入，请选择文件并上传。");
    } catch {
      setNotice("暂时无法确认材料，请核对原上传结果。结果待核时只能按原号查询。");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <section className="mm-form-stack" aria-busy={busy}>
    <p>每项选择一个 JPEG、PNG 或 PDF 文件，最大 20 MiB。上传后请核对文件名，再提交审核。</p>
    {context.page.items.map(({ id, title }) => {
      const selected = proofs[id];
      return <fieldset key={id} className="mm-ws-section-card" disabled={busy || context.disabled}>
        <legend>{title}</legend>
        {selected ? <>
          <p>{selected.fileName} · 已选入</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => void run(id, "release")}>更换材料</Button>
        </> : <div className="mm-form-stack">
          <input type="file" required aria-label={title} accept="image/jpeg,image/png,application/pdf" onChange={event => {
            const file = event.target.files?.[0];
            const valid = file && file.size > 0 && file.size <= 20 * 1024 * 1024 && ["image/jpeg", "image/png", "application/pdf"].includes(file.type);
            if (file && !valid) event.target.value = "";
            event.target.setCustomValidity(valid ? "请先上传并选入这份材料。" : "");
            setFiles(previous => ({ ...previous, [id]: valid ? file : undefined }));
            setNotice(file && !valid ? "请检查文件格式和大小。" : "");
          }} />
          <div>
            <Button type="button" variant="secondary" size="sm" disabled={!files[id]} onClick={() => void run(id, "upload")}>上传并选入</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => void run(id, "recover")}>核对并选入原上传</Button>
          </div>
        </div>}
      </fieldset>;
    })}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
