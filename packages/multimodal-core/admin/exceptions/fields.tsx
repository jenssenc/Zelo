/** 表单数量由用户实填，版本及位置来自原服务；不默认全部签收，也不从图片推算计量。 */
import type { z } from "zod";
import { Form, Select } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { CargoMeasurement } from "../../src/transport-plans/contracts";
import { DeliveryActualLine, PICKUP_CREDENTIAL_LABELS, type DeliveryPreparation } from "../../src/exceptions/contracts";
import { dateField, noteField, options, quantityField, textField, unitLabels } from "./shared";

export function PickupIdentificationFields({ disabled }: { disabled: boolean }) {
  return <><Form.Item name={["pickup", "credentialType"]} label="提货证件类型" rules={[{ required: true }]}>
    <Select disabled={disabled} options={options(PICKUP_CREDENTIAL_LABELS)} />
  </Form.Item>{textField(["pickup", "credentialSuffix"], "提货证件尾号（仅末四位）", 4, disabled)}
    {textField(["pickup", "vehiclePlate"], "提货车辆号牌", 16, disabled)}</>;
}

export function AuthorityFields({ disabled, cargo, customerPickup }: { disabled: boolean; cargo: readonly { lineId: string; title: string; unit: string }[]; customerPickup: boolean }) {
  return <FormSection title="客户收货授权原件">
    {textField(["signerName"], customerPickup ? "指定提货人姓名" : "收货人姓名", 160, disabled)}
    {customerPickup && <PickupIdentificationFields disabled={disabled} />}
    <Form.Item name="basis" label="收货依据" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: "contract_receiver", label: "原合同约定收货人" }, { value: "customer_delegation", label: "客户另行授权代签" }]} /></Form.Item>
    <Form.Item name="signerMode" label="后续签收入口" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: "external", label: "线下收货原件代录" }, { value: "customer", label: "原货主本人平台签收" }]} /></Form.Item>
    <Form.Item name="lineIds" label="获权货物" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled} options={cargo.map(line => ({ value: line.lineId, label: `${line.title} · ${line.unit}` }))} /></Form.Item>
    {dateField(["validFrom"], "授权开始", disabled)}{dateField(["validUntil"], "授权截止", disabled)}
    {textField(["customerSignedBy"], "客户原件签署人", 160, disabled)}{dateField(["customerSignedAt"], "客户原件签署时间", disabled)}
    {noteField(["authorityEvidence"], "授权原件及来源", disabled)}{noteField(["identityEvidence"], "客户签署身份凭据", disabled)}
  </FormSection>;
}
export function ActualLineFields({ preparation, disabled }: { preparation: DeliveryPreparation; disabled: boolean }) {
  return <>{preparation.lines.map((line, index) => <FormSection key={line.positionId} title={`${index + 1}. ${line.title} · 本批 ${line.quantity} ${line.unit === "container" ? "箱" : unitLabels[line.unit]}`}>
    {(["delivered", "refused", "shortage", "damagedDelivered"] as const).map((key, current) => quantityField(["actual", line.positionId, key], ["实收", "拒收", "短少", "实收中破损"][current], disabled))}
    {noteField(["actual", line.positionId, "evidence"], "本行货况及依据", disabled)}
    {quantityField(["actual", line.positionId, "gross"], "实测毛重", disabled)}{quantityField(["actual", line.positionId, "tare"], "实测皮重", disabled)}
    {quantityField(["actual", line.positionId, "net"], "实测净重", disabled)}
    <Form.Item name={["actual", line.positionId, "weightUnit"]} label="重量计量单位"><Select disabled={disabled} options={[{ value: "kg", label: "千克" }, { value: "tonne", label: "吨" }]} /></Form.Item>
    {quantityField(["actual", line.positionId, "volumeM3"], "实测体积（立方米）", disabled)}{dateField(["actual", line.positionId, "measuredAt"], "实际计量时间（有实收必填）", disabled, false)}
    {textField(["actual", line.positionId, "source"], "计量来源（有实收必填）", 160, disabled, false)}
    {textField(["actual", line.positionId, "externalReference"], "原计量凭证号（有实收必填）", 160, disabled, false)}
    {noteField(["actual", line.positionId, "measurementEvidence"], "计量凭证（有实收必填）", disabled, false)}
  </FormSection>)}</>;
}
export function actualLines(preparation: DeliveryPreparation, input: unknown): z.infer<typeof DeliveryActualLine>[] {
  const values = (input ?? {}) as Record<string, Record<string, unknown>>;
  return preparation.lines.map(line => {
    const value = values[line.positionId] ?? {}, measured = typeof value.delivered === "string" && !/^0(?:\.0+)?$/.test(value.delivered);
    return DeliveryActualLine.parse({ positionId: line.positionId, delivered: value.delivered, refused: value.refused, shortage: value.shortage,
      damagedDelivered: value.damagedDelivered, evidence: value.evidence, measurement: measured ? CargoMeasurement.parse({ gross: value.gross ?? null, tare: value.tare ?? null,
        net: value.net ?? null, volumeM3: value.volumeM3 ?? null, weightUnit: value.weightUnit, measuredAt: value.measuredAt, source: value.source,
        externalReference: value.externalReference, evidence: value.measurementEvidence }) : null });
  });
}

export function UncollectedUnloadFields({ lines, disabled }: { lines: AssembleUnloadLines; disabled: boolean }) {
  return <>{lines.map(line => <FormSection key={line.positionId} title={"原站卸货计量 · " + line.title + " · " + line.quantity + " " + line.unit}>
    {quantityField(["uncollectedUnload", line.positionId, "gross"], "实测毛重", disabled)}{quantityField(["uncollectedUnload", line.positionId, "tare"], "实测皮重", disabled)}
    {quantityField(["uncollectedUnload", line.positionId, "net"], "实测净重", disabled)}{quantityField(["uncollectedUnload", line.positionId, "volumeM3"], "实测体积（立方米）", disabled)}
    <Form.Item name={["uncollectedUnload", line.positionId, "weightUnit"]} label="计量重量单位" rules={[{ required: true }]}><Select disabled={disabled}
      options={[{ value: "kg", label: "千克" }, { value: "tonne", label: "吨" }]} /></Form.Item>
    {dateField(["uncollectedUnload", line.positionId, "measuredAt"], "实际卸货计量时间", disabled)}
    {textField(["uncollectedUnload", line.positionId, "source"], "实际计量来源", 160, disabled)}
    {textField(["uncollectedUnload", line.positionId, "externalReference"], "原计量凭证号", 160, disabled)}
    {noteField(["uncollectedUnload", line.positionId, "evidence"], "原计量凭证依据", disabled)}
  </FormSection>)}</>;
}
type AssembleUnloadLines = ReadonlyArray<{ positionId: string; title: string; quantity: string; unit: string }>;
export function uncollectedUnloadMeasurements(lines: AssembleUnloadLines, input: unknown) {
  const values = (input ?? {}) as Record<string, Record<string, unknown>>;
  return lines.map(line => {
    const value = values[line.positionId] ?? {};
    return { positionId: line.positionId, measurement: CargoMeasurement.parse({ ...value, gross: value.gross ?? null, tare: value.tare ?? null,
      net: value.net ?? null, volumeM3: value.volumeM3 ?? null }) };
  });
}
