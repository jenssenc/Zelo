/** 工作台只检索原客户存储中待核的操作。逐条复核原收据权限，读结果仍交同一 ClientView。 */
import { createContext, useContext, useEffect, useId, useState } from "react";
import { clientScopeKey, type ClientOperationReference, type ClientOperationStore, type ClientView } from "@rental-os/platform-client-contracts";
import { Button } from "@/registry/components/button/button";

export const PendingSource = createContext<Pick<ClientOperationStore, "read"> | null>(null);
type Entry = { reference: ClientOperationReference; page: string; action: string };
type Result = { allowed: Entry[]; incomplete: boolean };
const same = (a: ClientOperationReference, b: ClientOperationReference) =>
  a.operationKey === b.operationKey && a.coreId === b.coreId && a.routeId === b.routeId && a.actionId === b.actionId && a.targetId === b.targetId;

export function PendingOperations({ view }: { view: ClientView }) {
  const source = useContext(PendingSource);
  const [attempt, refresh] = useState(0);
  const [result, publish] = useState<Result>();
  const slot = "shipper-originals:" + useId();
  const { generation, session, busy, sessionBusy } = view.getSnapshot();
  const owner = session.status === "authenticated" && session.scope.principal.audience === "client" ? clientScopeKey(session.scope) : undefined;
  useEffect(() => {
    publish(undefined);
    if (!source || !owner || !attempt || sessionBusy) return;
    let active = true;
    const current = () => {
      const state = view.getSnapshot();
      return active && generation === state.generation && !state.sessionBusy && state.session.status === "authenticated"
        && clientScopeKey(state.session.scope) === owner;
    };
    const stop = view.subscribe(() => {
      if (!current()) { active = false; view.runtime.cancel(slot); publish(undefined); }
    });
    async function check(store: Pick<ClientOperationStore, "read">) {
      const entries = await store.read(view.runtime.scope());
      const allowed: Entry[] = [];
      let incomplete = false;
      for (const reference of entries) {
        if (!current()) return;
        if (reference.coreId !== "multimodal") continue;
        const route = view.runtime.routes.find(row => row.id === reference.routeId);
        const action = route?.actions?.find(item => item.id === reference.actionId);
        if (!route || !action || !reference.operationKey || !reference.targetId) { incomplete = true; continue; }
        try {
          // 本地定位不证明该人仍可查看。原业务复权前后，均须为同一身份、同一原号。
          const retained = await view.runtime.withAccess(route.id, "original_receipt", slot, async (scope, life) => {
            const stored = await store.read(scope);
            life.assertCurrent();
            return stored.some(item => same(item, reference));
          }, action.id, { reference });
          if (retained) allowed.push({ reference, page: route.label["zh-CN"], action: action.label["zh-CN"] });
        } catch { incomplete = true; }
      }
      if (current()) publish({ allowed, incomplete });
    }
    void check(source).catch(() => { if (current()) publish({ allowed: [], incomplete: true }); });
    return () => { active = false; stop(); view.runtime.cancel(slot); };
  }, [source, owner, attempt, sessionBusy, slot, generation, view]);

  if (!source || !owner || sessionBusy) return null;
  const loading = Boolean(attempt && !result);
  return <section className="mm-ws-pending-card" aria-label="跨页核对原操作">
    <div className="mm-ws-line-card-head" style={{ flexWrap:"wrap" }}>
      <strong>提交后没有收到结果？</strong>
      <Button type="button" size="sm" variant="secondary" loading={loading} disabled={busy || loading}
        onClick={() => refresh(n => n + 1)}>查看本机待核操作</Button>
    </div>
    <p role="status">{result?.incomplete ? "部分原操作当前无法核对，请确认所选身份、权限与网络后再查。"
      : result && !result.allowed.length ? "当前身份在这台设备上没有待核操作。具体结果请查原业务记录。"
      : "在当前身份下核对原操作号。查询不会再次提交业务。"}</p>
    {result?.allowed.map(({ reference, page, action }) => <div key={reference.operationKey} className="mm-ws-pending-row">
      <div style={{ minWidth:0, overflowWrap:"anywhere" }}>
        <strong>{page} · {action}</strong>
        <div className="mm-tabular">操作号 {reference.operationKey}</div>
      </div>
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={async () => {
        const now = view.getSnapshot();
        if (now.generation !== generation || now.busy || now.sessionBusy || now.session.status !== "authenticated"
          || clientScopeKey(now.session.scope) !== owner) return;
        await view.readReceipt(reference);
        if (view.getSnapshot().generation === generation) refresh(n => n + 1);
      }}>读取原结果</Button>
    </div>)}
  </section>;
}
