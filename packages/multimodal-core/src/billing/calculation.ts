/** 报价与采购共用确定性计算。仅消费已发布快照；不读取当前主档、不确认应收应付、不执行税票。 */
import { BillingCalculatedLine, BillingCalculationLine, BillingMoney, PricingSnapshotSchema, type PricingRule, type TaxProfile, type PricingSnapshot } from "./contracts";
import { add, compare, decimal, divide, exact, fixed, fromMoney, money, multiply, quantize, roundInteger, subtract, type Exact } from "./decimal";

export function validateTaxProfile(value: Pick<TaxProfile, "treatment" | "rate" | "validFrom" | "validUntil">) {
  const errors: string[] = [];
  if (value.validUntil && Date.parse(value.validUntil) <= Date.parse(value.validFrom)) errors.push("税务配置截止时间须晚于开始时间");
  if (value.treatment === "standard" && (value.rate === null || compare(decimal(value.rate), exact(1n)) > 0)) errors.push("普通计税须填写0至1之间的税率小数");
  if (value.treatment !== "standard" && value.rate !== null) errors.push("免税或外部计税不填普通税率，须保留对应税务依据");
  return errors;
}
export function validatePricingRule(value: Pick<PricingRule, "unit" | "pricing" | "quantityIncrement" | "quantityScale" | "volumetricKgPerCubicMetre" | "storage" | "validFrom" | "validUntil">) {
  const errors: string[] = [];
  if (value.validUntil && Date.parse(value.validUntil) <= Date.parse(value.validFrom)) errors.push("规则截止时间须晚于开始时间");
  const increment = decimal(value.quantityIncrement);
  if (compare(increment, exact(0n)) <= 0 || compare(increment, quantize(increment, value.quantityScale, "down")) !== 0) errors.push("计量步长须为正数且符合所选小数位数");
  if ((value.unit === "fixed") !== (value.pricing.kind === "fixed")) errors.push("固定金额须使用固定金额计量方式");
  if (["piece", "container", "vehicle", "trip", "container_day", "fixed"].includes(value.unit)
    && (value.quantityScale !== 0 || increment.denominator !== 1n && increment.numerator % increment.denominator !== 0n)) errors.push("件、箱、车、趟的计量步长须为整数");
  if (value.unit === "chargeable_kg" ? value.volumetricKgPerCubicMetre === null || compare(decimal(value.volumetricKgPerCubicMetre), exact(0n)) <= 0 : value.volumetricKgPerCubicMetre !== null)
    errors.push("计费重量须明确每立方米折合千克数；其他单位不使用体积系数");
  if (value.unit.endsWith("_day") !== Boolean(value.storage)) errors.push("仓储计费须明确起止依据、免费时长及天数进位，其他单位不使用仓储规则");
  if (value.pricing.kind === "tiered") {
    const tiers = value.pricing.tiers;
    let lower = exact(0n);
    tiers.forEach((tier, index) => {
      if (tier.upTo === null) { if (index !== tiers.length - 1) errors.push("无上限阶梯只能位于最后一档"); }
      else { const upper = decimal(tier.upTo); if (compare(upper, lower) <= 0) errors.push("阶梯上限须严格递增"); lower = upper; }
    });
    if (tiers.at(-1)?.upTo !== null) errors.push("最后一档须无上限，防止计费量超出后漏计");
  }
  return errors;
}

