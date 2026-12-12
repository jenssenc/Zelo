/** 已保存门户稿件的媒体选择，准确冻结引用仍交父表单原保存动作。 */
import { useState } from "react";
import { Input, Select } from "@rental-os/platform-admin/ui";
import type { ClientLifetime } from "@rental-os/platform-client-contracts";
import { PortalAttachments, portalMediaSelection } from "./scenes";
import { useOriginalAttachmentConnection } from "./connection";
import type { AttachmentActivity } from "./panel";

export function PortalMediaAttachments({ contentId, disabled, onActivityChange, onSelect }: {
  contentId: string; disabled: boolean; onActivityChange(activity: AttachmentActivity): void;
  onSelect(reference: ReturnType<typeof portalMediaSelection>["reference"], life: ClientLifetime): Promise<void>;
}) {
  const connection = useOriginalAttachmentConnection({ scene: "portal_content", id: contentId });
  const [kind, setKind] = useState<"image" | "video" | "chart" | "document">("document"), [caption, setCaption] = useState("");
  return <>
    <Select aria-label="待选媒体类型" value={kind} disabled={disabled} onChange={setKind}
      options={[{ value: "image", label: "图片" }, { value: "video", label: "视频" }, { value: "chart", label: "图表" }, { value: "document", label: "文档" }]} />
    <Input aria-label="待选媒体说明" value={caption} maxLength={300} disabled={disabled} onChange={event => setCaption(event.target.value)} />
    <PortalAttachments target={{ scene: "portal_content", id: contentId }} connection={connection} disabled={disabled} onActivityChange={onActivityChange}
      onSelect={async (proof, life) => { life.assertCurrent(); await onSelect(portalMediaSelection(proof, kind, caption).reference, life); }} />
  </>;
}
