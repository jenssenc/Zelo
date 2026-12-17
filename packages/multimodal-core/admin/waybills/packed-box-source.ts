/** 从获权的同合同装箱记录取得箱号、箱型和货物行；不判断当前节点可领用量或承载能力。 */
import type { useCoreRequest } from "@rental-os/platform-admin/core";
import { Id } from "../../src/enterprise-contracts";
import { ContainerPage } from "../../src/handovers/containers/contracts";
import { WaybillCargoLine, type WaybillCargoLine as CargoLine } from "../../src/waybills/contracts";

type Scope = { tenantId: string; enterpriseId: string; orderId: string; offset: number; limit: number };
export type SelectedWaybillBox = { id: string; label: string; containerType: string | null };
type PackedWaybillBox = SelectedWaybillBox & { cargo: Set<string> };
export const packedBoxCargoKey = (lineId: string, unit: string) => `${lineId}:${unit}`;

export async function readPackedWaybillBoxes(request: ReturnType<typeof useCoreRequest>["request"], scope: Scope, signal?: AbortSignal) {
  const enterpriseId = Id.parse(scope.enterpriseId), orderId = Id.parse(scope.orderId);
  const page = ContainerPage.parse(await request(`/enterprises/${enterpriseId}/containers/records`,
    { signal, params: { kind: "binding", orderId, offset: scope.offset, limit: scope.limit } }));
  const boxes = new Map<string, PackedWaybillBox>(), conflicts = new Set<string>();
  for (const record of page.rows) {
    if (record.kind !== "binding" || record.value.tenantId !== scope.tenantId || record.value.orderId !== orderId
      || ![record.value.enterpriseId, record.value.operatorEnterpriseId, record.value.unpackingEnterpriseId].includes(enterpriseId))
      throw new Error("原装箱记录不属于当前合同与办理企业");
    const value = record.value;
    if (value.state !== "packed" || conflicts.has(value.containerId)) continue;
    const label = `${value.registry} ${value.identifier} · ${value.containerType}`, previous = boxes.get(value.containerId);
    const type = WaybillCargoLine.shape.containerType.safeParse(value.containerType);
    if (!type.success || previous && previous.label !== label) {
      boxes.delete(value.containerId); conflicts.add(value.containerId); continue;
    }
    const box = previous ?? { id: value.containerId, label, containerType: value.containerType, cargo: new Set<string>() };
    for (const line of value.cargo) box.cargo.add(packedBoxCargoKey(line.lineId, line.unit));
    boxes.set(box.id, box);
  }
  return { rows: [...boxes.values()], total: page.total };
}

export function packedWaybillCargoDraft({ containerIds, containerType, ...line }: CargoLine) {
  return { ...line, packedBoxes: containerIds.map(id => ({ id, containerType, label: `原已选箱 · ${id.slice(-8)}` })) };
}

export function packedWaybillCargoInput(draft: ReturnType<typeof packedWaybillCargoDraft>, original?: CargoLine) {
  const { packedBoxes = [], ...line } = draft, containerIds = packedBoxes.map(box => box.id);
  const containerType = packedBoxes.length ? packedBoxes[0].containerType : original && !original.containerIds.length ? original.containerType : null;
  if (containerIds.length && (!containerType || packedBoxes.some(box => box.containerType !== containerType)
    || new Set(containerIds).size !== containerIds.length)) throw new Error("同一货物行须选择互不重复的同箱型原箱");
  return { ...line, containerIds, containerType };
}
