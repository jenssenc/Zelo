/** 原需求地址基础合同；供地址簿快照和订单共同引用，避免两领域schema初始化循环。 */
import { z } from "zod";
import { TransportReference } from "../transport-resources/contracts";
const title = z.string().trim().min(1).max(160);
export const DemandAddress = z.object({ region: title, address: z.string().trim().min(1).max(500), contactName: title,
  contactPhone: z.string().trim().min(5).max(40), node: TransportReference.nullable() }).strict();
