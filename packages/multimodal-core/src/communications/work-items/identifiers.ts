/** 服务端沿原指纹生成稳定业务意图与分析摘要；浏览器合同不加载Node密码学或业务来源。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { EVENT_SCENES, EventWorkItem, type EventInput } from "./contracts";

export function eventWorkItem(value: EventInput): EventWorkItem {
  // 同一业务对象/修订/企业意图不按接收人员或重复事件换键。
  const key = `mm24:${requestFingerprint({ format: "multimodal-event-intent-1", tenantId: value.tenantId,
    enterpriseId: value.enterpriseId, scenario: value.scenario, target: value.target, intent: value.intent })}`;
  return EventWorkItem.parse({ ...value, key, title: EVENT_SCENES[value.scenario].title, businessExecution: false });
}

export function eventInputHash(item: EventWorkItem) {
  return requestFingerprint({ format: "multimodal-event-input-1", scene: EVENT_SCENES[item.scenario], tenantId: item.tenantId,
    origin: item.origin, source: item.source, enterpriseId: item.enterpriseId, audience: item.audience, target: item.target, intent: item.intent });
}
