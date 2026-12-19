/** 原execution的薄入口；登记与撤销同Native提交，读取不创建服务主体或修改公共连接。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { multimodalNative } from "../../../postgres";
import { fail } from "../../carriers/rules";
import type { CarrierSourceNative } from "../../carrier-sources/ports";
import type { CarrierConnectionScopeServicesContext } from "./ports";
import { createCarrierConnectionScopeManagement, createCarrierWebhookConnectionScopeSource } from "./service";

export function createCarrierConnectionScopeServices<Native extends CarrierSourceNative>(options: CarrierConnectionScopeServicesContext<Native>) {
  const run = <T>(principal: CorePrincipal, purpose: "business" | "original_receipt", write: boolean,
    startsNewBusiness: boolean, work: (management: ReturnType<typeof createCarrierConnectionScopeManagement<Native>>, native: Native) => Promise<T>) => {
    const who = requestFingerprint(principal);
    return options.execution.run({ principal, permission: "carrier-integrations:manage", purpose, write, startsNewBusiness }, async (store, access) => {
      const originalAccess = requestFingerprint(access), native = await options.nativeIn(store, access, principal);
      const assert = () => {
        if ("$transaction" in native || !Object.is(multimodalNative(store), native) || requestFingerprint(principal) !== who
          || requestFingerprint(access) !== originalAccess) return fail("denied", "企业范围服务离开原执行上下文");
      };
      assert();
      const management = createCarrierConnectionScopeManagement({ ...options, async contextIn(value, person) {
        assert();
        if (value !== native || requestFingerprint(person) !== who) return fail("denied", "企业范围复权离开原执行主体");
        const context = await options.contextIn(value, person);
        assert();
        if (context.store !== store || context.native !== native || requestFingerprint(context.access) !== originalAccess)
          return fail("denied", "企业范围复权须消费同一原仓储与权限来源");
        return context;
      } });
      const result = await work(management, native);
      assert();
      return result;
    });
  };
  return {
    carrierConnectionScopes: {
      read: (principal: CorePrincipal, input: unknown) => run(principal, "original_receipt", false, false, (service, native) => service.readIn(native, input)),
      prepare: (principal: CorePrincipal, input: unknown) => run(principal, "business", false, false, (service, native) => service.prepareIn(native, input)),
      confirm: (principal: CorePrincipal, input: unknown) => run(principal, "business", true, true, (service, native) => service.mutateIn(native, "confirm", input, true)),
      revoke: (principal: CorePrincipal, input: unknown) => run(principal, "original_receipt", true, false, (service, native) => service.mutateIn(native, "revoke", input, true)),
      original: (principal: CorePrincipal, operationId: string) => run(principal, "original_receipt", false, false, (service, native) => service.originalIn(native, operationId))
    },
    connectionScopes: createCarrierWebhookConnectionScopeSource<Native>()
  };
}
export type CarrierConnectionScopeServices<Native extends CarrierSourceNative> = ReturnType<typeof createCarrierConnectionScopeServices<Native>>;
