/** 保留原execution的当前仓储/权限及同一Native供人工范围服务使用；上下文只在本次调用内存在。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { multimodalNative } from "../postgres";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../service";
import type { CarrierSourceNative } from "../integrations/carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../integrations/carrier-webhook-management/ports";
import { createCarrierConnectionScopeManagement } from "../integrations/carrier-webhook-management/connection-scopes/service";
import { createCarrierConnectionScopeServices } from "../integrations/carrier-webhook-management/connection-scopes/services";
import type { CarrierConnectionScopeOptions } from "../integrations/carrier-webhook-management/connection-scopes/ports";
import type { CarrierConnectionScopeReceipt } from "../integrations/carrier-webhook-management/connection-scopes/contracts";

export type CarrierConnectionScopeApi = ReturnType<typeof createCarrierConnectionScopeServices>["carrierConnectionScopes"];
export interface CarrierConnectionScopeAssemblyHost<Native extends CarrierSourceNative>
  extends Pick<CarrierConnectionScopeOptions<Native>, "principals" | "authentication" | "auditIn"> {
  /** 宿主只能返回本次原execution已登记的Native，不创建客户端或另一仓储。 */
  nativeForStore(store: MultimodalRepository): Native;
}
interface CurrentFrame<Native extends CarrierSourceNative> {
  context: CarrierWebhookOperatorContext<Native>;
  principalHash: string;
  accessHash: string;
  revalidate: NonNullable<MultimodalAccess["revalidate"]>;
  query: Native["$queryRaw"];
  execute: Native["$executeRaw"];
}
export function createCarrierConnectionScopeAssembly<Native extends CarrierSourceNative>(input: CarrierConnectionScopeAssemblyHost<Native>
  & { execution: MultimodalExecution }) {
  const frames = new WeakMap<Native, CurrentFrame<Native>>();
  const frameIn = (native: Native, principal: CorePrincipal) => {
    const frame = frames.get(native);
    if (!frame || "$transaction" in native || frame.query !== native.$queryRaw || frame.execute !== native.$executeRaw
      || requestFingerprint(principal) !== frame.principalHash || requestFingerprint(frame.context.principal) !== frame.principalHash
      || requestFingerprint(frame.context.access) !== frame.accessHash || frame.context.access.revalidate !== frame.revalidate
      || !Object.is(multimodalNative(frame.context.store), native))
      throw new MultimodalError("denied", "企业范围服务缺少本次原执行上下文");
    return frame;
  };
  const withFrame = async <T>(store: MultimodalRepository, access: MultimodalAccess, principal: CorePrincipal,
    work: (native: Native) => Promise<T>): Promise<T> => {
    const native = input.nativeForStore(store);
    if (!Object.is(multimodalNative(store), native) || "$transaction" in native || frames.has(native) || typeof access.revalidate !== "function"
      || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId)
      throw new MultimodalError("denied", "企业范围调用须保持唯一原仓储、主体与Native");
    const frame: CurrentFrame<Native> = { context: { native, tenantId: access.tenantId, store, access, principal },
      principalHash: requestFingerprint(principal), accessHash: requestFingerprint(access), revalidate: access.revalidate,
      query: native.$queryRaw, execute: native.$executeRaw };
    frames.set(native, frame);
    try {
      frameIn(native, principal);
      const result = await work(native);
      frameIn(native, principal);
      return result;
    } finally { frames.delete(native); }
  };
  const options: CarrierConnectionScopeOptions<Native> = { principals: input.principals,
    authentication: { async findUserByIdInPostgresTransaction(id, native) {
      // 公共身份端口只声明Auth事务；读取前先从本次已登记Native确认真实人类，不能借其他事务或owner。
      const frame = frames.get(native as Native);
      if (!frame || id !== frame.context.principal.subjectId)
        throw new MultimodalError("denied", "企业范围身份读取离开本次原人工主体");
      frameIn(frame.context.native, frame.context.principal);
      const user = await input.authentication.findUserByIdInPostgresTransaction(id, native);
      frameIn(frame.context.native, frame.context.principal);
      return user;
    } },
    async contextIn(native, principal) {
      const frame = frameIn(native, principal);
      await frame.revalidate.call(frame.context.access);
      frameIn(native, principal);
      return frame.context;
    }, async auditIn(native, receipt) {
      const frame = frames.get(native);
      if (!frame || receipt.tenantId !== frame.context.tenantId || receipt.actorId !== frame.context.access.userId)
        throw new MultimodalError("denied", "企业范围审计离开原操作主体");
      frameIn(native, frame.context.principal);
      await input.auditIn(native, receipt);
      frameIn(native, frame.context.principal);
    } };
  const execution: MultimodalExecution = { run(request, work) {
    return input.execution.run(request, (store, access) => withFrame(store, access, request.principal, () => work(store, access)));
  } };
  const services = createCarrierConnectionScopeServices({ ...options, execution,
    async nativeIn(store, access, principal) {
      const native = input.nativeForStore(store), frame = frameIn(native, principal);
      if (frame.context.store !== store || frame.context.access !== access)
        throw new MultimodalError("denied", "企业范围读取必须使用本次原仓储及权限投影");
      return native;
    } });
  const originals = createCarrierConnectionScopeManagement(options);
  return { ...services,
    /** 通用原号入口已在原execution内，复用同一Native读取，不再开启一次业务或事务。 */
    receiptIn(context: { store: MultimodalRepository; access: MultimodalAccess; principal: CorePrincipal }, receipt: CarrierConnectionScopeReceipt) {
      return withFrame(context.store, context.access, context.principal, async native => {
        const original = await originals.originalIn(native, receipt.operationId);
        if (original.status !== "recorded" || requestFingerprint(original.receipt) !== requestFingerprint(receipt))
          throw new MultimodalError("state_conflict", "企业范围根原号与独立原收据不一致");
        return original.receipt;
      });
    }
  };
}
