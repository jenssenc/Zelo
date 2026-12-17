/** 普通只读双磅预览复用原接收行；不保存交接、不冻结数量，不产生操作收据。 */
import { z } from "zod";
import { HandoverAcceptedLine } from "../contracts";
import { TransportRevision } from "../../transport-resources/contracts";

export const PreviewHandoverWeighing = z.object({ expectedRevision: TransportRevision,
  lines: z.array(HandoverAcceptedLine).min(1).max(100) }).strict();