export function calculateBillingLine(snapshotInput: PricingSnapshot, lineInput: unknown): BillingCalculatedLine {
  const snapshot = PricingSnapshotSchema.parse(snapshotInput), line = BillingCalculationLine.parse(lineInput);
  if (line.ruleId !== snapshot.ruleId) throw new Error("计费版本与输入引用不符");
  const rule = snapshot.rule, measurements = line.measurements;
  const reasons = [...validatePricingRule(rule), ...validateTaxProfile(snapshot.tax)];
  const missing = (value: string | null, label: string): Exact | undefined => {
    if (value === null) { reasons.push(`待核：${label}`); return; }
    return decimal(value);
  };
  let quantity: Exact | undefined, chargeableDays: string | null = null;
  if (rule.unit === "fixed") quantity = exact(1n);
  else if (rule.unit === "tonne_km") {
    const weight = missing(measurements.weightTonnes, "重量（吨）"), distance = missing(measurements.distanceKm, "可信里程（公里）");
    if (weight && distance) quantity = multiply(weight, distance);
  } else if (rule.unit === "chargeable_kg") {
    const weight = missing(measurements.actualWeightKg, "实际重量（千克）"), volume = missing(measurements.volumeCubicMetres, "体积（立方米）");
    if (weight && volume && rule.volumetricKgPerCubicMetre !== null) {
      const volumetric = multiply(volume, decimal(rule.volumetricKgPerCubicMetre)); quantity = compare(weight, volumetric) >= 0 ? weight : volumetric;
    }
  } else {
    quantity = rule.unit === "tonne" || rule.unit === "tonne_day" ? missing(measurements.weightTonnes, "重量（吨）")
      : rule.unit === "cubic_metre" || rule.unit === "cubic_metre_day" ? missing(measurements.volumeCubicMetres, "体积（立方米）")
      : missing(measurements.quantity, "件、箱、车或趟数");
    if (quantity && ["piece", "container", "vehicle", "trip", "container_day"].includes(rule.unit)
      && quantity.numerator % quantity.denominator !== 0n) reasons.push("件、箱、车、趟数须为整数");
  }
  if (snapshot.tax.treatment === "external_only") reasons.push("特殊计税方式须核对外部合法金额，当前不支持自动计税");
  if (rule.storage) {
    if (!measurements.storageStart || !measurements.storageEnd) reasons.push("待核：仓储起止时间及对应业务依据");
    else {
      const duration = Date.parse(measurements.storageEnd) - Date.parse(measurements.storageStart);
      if (!Number.isSafeInteger(duration) || duration < 0) reasons.push("仓储截止时间不能早于起计时间");
      else {
        const afterFree = subtract(exact(BigInt(duration)), multiply(decimal(rule.storage.freeHours), exact(3600000n)));
        const days = roundInteger(divide(compare(afterFree, exact(0n)) > 0 ? afterFree : exact(0n), exact(86400000n)), rule.storage.dayRounding);
        chargeableDays = String(days);
        if (quantity) quantity = multiply(quantity, exact(days));
      }
    }
  }
  if (reasons.length || !quantity) return BillingCalculatedLine.parse({ ...line, snapshot, status: "unavailable", reasons, amounts: null });
  const increment = decimal(rule.quantityIncrement);
  // 固定金额只计一次；数量进位不能把该次收费显示为零次或多次。
  if (rule.pricing.kind !== "fixed") quantity = multiply(exact(roundInteger(divide(quantity, increment), rule.quantityRounding)), increment);
  const steps: Array<{ label: string; quantity: string; unitPrice: string }> = [];
  let amount = exact(0n);
  if (rule.pricing.kind === "fixed") {
    amount = decimal(rule.pricing.amount); steps.push({ label: "约定固定金额", quantity: "1", unitPrice: rule.pricing.amount });
  } else if (rule.pricing.kind === "unit") {
    amount = multiply(quantity, decimal(rule.pricing.unitPrice));
    steps.push({ label: "计量收费", quantity: fixed(quantity, rule.quantityScale, "down"), unitPrice: rule.pricing.unitPrice });
  } else if (rule.pricing.mode === "volume") {
    const tier = rule.pricing.tiers.find(value => value.upTo === null || compare(quantity, decimal(value.upTo)) <= 0)!;
    amount = multiply(quantity, decimal(tier.unitPrice));
    steps.push({ label: "按落入档位全量计价", quantity: fixed(quantity, rule.quantityScale, "down"), unitPrice: tier.unitPrice });
  } else {
    let lower = exact(0n);
    for (const [index, tier] of rule.pricing.tiers.entries()) {
      if (compare(quantity, lower) <= 0) break;
      const upper = tier.upTo === null ? quantity : compare(quantity, decimal(tier.upTo)) < 0 ? quantity : decimal(tier.upTo);
      const part = subtract(upper, lower);
      amount = add(amount, multiply(part, decimal(tier.unitPrice)));
      steps.push({ label: `第${index + 1}档`, quantity: fixed(part, 6, "down"), unitPrice: tier.unitPrice });
      lower = upper;
    }
  }
  const minimumApplied = rule.minimumAmount !== null && compare(amount, decimal(rule.minimumAmount)) < 0;
  if (minimumApplied) amount = decimal(rule.minimumAmount!);
  const pricingAmount = money(amount, rule.amountRounding);
  if (!BillingMoney.safeParse(pricingAmount).success) return BillingCalculatedLine.parse({ ...line, snapshot, status: "unavailable", reasons: ["计算金额超过支持范围，请拆分真实业务计费量后核对"], amounts: null });
  const rounded = fromMoney(pricingAmount);
  let net = pricingAmount, tax = "0.00", gross = pricingAmount;
  if (snapshot.tax.treatment === "standard") {
    const rate = decimal(snapshot.tax.rate!);
    if (rule.priceBasis === "exclusive") {
      tax = money(multiply(rounded, rate), snapshot.tax.rounding); gross = money(add(rounded, fromMoney(tax)), "down");
    } else {
      net = money(divide(rounded, add(exact(1n), rate)), snapshot.tax.rounding); tax = money(subtract(rounded, fromMoney(net)), "down");
    }
  }
  if (!BillingMoney.safeParse(gross).success) return BillingCalculatedLine.parse({ ...line, snapshot, status: "unavailable", reasons: ["含税金额超过支持范围，请核对原计费依据"], amounts: null });
  return BillingCalculatedLine.parse({ ...line, snapshot, status: "ready", unit: rule.unit,
    quantity: fixed(quantity, rule.quantityScale, "down"), chargeableDays, minimumApplied, pricingAmount, amounts: { net, tax, gross }, steps });
}
