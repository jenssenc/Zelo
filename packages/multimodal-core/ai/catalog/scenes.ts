/** 显式场景仅交原场景发布消费者；导入不写AiTaskPlanPolicy或启动模型。 */
import { EVENT_SCENES } from "../event-consumers/contracts";
import { deepFreeze, type OwnerCode } from "./contracts";
export interface BusinessScene {
  code: string; version: "1"; title: string; ownerCodes: readonly OwnerCode[];
  audiences: readonly ("operator" | "client")[]; templateCodes: readonly string[]; variants: readonly string[];
  trigger: "human_goal" | "original_event";
  allowedEffects: readonly ("none" | "draft" | "approved_business")[];
  multiAgent: "not_connected"; automationExecution: false;
}
export const MULTIMODAL_BUSINESS_SCENES: readonly BusinessScene[] = deepFreeze([
  { code: "multimodal.shipper", version: "1", title: "货主发货、订单与售后", ownerCodes: ["multimodal.agent.shipper"], audiences: ["client"],
    templateCodes: ["multimodal.template.shipper"], variants: ["simple", "shipment", "policy", "aftersales"], trigger: "human_goal",
    allowedEffects: ["none", "draft", "approved_business"], multiAgent: "not_connected", automationExecution: false },
  { code: "multimodal.carrier", version: "1", title: "本企业询价到派单及履约", ownerCodes: ["multimodal.agent.carrier"], audiences: ["operator"],
    templateCodes: ["multimodal.template.carrier"], variants: ["simple", "inquiry_dispatch", "finance", "fulfillment_finance"], trigger: "human_goal",
    allowedEffects: ["none", "draft", "approved_business"], multiAgent: "not_connected", automationExecution: false },
  { code: "multimodal.regulator", version: "1", title: "监管问数、来源与事项复核", ownerCodes: ["multimodal.agent.regulator"], audiences: ["operator"],
    templateCodes: ["multimodal.template.regulator"], variants: ["simple", "statistics", "finance"], trigger: "human_goal",
    allowedEffects: ["none", "draft", "approved_business"], multiAgent: "not_connected", automationExecution: false },
  { code: "multimodal.operator", version: "1", title: "运营业务查看与问题治理", ownerCodes: ["multimodal.agent.operator"], audiences: ["operator"],
    templateCodes: ["multimodal.template.operator"], variants: ["simple", "governance", "fulfillment", "finance"], trigger: "human_goal",
    allowedEffects: ["none", "draft", "approved_business"], multiAgent: "not_connected", automationExecution: false },
  ...Object.entries(EVENT_SCENES).map(([kind, scene]): BusinessScene => {
    const ownerCodes: OwnerCode[] = kind === "governance" ? ["multimodal.agent.carrier", "multimodal.agent.operator"] : [scene.owner];
    return { code: scene.code, version: scene.version, title: scene.title, ownerCodes,
      audiences: kind === "quote" ? ["client"] : ["operator"], templateCodes: ownerCodes.map(owner => owner.replace(".agent.", ".template.")),
      variants: ["simple"], trigger: "original_event", allowedEffects: ["none"], multiAgent: "not_connected", automationExecution: false };
  })
]);
export function businessScene(code: string, version = "1") {
  return MULTIMODAL_BUSINESS_SCENES.find(value => value.code === code && value.version === version);
}
