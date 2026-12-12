/** 仅提取正式票据客户端已解码的匹配定位；不复制金额、依据或权限判定。 */
import { z } from "zod";

const Id = z.string().uuid();
export const InvoiceMatchedBusiness = z.object({ kind: z.enum(["transport", "service"]), id: Id });
export const InvoiceMatchingReference = z.object({ id: Id, revision: z.number().int().positive(), sourceUpdatedAt: z.string().datetime().nullable(),
  allocations: z.array(z.object({ chargeId: Id, business: InvoiceMatchedBusiness })) });
