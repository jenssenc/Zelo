/** 公共客户表单的纯输入转换；行号仅映射本次已展示原批次，不推断实收量、签署或计量证据。 */
import { z } from "zod";
import { OriginReturnActual } from "./origin-return-contracts";
import { ClientError, type ClientPageRequest } from "@rental-os/platform-client-contracts";
import { Id, PlatformId } from "../enterprise-contracts";
import { DeliveryActualLine, DeliveryBoxTransfer, DeliveryPreparationSchema, ExceptionRecordKind, IncidentDraftSchema, IncidentDraftSource } from "./contracts";
import { WholeBoxObservations } from "../handovers/whole-box-contracts";
import { InsuranceOptionsSchema } from "./insurance-contracts";
import { ClaimPreparationSchema } from "./claim-contracts";
export const ExceptionClientBasis = z.object({ id: Id, orderId: Id, revision: z.number().int().min(1), kind: z.union([ExceptionRecordKind, z.literal("order")]), state: z.string().min(1),
  customerUserId: PlatformId.optional(), lineIds: z.array(Id).optional(), authorityId: Id.optional(), authorityRevision: z.number().int().min(1).optional(),
  customerPickup: z.literal(true).optional(),
  lines: DeliveryPreparationSchema.shape.lines.optional(), wholeBoxTransfer: DeliveryBoxTransfer.optional(), impactHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  insurance: InsuranceOptionsSchema.optional(), insuranceScope: z.enum(["contract", "project"]).optional(),
  claimPreparation: ClaimPreparationSchema.optional(), incidentDraft: IncidentDraftSchema.optional(), incidentSource: IncidentDraftSource.optional(),
  incidentPreviewHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), proxyPreviewHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  originReturn: z.literal(true).optional(), reverseReturn: z.literal(true).optional(),
  agreementHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  proxyAuthorities: z.array(z.object({ id: Id, revision: z.number().int().min(1) }).strict()).optional() }).strict();
export type ExceptionClientBasis = z.infer<typeof ExceptionClientBasis>;
export function exceptionClientBasis(request: ClientPageRequest, kind: ExceptionClientBasis["kind"], state?: string): ExceptionClientBasis {
  if (!request.actionBasis) throw new ClientError("unavailable");
  const value = ExceptionClientBasis.parse(JSON.parse(request.actionBasis));
  if (value.id !== request.params.id || value.kind !== kind || state && value.state !== state) throw new ClientError("unavailable"); return value;
}
export function exceptionClientTime(input: string | undefined): string {
  const time = z.string().datetime({ offset: true }).parse(input); return new Date(time).toISOString();
}
export function selectedAuthorityLines(input: string, lineIds: readonly string[]): string[] {
  const choices = input.split(/[,，\s]+/).filter(Boolean);
  if (!choices.length || choices.some(value => !/^[1-9]\d*$/.test(value))) throw new Error("请按页面列出的货物序号选择授权范围");
  const selected = choices.map(value => lineIds[Number(value) - 1]);
  if (selected.some(value => !value) || new Set(selected).size !== selected.length) throw new Error("授权货物序号重复或不在本次合同范围"); return selected;
}
export function clientActualLines(basis: ExceptionClientBasis, fields: Readonly<Record<string, string>>): z.infer<typeof DeliveryActualLine>[] {
  if (!basis.lines) throw new ClientError("unavailable");
  const rows = (fields.actualLines ?? "").trim().split(/\r?\n/).filter(line => line.trim()).map(line => line.split(/[|｜]/).map(value => value.trim()));
  const byNumber = new Map<number, string[]>();
  for (const row of rows) {
    if (row.length !== 8 || !/^[1-9]\d*$/.test(row[0]) || byNumber.has(Number(row[0]))) throw new Error("每行须按八列填写，货物序号不能重复");
    byNumber.set(Number(row[0]), row);
  }
  if (rows.length !== basis.lines.length || [...byNumber.keys()].some(value => value > basis.lines!.length)) throw new Error("须逐行填写本批全部货物，不得遗漏或增加序号");
  const amount = (value: string) => value === "-" || value === "—" ? null : value;
  return basis.lines.map((line, index) => {
    const row = byNumber.get(index + 1); if (!row) throw new Error("本批货物序号不完整");
    const net = amount(row[5]), volumeM3 = amount(row[6]), measured = !/^0(?:\.0+)?$/.test(row[1]) || net !== null || volumeM3 !== null;
    return DeliveryActualLine.parse({ positionId: line.positionId, delivered: row[1], refused: row[2], shortage: row[3], damagedDelivered: row[4], evidence: row[7],
      measurement: measured ? { gross: null, tare: null, net, volumeM3, weightUnit: fields.weightUnit,
        measuredAt: exceptionClientTime(fields.measuredAt), source: fields.measurementSource, externalReference: fields.measurementReference, evidence: fields.measurementEvidence } : null });
  });
}

