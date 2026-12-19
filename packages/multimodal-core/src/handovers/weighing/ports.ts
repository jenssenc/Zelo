/** 双磅原件只消费原文件参加者；必须核本交接、位置、录入企业、阶段与ACL，并持有内容版本至Native提交。 */
import type { Handover } from "../contracts";
import type { HandoversContext } from "../ports";
import type { WeighingDocumentLocator, WeighingDocumentStatus } from "./contracts";

export interface HandoverWeighingDocuments {
  readIn(context: HandoversContext, handover: Handover, locator: WeighingDocumentLocator): Promise<WeighingDocumentStatus>;
}
