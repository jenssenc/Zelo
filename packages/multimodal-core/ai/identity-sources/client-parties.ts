/** 普通客户来源与T02共享本人关系查询；不创建主体、推断同名绑定或授予订单写权。 */
import { MultimodalError } from "../../src/contracts";
import type { MultimodalSqlTransaction } from "../../src/postgres";
import { PartyResolveInput } from "../common/contracts";
import type { CommonToolCall } from "../common/ports";
import { denied, same, withIdentityReadScopeIn, type IdentitySourceBinding } from "./boundary";
import { readClientParties } from "./client-postgres";

export async function withClientPartySourceIn<Tx extends MultimodalSqlTransaction, T>(input: IdentitySourceBinding<Tx>,
  work: (source: { resolve(raw: unknown): ReturnType<typeof readClientParties>; clientParties: NonNullable<CommonToolCall["clientParties"]> }) => Promise<T>): Promise<T> {
  if (input.principal.audience !== "client") denied("本人客户主体来源仅接受原client身份");
  return withIdentityReadScopeIn(input, async scope => {
    const resolve = (raw: unknown) => {
      const query = PartyResolveInput.parse(raw);
      if (query.identity.kind === "id" && query.offset !== 0) throw new MultimodalError("state_conflict", "原标识查询不接受分页偏移");
      if (query.kind === "carrier") denied("当前客户关系没有私有合作承运商目录投影，请使用原获权业务记录");
      return scope.read("orders:self", async access => {
        if (!access.orderPermissions.includes("orders:self") || access.globalRead || access.supervisionRead || access.operationsRead) denied();
        const before = await readClientParties(scope.native, scope.principal, query);
        // READ COMMITTED下复读相同有限页和COUNT，撤权/改名/来源版本变化不返回先前候选。
        const after = await readClientParties(scope.native, scope.principal, query);
        if (!same(before, after)) throw new MultimodalError("revision_conflict", "当前客户主体或成员关系已变化，请重新读取");
        return after;
      });
    };
    return work({ resolve, clientParties: { resolveIn: (call, query) => scope.tool(call, () => resolve(query)) } });
  });
}