/** 此表单仅确认本次现场看到的完整原箱，箱内清单量不当作逐件实测。 */
export function clientSealedDelivery(basis: ExceptionClientBasis, fields: Readonly<Record<string, string>>) {
  const boxes = basis.wholeBoxTransfer?.boxes;
  if (!boxes || !basis.lines) throw new ClientError("unavailable");
  const rows = (fields.actualLines ?? "").trim().split(/\r?\n/).filter(line => line.trim()).map(line => line.split(/[|｜]/).map(value => value.trim()));
  const byNumber = new Map<number, string[]>();
  for (const row of rows) {
    if (row.length !== 5 || !/^[1-9]\d*$/.test(row[0]) || Number(row[0]) > boxes.length || byNumber.has(Number(row[0]))
      || !["present", "none"].includes(row[1]) || Boolean(row[2]) !== (row[1] === "present")) throw new Error("请逐箱明确核对实际封志、外观和依据");
    byNumber.set(Number(row[0]), row);
  }
  if (byNumber.size !== boxes.length) throw new Error("须填写本批所有完整原箱，不能遗漏或重复");
  const evidenceByPosition = new Map<string, string>();
  const sealedBoxes = WholeBoxObservations.parse(boxes.map((box, index) => {
    const row = byNumber.get(index + 1)!;
    if (row[3] !== "intact") throw new Error("箱体有外观异议，请先联系责任企业记录实际异常");
    for (const id of box.positionIds) {
      if (evidenceByPosition.has(id)) throw new ClientError("unavailable");
      evidenceByPosition.set(id, row[4]);
    }
    return { registry: box.sent.registry, identifier: box.sent.identifier, seal: row[1] === "present" ? row[2] : null,
      exterior: row[3], evidence: row[4], measurement: null };
  }));
  if (evidenceByPosition.size !== basis.lines.length) throw new ClientError("unavailable");
  const lines = basis.lines.map(line => DeliveryActualLine.parse({ positionId: line.positionId, delivered: line.quantity, refused: "0", shortage: "0", damagedDelivered: "0",
    measurement: null, evidence: evidenceByPosition.get(line.positionId) }));
  return { lines, sealedBoxes };
}

/** 客户显式填写实际收回量；不把方案量或原计量默认当成本次实收。 */
export function clientOriginReturnLines(basis: ExceptionClientBasis, fields: Readonly<Record<string, string>>) {
  if ((!basis.originReturn && !basis.reverseReturn) || !basis.lines) throw new ClientError("unavailable");
  const rows = (fields.returnLines ?? "").trim().split(/\r?\n/).filter(line => line.trim()).map(line => line.split(/[|｜]/).map(value => value.trim()));
  const indexed = new Map<number, string[]>();
  for (const row of rows) {
    if (row.length !== 5 || !/^[1-9]\d*$/.test(row[0]) || indexed.has(Number(row[0])) || Number(row[0]) > basis.lines.length) throw new Error("请按五列填写本批货物，序号不能重复或超范围");
    indexed.set(Number(row[0]), row);
  }
  if (indexed.size !== basis.lines.length) throw new Error("请逐行填写本批实际收回量与计量依据");
  return basis.lines.map((line, index) => {
    const row = indexed.get(index + 1)!;
    return OriginReturnActual.parse({ positionId: line.positionId, quantity: row[1], evidence: row[4], measurement: { gross: null, tare: null,
      net: row[2] === "-" ? null : row[2], volumeM3: row[3] === "-" ? null : row[3], weightUnit: fields.weightUnit,
      measuredAt: exceptionClientTime(fields.measuredAt), source: fields.measurementSource, externalReference: fields.measurementReference, evidence: fields.measurementEvidence } });
  });
}
