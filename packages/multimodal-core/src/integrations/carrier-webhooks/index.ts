/** 将事件读取与既有multimodal服务权威显式合成；根只登记组合后的一份Core authority。 */
import type { CoreServiceIdentityAuthority } from "@rental-os/core-contracts/service-identities";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import { CARRIER_WEBHOOK_OPERATION } from "./contracts";
import { createCarrierWebhookConnector } from "./connector";
import { createCarrierWebhookSource } from "./source";
import type { CarrierWebhookOptions } from "./ports";
// 同名其他版本仍由父权威承担，本参加者只接静态登记的版本。
const handlesEvent = (value: { operation: string; version: number }) => value.operation === CARRIER_WEBHOOK_OPERATION.id
  && value.version === CARRIER_WEBHOOK_OPERATION.version;
export type { CarrierWebhookOptions, CarrierWebhookContext } from "./ports";
export { CARRIER_WEBHOOK_CONNECTOR_ID, CARRIER_WEBHOOK_SUBSCRIPTION, CARRIER_WEBHOOK_OPERATION } from "./contracts";
export function createCarrierWebhooks<Native extends CarrierSourceNative>(options: CarrierWebhookOptions<Native>) {
  const source = createCarrierWebhookSource(options), connector = createCarrierWebhookConnector(source);
  const combined = new WeakMap<CoreServiceIdentityAuthority<Native>, CoreServiceIdentityAuthority<Native>>();
  return { connector,
    composeAuthority(parent: CoreServiceIdentityAuthority<Native>): CoreServiceIdentityAuthority<Native> {
      const existing = combined.get(parent); if (existing) return existing;
      const operations = parent.operations.map(value => ({ ...value, fields: [...value.fields] }));
      if (parent.coreId !== "multimodal" || operations.length >= 100 || new Set(operations.map(value => `${value.id}:${value.version}`)).size !== operations.length
        || operations.some(value => value.id === CARRIER_WEBHOOK_OPERATION.id && value.version === 1)) return fail("state_conflict", "父服务权威与委托事件登记冲突");
      const grant = parent.assertGrant.bind(parent), current = parent.assertCurrent.bind(parent);
      const registered = Object.freeze([...operations, CARRIER_WEBHOOK_OPERATION].map(value => Object.freeze({ ...value, fields: Object.freeze([...value.fields]) })));
      const authority: CoreServiceIdentityAuthority<Native> = { coreId: "multimodal", operations: registered,
        assertGrant: (native, input) => handlesEvent(input.scope) ? source.assertGrant(native, input) : grant(native, input),
        assertCurrent: (native, principal, scope, target) => handlesEvent(scope) || handlesEvent(target)
          ? source.assertCurrent(native, principal, scope, target) : current(native, principal, scope, target) };
      combined.set(parent, authority); return authority;
    } };
}
