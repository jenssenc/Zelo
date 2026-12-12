/** 同一货物行的原发／复磅统一成千克；容差用精确原值判断，显示四舍五入不改变超差结果。 */
import { compare, decimal, divide, exact, fixed, multiply, subtract, type Exact } from "../../billing/decimal";
import { Id } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import { CargoMeasurement, type CargoMeasurement as Measurement } from "../../transport-plans/contracts";
import { ContractMeasurementToleranceSource } from "../../orders/measurement-tolerance-contracts";
import { WeighingComparison } from "./contracts";

function formatted(value: Exact, scale: number) {
  const negative = value.numerator < 0n, magnitude = negative ? subtract(exact(0n), value) : value;
  // 原计费舍入器只接受非负值；差额保留符号，显示精度不参与合同容差判定。
  const full = fixed(magnitude, scale, "half_up"), integer = BigInt(full.replace(".", "")),
    displayed = exact(negative ? -integer : integer, 10n ** BigInt(scale)),
    text = full.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return { text: integer === 0n ? "0" : negative ? `-${text}` : text, rounded: compare(value, displayed) !== 0 };
}
function completeNet(value: Measurement) {
  if (value.gross === null || value.tare === null || value.net === null) return undefined;
  if (compare(subtract(decimal(value.gross), decimal(value.tare)), decimal(value.net)) !== 0)
    throw new MultimodalError("state_conflict", "原磅单毛重减皮重须与本单净重一致");
  return multiply(decimal(value.net), exact(value.weightUnit === "tonne" ? 1000n : 1n));
}

export function compareWeighingTickets(lineId: string, originInput: unknown, arrivalInput: unknown, toleranceInput: unknown): WeighingComparison {
  Id.parse(lineId);
  const origin = CargoMeasurement.parse(originInput), arrival = CargoMeasurement.parse(arrivalInput),
    tolerance = ContractMeasurementToleranceSource.parse(toleranceInput);
  if (tolerance.status === "known" && tolerance.tolerance.lineId !== lineId)
    throw new MultimodalError("state_conflict", "复磅只能使用本货物行原合同容差");
  if (Date.parse(arrival.measuredAt) < Date.parse(origin.measuredAt))
    throw new MultimodalError("state_conflict", "到站复磅不能早于所引用原发磅单");
  const originNet = completeNet(origin), arrivalNet = completeNet(arrival), reasons: string[] = [];
  if (!originNet || !arrivalNet) reasons.push("原发与复磅均须有原毛重、皮重及净重；缺项不按零补齐");
  const difference = originNet && arrivalNet ? subtract(arrivalNet, originNet) : undefined,
    loss = originNet && arrivalNet ? subtract(originNet, arrivalNet) : undefined;
  if (originNet && compare(originNet, exact(0n)) === 0) reasons.push("原发净重为零，无法据此计算千分比途耗率");
  const rate = originNet && loss && compare(originNet, exact(0n)) > 0 ? divide(multiply(loss, exact(1000n)), originNet) : undefined;
  if (tolerance.status === "unavailable") reasons.push("原接受合同没有可核的本行结构化复磅容差");
  let assessment: WeighingComparison["assessment"] = "needs_reconciliation";
  if (rate && loss && originNet && tolerance.status === "known") {
    const magnitude = compare(loss, exact(0n)) >= 0 ? loss : subtract(exact(0n), loss);
    assessment = compare(multiply(magnitude, exact(1000n)), multiply(originNet, decimal(tolerance.tolerance.maximumDifference))) > 0
      ? "exceeds_contract_tolerance" : "within_contract_tolerance";
  }
  const rateDisplay = rate ? formatted(rate, 12) : null;
  return WeighingComparison.parse({ originNetKg: originNet ? formatted(originNet, 6).text : null,
    arrivalNetKg: arrivalNet ? formatted(arrivalNet, 6).text : null, netDifferenceKg: difference ? formatted(difference, 6).text : null,
    lossRatePermille: rateDisplay?.text ?? null, lossRateDisplayRounded: rateDisplay?.rounded ?? false,
    assessment, tolerance, reasons });
}
