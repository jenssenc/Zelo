/** 核对页和同 Core 原业务页之间的一次交接。路由只携带随机索引，引用留在本人目录的
 * 生命周期内。到达两端都须经原读口复权，不能用交接恢复执行或认定结果。 */
import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { WorkspaceHeaderActiveContext } from "../components/workspace/WorkspaceHeaderContext";
import { agentCapabilityPath, type AgentCapabilityPreset } from "../features/workbench/agent-capabilities";
import { useAgentCapabilityDirectory } from "../features/workbench/agent-capability-context";
import { useCorePageHost } from "./CorePage";
import { coreWorkLocation } from "./work-sources";

type Transfer = {
  key: string;
  skill: AgentCapabilityPreset;
  pageId: string;
  path: string;
  reference: unknown;
  returning?: { key: string; operationId?: string; reference: unknown };
};
const TransferSlot = createContext<RefObject<Transfer | undefined> | null>(null);

// A retained or revisited page can have the same URL. Only the live visit
// may complete a navigation, including after an asynchronous original read.
function usePreparationVisit() {
  const location = useLocation(), active = useContext(WorkspaceHeaderActiveContext);
  const visit = useMemo(() => ({}), [location.key, active]);
  const live = useRef<object | undefined>(visit);
  useLayoutEffect(() => {
    live.current = visit;
    return () => { live.current = undefined; };
  }, [visit]);
  return { location, current: () => active && live.current === visit && !document.hidden
    && (window.history.state?.key ?? "default") === location.key && window.location.pathname === location.pathname
    && window.location.search === location.search && window.location.hash === location.hash };
}

export function AgentPreparationNavigation({ children }: { children: ReactNode }) {
  const slot = useRef<Transfer | undefined>(undefined);
  const directory = useAgentCapabilityDirectory(), location = useLocation();
  useLayoutEffect(() => {
    const source = slot.current;
    if (!source) return;
    const outbound = source.key === location.state?.preparationOrigin && source.path === location.pathname;
    const inbound = source.returning && source.returning.key === location.state?.preparationReturn;
    if (!outbound && !inbound) slot.current = undefined;
  }, [location.key]);
  useLayoutEffect(() => {
    if (slot.current && !directory.matchesPageScope(slot.current.skill, slot.current.pageId)) slot.current = undefined;
  }, [directory]);
  return <TransferSlot.Provider value={slot}>{children}</TransferSlot.Provider>;
}

export function usePreparationPage(skill: AgentCapabilityPreset) {
  const slot = useContext(TransferSlot), directory = useAgentCapabilityDirectory();
  const { location, current } = usePreparationVisit(), navigate = useNavigate();
  const transfer = slot?.current;
  const returned = transfer?.returning && transfer.skill === skill && transfer.returning.key === location.state?.preparationReturn
    && directory.matchesPageScope(skill, transfer.pageId)
    ? { reference: transfer.returning.reference, operationId: transfer.returning.operationId } : undefined;
  useLayoutEffect(() => {
    // 核对页接收一次后由原技能草稿持有定位。后退或清空不能重新带入旧引用。
    if (returned && slot && slot.current === transfer) slot.current = undefined;
  }, [slot, transfer, returned]);
  return { returned, current, open(pageId: string, path: string, reference: unknown) {
    if (!slot || !current() || !directory.matchesPageScope(skill, pageId)) return;
    const key = crypto.randomUUID();
    slot.current = { key, skill, pageId, path, reference: structuredClone(reference) };
    navigate(path, { state: { preparationOrigin: key } });
  } };
}

export function useAgentPreparationReturn() {
  const slot = useContext(TransferSlot), directory = useAgentCapabilityDirectory();
  const host = useCorePageHost(), visit = usePreparationVisit(), navigate = useNavigate();
  const source = slot?.current;
  if (!source || !slot || source.key !== visit.location.state?.preparationOrigin || source.path !== visit.location.pathname
    || source.skill.coreId !== host.page.coreId
    || source.pageId !== host.page.definition.id || !source.skill.configuration) return;
  const current = () => source === slot.current && directory.matchesPageScope(source.skill, source.pageId)
    && source.path === coreWorkLocation(source.skill, { coreId: host.page.coreId, pageId: source.pageId, params: host.params },
      host.pages, page => host.canAccess(page.coreId, page.definition.permissions));
  if (!current()) return;
  return { presetId: source.skill.id, configuration: source.skill.configuration, reference: source.reference,
    back(operationId?: string, reference: unknown = source.reference) {
      if (!visit.current() || !current()) return;
      const key = crypto.randomUUID();
      // A form can block the navigation. Keep the original key usable until
      // the destination actually accepts this single-use return.
      source.returning = { key, operationId, reference: structuredClone(reference) };
      navigate(agentCapabilityPath(source.skill), { replace: true, state: { preparationReturn: key } });
    } };
}
