/** 原始承运单据据实登记并逐运单分配；内部编号不冒充铁路、水路或航空正式签发。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal } from "../billing/decimal";
import { planConflict, positive, sumQuantity } from "../transport-plans/rules";
import { RegisterCarrierDocument, type CarrierDocument } from "./contracts";
import { WaybillsWorkflow } from "./context";

export class WaybillDocuments {
  constructor(readonly workflow: WaybillsWorkflow) {}
  register(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = RegisterCarrierDocument.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:execute", "register_document", null, command, false, async context => {
      if (Date.parse(command.issuedAt) > workflow.clock().getTime() || new Set(command.allocations.map(value => value.waybillId)).size !== command.allocations.length) planConflict("原单签发时间或分配运单重复");
      const types = { road: ["road_original", "related"], rail: ["rail_original", "related"], water: ["water_original", "related"], air: ["air_master", "air_house", "related"] };
      if (!types[command.mode].includes(command.documentType)) planConflict("原承运单据类型与运输方式不符");
      for (const allocation of command.allocations) {
        const bill = await workflow.get(context, "waybill", allocation.waybillId);
        if (bill.operatorEnterpriseId !== enterpriseId || bill.mode !== command.mode || ["draft", "deleted"].includes(bill.state)) planConflict("原承运单据只能关联本方已办理的真实运单");
        if (new Set(allocation.cargo.map(value => value.lineId)).size !== allocation.cargo.length) planConflict("同一外部单据分配不能重复货物行");
        for (const cargo of allocation.cargo) {
          positive(cargo.quantity, cargo.unit); const original = bill.cargo.find(value => value.lineId === cargo.lineId && value.unit === cargo.unit);
          if (!original || compare(decimal(cargo.quantity), decimal(original.quantity)) > 0) planConflict("原单分配量超出本内部运单承运量");
        }
      }
      if (command.documentType === "air_house") {
        const parent = command.parentDocumentId ? await workflow.get(context, "document", command.parentDocumentId) : undefined;
        if (!parent || parent.operatorEnterpriseId !== enterpriseId || parent.documentType !== "air_master") planConflict("航空分单须关联本方真实主单");
        const siblings = await context.store.waybills.documents({ parentDocumentId: parent.id });
        for (const allocation of command.allocations) {
          const original = parent.allocations.find(value => value.waybillId === allocation.waybillId);
          if (!original) planConflict("分航空单不能关联原主单之外的运单");
          for (const cargo of allocation.cargo) {
            const limit = original.cargo.find(value => value.lineId === cargo.lineId && value.unit === cargo.unit);
            const used = sumQuantity(siblings.flatMap(value => value.allocations).filter(value => value.waybillId === allocation.waybillId)
              .flatMap(value => value.cargo).filter(value => value.lineId === cargo.lineId && value.unit === cargo.unit), value => value.quantity);
            if (!limit || compare(add(used, decimal(cargo.quantity)), decimal(limit.quantity)) > 0) planConflict("各航空分单累计分配超过原主单对应货物量");
          }
        }
      } else if (command.parentDocumentId !== null) planConflict("仅航空分单关联主单");
      const { operationId: _operation, ...fields } = command;
      const value: CarrierDocument = { ...fields, ...workflow.stamp(context, enterpriseId), operatorEnterpriseId: enterpriseId, state: "recorded", externalConnection: "not_connected" };
      await context.store.waybills.save({ kind: "document", value }, 0); return workflow.result(context, enterpriseId, command.operationId, "register_document", [{ kind: "document", value }]);
    });
  }
}
