/** 核对页和同 Core 原业务页之间的一次交接。路由只携带随机索引，引用留在本人目录的
 * 生命周期内。到达两端都须经原读口复权，不能用交接恢复执行或认定结果。 */
import { createContext, useContext, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router-dom";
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
  operationId?: string;
};
const TransferSlot = createContext<RefObject<Transfer | undefined> | null>(null);

export function AgentPreparationNavigation({ children }: { children: ReactNode }) {
  const slot = useRef<Transfer | undefined>(undefined);
  const directory = useAgentCapabilityDirectory();
  useLayoutEffect(() => {
    if (slot.current && !directory.matchesPageScope(slot.current.skill, slot.current.pageId)) slot.current = undefined;
  }, [directory]);
  return <TransferSlot.Provider value={slot}>{children}</TransferSlot.Provider>;
}

export function usePreparationPage(skill: AgentCapabilityPreset) {
  const slot = useContext(TransferSlot), directory = useAgentCapabilityDirectory();
  const location = useLocation(), navigate = useNavigate();
  const transfer = slot?.current;
  const returned = transfer && transfer.skill === skill && transfer.key === location.state?.preparationReturn
    && directory.matchesPageScope(skill, transfer.pageId)
    ? { reference: transfer.reference, operationId: transfer.operationId } : undefined;
  useLayoutEffect(() => {
    // 核对页接收一次后由原技能草稿持有定位。后退或清空不能重新带入旧引用。
    if (returned && slot && slot.current === transfer) slot.current = undefined;
  }, [slot, transfer, returned]);
  return { returned, open(pageId: string, path: string, reference: unknown) {
    if (!slot || document.hidden || !directory.matchesPageScope(skill, pageId)) return;
    const key = crypto.randomUUID();
    slot.current = { key, skill, pageId, path, reference: structuredClone(reference) };
    navigate(path, { state: { preparationOrigin: key } });
  } };
}

export function useAgentPreparationReturn() {
  const slot = useContext(TransferSlot), directory = useAgentCapabilityDirectory();
  const host = useCorePageHost(), location = useLocation(), navigate = useNavigate();
  const source = slot?.current;
  if (!source || !slot || source.key !== location.state?.preparationOrigin || source.skill.coreId !== host.page.coreId
    || source.pageId !== host.page.definition.id || !source.skill.configuration) return;
  const current = () => source === slot.current && directory.matchesPageScope(source.skill, source.pageId)
    && source.path === coreWorkLocation(source.skill, { coreId: host.page.coreId, pageId: source.pageId, params: host.params },
      host.pages, page => host.canAccess(page.coreId, page.definition.permissions));
  if (!current()) return;
  return { presetId: source.skill.id, configuration: source.skill.configuration, reference: source.reference,
    back(operationId?: string, reference: unknown = source.reference) {
      if (document.hidden || !current()) return;
      const key = crypto.randomUUID();
      slot.current = { ...source, key, operationId, reference: structuredClone(reference) };
      navigate(agentCapabilityPath(source.skill), { replace: true, state: { preparationReturn: key } });
    } };
}
