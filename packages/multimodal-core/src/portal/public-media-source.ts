/** 匿名媒体的原发布／文件证明参加者。调用前宿主已核真实站点、tenant、Core grant／部署及数据版本。
 * 只在调用方原 Native 读取，不建身份、事务或文件地址；SDK上下文转换和FileContentReader运输由根接续。 */
import { z } from "zod";
import { MULTIMODAL_CORE_ID } from "../contracts";
import type { MultimodalRepository } from "../service";
import { multimodalNative, type MultimodalSqlTransaction } from "../postgres";
import { ATTACHMENT_BINDINGS, AttachmentProof } from "../attachments/contracts";
import type { createPortalAttachmentSources } from "../attachments/portal";
import { attachmentDenied, attachmentSnapshot, attachmentUnavailable } from "../attachments/shared";
import { PortalContentFields, PortalMedia, PortalReference } from "./contracts";
import type { PortalReadContext } from "./ports";
import type { PortalPublicService } from "./public";

const mediaMax = PortalContentFields.shape.media._def.maxLength?.value;
if (mediaMax === undefined) throw new Error("原门户媒体集合上限缺失");
// 数值合同复用PortalRevision；不沿旧client媒体的positive/coerce，也不在来源中接受HTTP数字串。
const requestSchema = PortalReference.extend({ index: z.number().int().min(0).max(mediaMax - 1) });
type Request = z.infer<typeof requestSchema>;
export interface PortalPublicMediaRead<Native extends MultimodalSqlTransaction> {
  native: Native;
  read: PortalReadContext & { store: MultimodalRepository; actor?: never };
}

export function createPortalPublicMediaSource<Native extends MultimodalSqlTransaction>(input: {
  publicContent: Pick<PortalPublicService, "currentIn">;
  currentMediaIn: ReturnType<typeof createPortalAttachmentSources<Native>>["currentMediaIn"];
}) {
  const { publicContent, currentMediaIn } = input;
  if (typeof publicContent?.currentIn !== "function" || typeof currentMediaIn !== "function")
    return attachmentUnavailable("原当前发布与原文件证明 currentMediaIn");

  async function readProofIn(context: PortalPublicMediaRead<Native>, request: Request) {
    const reference = requestSchema.parse(request), { native, read } = context, store = read.store;
    const current = () => {
      if (!native || typeof native !== "object" || "$transaction" in native
        || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function"
        || context.native !== native || context.read !== read || read.store !== store
        || "actor" in read || !read.tenantId || multimodalNative(store) !== native)
        return attachmentDenied("匿名媒体必须沿无actor的原租户仓储与同一Native");
    };
    const published = async () => {
      current();
      const value = await publicContent.currentIn(read, reference.id, "readable");
      current();
      if (value.content.tenantId !== read.tenantId || value.content.id !== reference.id
        || value.content.revision !== reference.revision || value.content.audience.kind !== "public"
        || value.content.state !== "published" || ["withdrawn", "deleted"].includes(value.current.availability))
        return attachmentDenied("原媒体内容不是本次准确的匿名可读发布版本");
      return value;
    };
    const before = await published(), media = PortalMedia.parse(before.content.media[reference.index]);
    const original = attachmentSnapshot(before.content);
    const proof = AttachmentProof.parse(await currentMediaIn({ native, read }, before.content, media));
    current();
    if (proof.fileId !== media.fileId || proof.version !== media.version)
      return attachmentDenied("原文件证明与发布媒体绑定不一致");
    const after = await published();
    if (attachmentSnapshot(after.content) !== original || attachmentSnapshot(after.content.media[reference.index]) !== attachmentSnapshot(media))
      return attachmentDenied("匿名媒体的原发布或绑定已变化");
    const finalProof = AttachmentProof.parse(await currentMediaIn({ native, read }, after.content, media));
    current();
    if (attachmentSnapshot(finalProof) !== attachmentSnapshot(proof) || attachmentSnapshot((await published()).content) !== original)
      return attachmentDenied("原匿名媒体文件或发布证明在返回前变化");
    return Object.freeze(finalProof);
  }

  return Object.freeze({
    coreId: MULTIMODAL_CORE_ID,
    bindings: Object.freeze([Object.freeze({ ...ATTACHMENT_BINDINGS.portal_content })]),
    /** 本源FileContentReader的snapshot参加者消费完整原proof，再按原文件服务核配置与字节。 */
    readProofIn,
    /** 根CorePublicMediaParticipant.resolvePublished转换受信SDK定位后调用；只返回SDK原两字段。 */
    async resolvePublishedIn(context: PortalPublicMediaRead<Native>, request: Request) {
      const proof = await readProofIn(context, request);
      // 原发布media.version与active文件proof.version已核相同；不拼复合修订或造哈希修订。
      return Object.freeze({ fileAssetId: proof.fileId, bindingRevision: proof.version });
    }
  });
}
