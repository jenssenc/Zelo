/** 保留宿主原授权和首次准备；派发后的再次准备只比较持久原请求。 */
import type { AutomationActionInvocation, AutomationAuthorityRequest } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { CarrierOutboundAuthority, CarrierOutboundContext } from "../carriers/outbound";
import { fail } from "../carriers/rules";

type Stage = "prepare" | "execute" | "read_original_result";
type DispatchStage = Exclude<Stage, "prepare">;
const authorityKey = ({ actor, actionKey, executionId, ruleId, ruleVersion, ruleHash, actionVersion, attempt }: AutomationAuthorityRequest) =>
  requestFingerprint({ actor, actionKey, executionId, ruleId, ruleVersion, ruleHash, actionVersion, attempt });

type PhaseAuthority<Native extends AutomationTransaction> = Pick<CarrierOutboundAuthority<Native>, "loadIn" | "withCurrentAuthority">;
export function createCarrierOriginalPhaseAuthority<Native extends AutomationTransaction>(options: {
  /** 已装配的业务权威，仍核首次准备、当前对象、字段、批准及执行或恢复读权。 */
  authority: PhaseAuthority<Native>;
  /** 已派发后只从同一 Native 读取原准备和 AsyncJob 证据。 */
  loadOriginalDispatchIn(native: Native, invocation: AutomationActionInvocation, stage: DispatchStage): Promise<CarrierOutboundContext>;
}): PhaseAuthority<Native> {
  const withAuthority = options.authority.withCurrentAuthority.bind(options.authority);
  const loadAuthorized = options.authority.loadIn.bind(options.authority), loadFixed = options.loadOriginalDispatchIn.bind(options);
  const frames = new WeakMap<Native, { stage: Stage; key: string; assert(): void }>();
  return {
    withCurrentAuthority(request, stage, work) {
      const key = authorityKey(request), requestHash = requestFingerprint(request);
      return withAuthority(request, stage, async native => {
        if (!native || "$transaction" in native || frames.has(native)) return fail("denied", "承运加载须加入本次原授权 Native");
        const query = native.$queryRaw, execute = native.$executeRaw;
        const frame = { key, stage, assert() {
          if (frames.get(native) !== frame || "$transaction" in native || requestFingerprint(request) !== requestHash
            || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute)
            return fail("denied", "承运加载离开了原操作或原事务");
        } };
        frames.set(native, frame);
        try { frame.assert(); const result = await work(native); frame.assert(); return result; }
        finally { frames.delete(native); }
      });
    },
    async loadIn(native, invocation, purpose) {
      const frame = frames.get(native);
      if (!frame || frame.key !== authorityKey(invocation)) return fail("denied", "承运加载缺少本次原阶段授权");
      const { stage } = frame;
      // 引擎派发后在 execute 回调内再次调用 prepare；此时必须沿原执行授权复核。
      if (stage !== purpose && !(stage === "execute" && purpose === "prepare"))
        return fail("denied", "不同阶段的承运权限不能互换");
      const invocationHash = requestFingerprint(invocation);
      const assert = () => {
        frame.assert();
        if (requestFingerprint(invocation) !== invocationHash) return fail("denied", "承运执行调用在核对中变化");
      };
      assert();
      const authorized = await loadAuthorized(native, invocation, stage);
      assert();
      if (authorized.executionId !== invocation.executionId || authorized.actionKey !== invocation.actionKey
        || authorized.connection.tenantId !== invocation.actor.tenantId)
        return fail("denied", "宿主授权与本次执行不符");
      if (stage === "prepare") return authorized;
      const pin = requestFingerprint(authorized), fixed = await loadFixed(native, invocation, stage);
      assert();
      if (requestFingerprint(authorized) !== pin || requestFingerprint(fixed) !== pin)
        return fail("state_conflict", "当前授权与原派发的目标、消息或批准不符");
      return fixed;
    }
  };
}
