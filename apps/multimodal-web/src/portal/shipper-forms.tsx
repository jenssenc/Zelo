/** 货主中心结构化业务表单渲染器：将底层协议扁平字符串字段映射为真实的 UIArc 分组表单（货物明细行编辑器、地址簿/手填切换、本地日期时间选择器、下拉选择与多选分类标签），保持原提交协议 100% 兼容。 */
import { ShippingAssistant } from "./shipping-assistant";
import { AmountFields } from "../finance/amount-fields";
import { Fragment, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { MapPin, Plus, Trash2 } from "lucide-react";
import { Alert } from "@/registry/components/alert/alert";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { ChipGroup } from "@/registry/components/chip-group/chip-group";
import { Input } from "@/registry/components/input/input";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";
import { Select } from "@/registry/components/select/select";
import { Textarea } from "@/registry/components/textarea/textarea";
import type {
  ClientAction,
  ClientActionField,
  ClientDestination,
  ClientItem,
  ClientLifetime,
  ClientLocale,
} from "@rental-os/platform-client-contracts";
import type {
  ClientActionFieldContext,
  ClientEditorActivity,
  ClientPageSupplementContext,
  ClientShellProps,
} from "@rental-os/platform-client-web/customer";
import { DEMAND_DRAFT_LINES, DemandDraftLinesBasis } from "@rental-os/multimodal-core/client-orders";

export interface ShipperStructuredFieldsProps {
  shortRouteId: string;
  action: ClientAction;
  draft: Readonly<Record<string, string>>;
  disabled: boolean;
  busy: boolean;
  locale: ClientLocale;
  pageItems: readonly ClientItem[];
  context: Omit<ClientPageSupplementContext, "onActivityChange">;
  renderField?: ClientShellProps["renderActionField"];
  onUpdate: (patch: Readonly<Record<string, string>>, life?: ClientLifetime, silentInit?: boolean) => void;
  onFieldActivity: (fieldName: string, activity: ClientEditorActivity) => void;
  onNavigate: (dest: ClientDestination) => void;
}

const DATETIME_FIELD_NAMES = new Set([
  "readyFrom",
  "readyUntil",
  "requestedArrivalAt",
  "serviceFrom",
  "serviceUntil",
  "validFrom",
  "validUntil",
  "signedAt",
  "occurredAt",
  "customerSignedAt",
  "measuredAt",
  "issuedAt",
  "expiresAt",
]);

function transportChoices(action: string, field: string) {
  if (action === "grant-receipt-authority") {
    if (field === "signerMode") return { label: "后续签收入口", values: ["本人", "线下"] };
    if (field === "basis") return { label: "授权依据", values: ["合同收货人", "客户代签"] };
    if (field === "pickupCredentialType") return { label: "提货人证件类型", values: ["身份证", "驾驶证", "护照"] };
  }
  if (action === "save-transport-change" && field === "kind") return { label: "申请类型",
    values: ["改线", "改派", "调整分批", "调整交付时间", "变更货物", "取消或终止", "退回"] };
  if (field === "category" && ["report-transport-incident", "save-transport-incident-draft"].includes(action)) {
    return { label: "异常类别", values: ["拒收", "短少", "破损", "延误", "损失待核", "退回", "其他"] };
  }
}

/** 将 ISO-8601 带时区时间转为 input[type=datetime-local] 的 YYYY-MM-DDTHH:mm 本地值。 */
function isoToLocalInput(iso: string | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 按设备时区录入，交原合同统一的 UTC 时间；不接受夏令时切换时不存在的时刻。 */
function localInputToIso(localVal: string): string {
  if (!localVal) return "";
  const d = new Date(localVal);
  if (!Number.isFinite(d.getTime())) return "";
  const iso = d.toISOString();
  return isoToLocalInput(iso) === localVal ? iso : "";
}

function cleanFieldLabel(raw: string, required?: boolean): string {
  const cleaned = raw
    .replace(/（含时区时间）|（含时区）/gu, "")
    .replace(/（手填时必填）/gu, "")
    .replace(/（班期支持时填写）/gu, "")
    .replace(/（新建必填）/gu, "")
    .trim();
  return required ? cleaned : `${cleaned}${cleaned.includes("选填") ? "" : "（选填）"}`;
}

function DateTimeField({
  label,
  value,
  min,
  required,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  required?: boolean;
  disabled: boolean;
  onChange: (iso: string) => void;
}) {
  const id = useId();
  return (
    <div className="mm-ws-dt-field">
      <label htmlFor={id} className="mm-ws-dt-label">{label}（{Intl.DateTimeFormat().resolvedOptions().timeZone}）</label>
      <input id={id}
        type="datetime-local"
        min={isoToLocalInput(min) || undefined}
        className="mm-ws-dt-input"
        value={isoToLocalInput(value)}
        required={required}
        disabled={disabled}
        onChange={e => onChange(localInputToIso(e.target.value))}
      />
    </div>
  );
}

/** 只编辑本人当前版本的线路段，按原段序交给项目端口。时间留空时不按参考时长推算。 */
function ProjectSchedule({ segments, value, disabled, onChange }: {
  segments: readonly ClientItem[];
  value: string;
  disabled: boolean;
  onChange: (schedule: string) => void;
}) {
  const rows = value.split("\n");
  const times = segments.map((_, index) => (rows[index] || "|").split("|"));
  const update = (index: number, column: number, iso: string) => {
    times[index][column] = iso;
    onChange(times.map(row => row.join("|")).join("\n"));
  };
  return <div className="mm-form-stack">
    {segments.map((segment, index) => {
      const [start, end] = times[index], previous = times[index - 1]?.[1];
      return <section key={segment.id} className="mm-ws-line-card">
        <strong>{segment.title}</strong>
        <span>{segment.detail}</span>
        <DateTimeField label={`第${index + 1} 段出发`} min={previous} value={start} required disabled={disabled}
          onChange={iso => update(index, 0, iso)} />
        <DateTimeField label={`第${index + 1} 段到达`} min={start && new Date(Date.parse(start) + 60000).toISOString()} value={end} required disabled={disabled}
          onChange={iso => update(index, 1, iso)} />
        {start && previous && start < previous && <p role="alert">本段出发时间不能早于上一段到达时间。</p>}
        {start && end && end <= start && <p role="alert">到达时间须晚于本段出发时间。</p>}
      </section>;
    })}
  </div>;
}

interface TransportCargoDraftRow {
  lineId?: string;
  title: string;
  category: string;
  quantity: string;
  unit: string;
  dangerousGoods: string;
  coldChain: string;
  oversize: string;
  weightTonnes: string;
  volumeM3: string;
  declaredValue: string;
  cargoSaleValue: string;
  specialRequirements: string;
}

interface ServiceDraftRow {
  lineId?: string;
  title: string;
  category: string;
  quantity: string;
  unit: string;
  description: string;
  completionCondition: string;
}

const EMPTY_CARGO_ROW: TransportCargoDraftRow = {
  title: "",
  category: "",
  quantity: "",
  unit: "tonne",
  dangerousGoods: "unknown",
  coldChain: "unknown",
  oversize: "unknown",
  weightTonnes: "",
  volumeM3: "",
  declaredValue: "",
  cargoSaleValue: "",
  specialRequirements: "",
};

const EMPTY_SERVICE_ROW: ServiceDraftRow = {
  title: "",
  category: "storage",
  quantity: "1",
  unit: "批",
  description: "",
  completionCondition: "",
};

function DemandLinesEditor({
  fillRegions,
  kind,
  actionBasis,
  disabled,
  onSerialize,
}: {
  kind: "transport" | "service";
  actionBasis?: string;
  disabled: boolean;
  onSerialize: (serialized: string, silentInit?: boolean) => void;
  fillRegions?: (origin:string,destination:string) => string[];
}) {
  const parsedBasis = useMemo(() => {
    if (!actionBasis) return null;
    try {
      const res = DemandDraftLinesBasis.safeParse(JSON.parse(actionBasis));
      return res.success ? res.data : null;
    } catch {
      return null;
    }
  }, [actionBasis]);

  const [cargoRows, setCargoRows] = useState<TransportCargoDraftRow[]>(() => {
    if (parsedBasis?.kind === "transport" && parsedBasis.rows.length > 0) {
      return parsedBasis.rows.map(r => ({
        lineId: r.lineId,
        title: r.title,
        category: r.category,
        quantity: r.quantity,
        unit: r.unit,
        dangerousGoods: r.dangerousGoods,
        coldChain: r.coldChain,
        oversize: r.oversize,
        weightTonnes: r.weightTonnes ?? "",
        volumeM3: r.volumeM3 ?? "",
        declaredValue: r.declaredValue ?? "",
        cargoSaleValue: r.cargoSaleValue ?? "",
        specialRequirements: r.specialRequirements ?? "",
      }));
    }
    return [{ ...EMPTY_CARGO_ROW }];
  });

  const [cargoTouched, setCargoTouched] = useState(false);
  const [serviceRows, setServiceRows] = useState<ServiceDraftRow[]>(() => {
    if (parsedBasis?.kind === "service" && parsedBasis.rows.length > 0) {
      return parsedBasis.rows.map(r => ({
        lineId: r.lineId,
        title: r.title,
        category: r.category,
        quantity: r.quantity,
        unit: r.unit,
        description: r.description,
        completionCondition: r.completionCondition,
      }));
    }
    return [{ ...EMPTY_SERVICE_ROW }];
  });

  const syncCargo = (next: TransportCargoDraftRow[], silentInit = false) => {
    if (!silentInit) setCargoTouched(true);
    setCargoRows(next);
    const source = parsedBasis ? { id: parsedBasis.id, revision: parsedBasis.revision } : null;
    const rows = next.map(r => ({
      ...(r.lineId ? { lineId: r.lineId } : {}),
      title: r.title.trim(),
      category: r.category.trim(),
      quantity: r.quantity.trim(),
      unit: r.unit,
      weightTonnes: r.weightTonnes.trim() || null,
      volumeM3: r.volumeM3.trim() || null,
      declaredValue: r.declaredValue.trim() || null,
      cargoSaleValue: r.cargoSaleValue.trim() || null,
      dangerousGoods: r.dangerousGoods,
      coldChain: r.coldChain,
      oversize: r.oversize,
      specialRequirements: r.specialRequirements.trim(),
    }));
    onSerialize(JSON.stringify({ source, rows }), silentInit);
  };

  const syncService = (next: ServiceDraftRow[], silentInit = false) => {
    setServiceRows(next);
    const source = parsedBasis ? { id: parsedBasis.id, revision: parsedBasis.revision } : null;
    const rows = next.map(r => ({
      ...(r.lineId ? { lineId: r.lineId } : {}),
      title: r.title.trim(),
      category: r.category,
      quantity: r.quantity.trim(),
      unit: r.unit.trim(),
      description: r.description.trim(),
      completionCondition: r.completionCondition.trim(),
    }));
    onSerialize(JSON.stringify({ source, rows }), silentInit);
  };

  // Mount initial value once so unchanged basis rows can be saved cleanly
  useEffect(() => {
    if (kind === "transport") syncCargo(cargoRows, true);
    else syncService(serviceRows, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (kind === "service") {
    return (
      <div className="mm-ws-subform-block">
        <div className="mm-ws-subform-head">
          <div>
            <h3>服务需求明细</h3>
            <p>逐项填写需要的仓储、报关、保险或装卸配套服务内容与验收标准。</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled || serviceRows.length >= DEMAND_DRAFT_LINES.maxRows}
            onClick={() => syncService([...serviceRows, { ...EMPTY_SERVICE_ROW }])}
          >
            <Plus size={14} /> 添加服务项
          </Button>
        </div>

        <div style={{ display: "grid", gap: 14 }}>
          {serviceRows.map((row, idx) => {
            const patchRow = (patch: Partial<ServiceDraftRow>) => {
              const next = serviceRows.map((r, i) => (i === idx ? { ...r, ...patch } : r));
              syncService(next);
            };
            return (
              <div key={idx} className="mm-ws-line-card">
                <div className="mm-ws-line-card-head">
                  <strong>服务项 #{idx + 1}</strong>
                  {serviceRows.length > 1 && (
                    <button
                      type="button"
                      className="mm-text-link"
                      disabled={disabled}
                      onClick={() => syncService(serviceRows.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={13} /> 移除
                    </button>
                  )}
                </div>
                <div className="mm-grid-4">
                  <Input
                    label="服务名称"
                    placeholder="例如：港口集装箱暂存"
                    value={row.title}
                    disabled={disabled}
                    required
                    onChange={e => patchRow({ title: e.target.value })}
                  />
                  <Select
                    label="服务类别"
                    value={row.category}
                    disabled={disabled}
                    onValueChange={val => patchRow({ category: val })}
                    options={[
                      { value: "storage", label: "仓储保管服务" },
                      { value: "customs", label: "报关与通关服务" },
                      { value: "insurance_service", label: "货运保险相关服务" },
                      { value: "handling", label: "场站装卸与加固" },
                      { value: "other", label: "其他综合配套服务" },
                    ]}
                  />
                  <Input
                    label="计划数量"
                    placeholder="例如：100"
                    value={row.quantity}
                    disabled={disabled}
                    required
                    onChange={e => patchRow({ quantity: e.target.value })}
                  />
                  <Input
                    label="计量单位"
                    placeholder="例如：吨 / 标准箱 / 批"
                    value={row.unit}
                    disabled={disabled}
                    required
                    onChange={e => patchRow({ unit: e.target.value })}
                  />
                </div>
                <div className="mm-grid-2">
                  <Textarea
                    label="服务需求说明"
                    placeholder="说明场地、库位、货物包装或代理口岸等具体要求"
                    rows={2}
                    value={row.description}
                    disabled={disabled}
                    required
                    onChange={e => patchRow({ description: e.target.value })}
                  />
                  <Textarea
                    label="交付与验收标准"
                    placeholder="说明服务完成的核验凭据（如入库单、通关回执等）"
                    rows={2}
                    value={row.completionCondition}
                    disabled={disabled}
                    required
                    onChange={e => patchRow({ completionCondition: e.target.value })}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="mm-ws-subform-block">
      {fillRegions && !parsedBasis && <ShippingAssistant disabled={disabled} apply={v => {
        if (disabled) return "当前草稿不可编辑。";
        const filled = fillRegions(v.origin,v.destination);
        if (!cargoTouched && cargoRows.length === 1) {
          syncCargo([{...cargoRows[0],title:v.title,category:"",quantity:v.quantity,unit:v.unit,
            dangerousGoods:"unknown",coldChain:"unknown",oversize:"unknown"}]);
          filled.push("货名及数量");
        }
        return filled.length ? "已填入"+filled.join("、")+"。请核对品类和运输条件，草稿尚未保存。" : "已保留原有明细与地址，未替换任何内容。";
      }} />}
      <div className="mm-ws-subform-head">
        <div>
          <h3>托运货物明细</h3>
          <p>逐行填写货名、品类、数量及温控/危化/超限要求，支持一单多货类同时询价。</p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled || cargoRows.length >= DEMAND_DRAFT_LINES.maxRows}
          onClick={() => syncCargo([...cargoRows, { ...EMPTY_CARGO_ROW }])}
        >
          <Plus size={14} /> 添加货物行
        </Button>
      </div>

      <div style={{ display: "grid", gap: 14 }}>
        {cargoRows.map((row, idx) => {
          const patchRow = (patch: Partial<TransportCargoDraftRow>) => {
            const next = cargoRows.map((r, i) => (i === idx ? { ...r, ...patch } : r));
            syncCargo(next);
          };
          return (
            <div key={idx} className="mm-ws-line-card">
              <div className="mm-ws-line-card-head">
                <strong>货物明细 #{idx + 1}</strong>
                {cargoRows.length > 1 && (
                  <button
                    type="button"
                    className="mm-text-link"
                    disabled={disabled}
                    onClick={() => syncCargo(cargoRows.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={13} /> 移除此行
                  </button>
                )}
              </div>

              <div className="mm-grid-4">
                <Input
                  label="货物名称"
                  placeholder="例如：热轧卷板 / 工业树脂"
                  value={row.title}
                  disabled={disabled}
                  required
                  onChange={e => patchRow({ title: e.target.value })}
                />
                <Input
                  label="货物品类"
                  placeholder="例如：钢材 / 化工品 / 集装箱货"
                  value={row.category}
                  disabled={disabled}
                  required
                  onChange={e => patchRow({ category: e.target.value })}
                />
                <Input
                  label="托运数量"
                  placeholder="例如：120"
                  value={row.quantity}
                  disabled={disabled}
                  required
                  onChange={e => patchRow({ quantity: e.target.value })}
                />
                <Select
                  label="计量单位"
                  value={row.unit}
                  disabled={disabled}
                  onValueChange={val => patchRow({ unit: val })}
                  options={[
                    { value: "tonne", label: "吨 (t)" },
                    { value: "container", label: "集装箱 (箱)" },
                    { value: "piece", label: "件" },
                    { value: "m3", label: "立方米 (m³)" },
                    { value: "kg", label: "千克 (kg)" },
                    { value: "vehicle", label: "整车 (车)" },
                  ]}
                />
              </div>

              <div className="mm-grid-3">
                <Select
                  label="危险品属性"
                  value={row.dangerousGoods}
                  disabled={disabled}
                  onValueChange={val => patchRow({ dangerousGoods: val })}
                  options={[
                    { value: "no", label: "非危险品" },
                    { value: "yes", label: "涉及危险品（需核资质）" },
                    { value: "unknown", label: "待人工核实" },
                  ]}
                />
                <Select
                  label="冷链温控"
                  value={row.coldChain}
                  disabled={disabled}
                  onValueChange={val => patchRow({ coldChain: val })}
                  options={[
                    { value: "no", label: "常温普货" },
                    { value: "yes", label: "需冷链温控" },
                    { value: "unknown", label: "待人工核实" },
                  ]}
                />
                <Select
                  label="超限大件"
                  value={row.oversize}
                  disabled={disabled}
                  onValueChange={val => patchRow({ oversize: val })}
                  options={[
                    { value: "no", label: "标准尺寸" },
                    { value: "yes", label: "超限 / 大件货物" },
                    { value: "unknown", label: "待人工核实" },
                  ]}
                />
              </div>

              <div className="mm-grid-3">
                <Input
                  label="预估总重（吨，选填）"
                  placeholder="用于计费参考"
                  value={row.weightTonnes}
                  disabled={disabled}
                  onChange={e => patchRow({ weightTonnes: e.target.value })}
                />
                <Input
                  label="预估体积（m³，选填）"
                  placeholder="用于配载参考"
                  value={row.volumeM3}
                  disabled={disabled}
                  onChange={e => patchRow({ volumeM3: e.target.value })}
                />
                <Input
                  label="保价申报价值（元，选填）"
                  placeholder="需办理货运险时填写"
                  value={row.declaredValue}
                  disabled={disabled}
                  onChange={e => patchRow({ declaredValue: e.target.value })}
                />
              </div>

              <Input
                label="货物销售金额（元，选填）"
                value={row.cargoSaleValue}
                disabled={disabled}
                onChange={e => patchRow({ cargoSaleValue: e.target.value })}
              />
              <Input
                label="装卸与包装特殊要求（选填）"
                placeholder="例如：防潮苫盖、指定吊装方式或箱型要求"
                value={row.specialRequirements}
                disabled={disabled}
                onChange={e => patchRow({ specialRequirements: e.target.value })}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AddressGroupSection({
  prefix,
  title,
  draft,
  disabled,
  selectedItem,
  editing,
  chooseItem,
  onUpdate,
  onNavigate,
}: {
  prefix: "origin" | "destination" | "contact";
  title: string;
  draft: Readonly<Record<string, string>>;
  disabled: boolean;
  selectedItem?: ClientItem;
  editing: boolean;
  chooseItem?: ClientItem;
  onUpdate: (patch: Readonly<Record<string, string>>) => void;
  onNavigate: (dest: ClientDestination) => void;
}) {
  const hasSelected = Boolean(selectedItem);
  const currentMode = draft[`${prefix}Mode`];
  const isManual = currentMode === "手填" || (!editing && !hasSelected);

  const setMode = (mode: "book" | "manual") => {
    if (disabled) return;
    if (mode === "book") {
      if (!hasSelected && !editing) {
        if (chooseItem?.destination) onNavigate(chooseItem.destination);
        return;
      }
      onUpdate({
        [`${prefix}Mode`]: hasSelected ? "已选" : "",
        [`${prefix}Region`]: "",
        [`${prefix}Address`]: "",
        [`${prefix}ContactName`]: "",
        [`${prefix}ContactPhone`]: "",
      });
    } else {
      onUpdate({ [`${prefix}Mode`]: "手填" });
    }
  };

  return (
    <div className="mm-ws-subform-block">
      <div className="mm-ws-subform-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <MapPin size={16} strokeWidth={1.75} />
          <h3>{title}</h3>
          {hasSelected && <Badge tone="success" size="sm">已选地址簿</Badge>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <SegmentedControl
            value={isManual ? "manual" : "book"}
            onValueChange={val => setMode(val === "manual" ? "manual" : "book")}
            options={[
              { value: "manual", label: "手动填写" },
              { value: "book", label: hasSelected ? "使用已选地址" : editing ? "保留原地址" : "从地址簿选取" },
            ]}
          />
          {chooseItem?.destination && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled}
              onClick={() => onNavigate(chooseItem.destination!)}
            >
              打开地址簿
            </Button>
          )}
        </div>
      </div>

      {!isManual ? (
        selectedItem ? (
          <Alert tone="success" title={selectedItem.title}>
            {selectedItem.detail}
          </Alert>
        ) : (
          <Alert tone="info" title="保留草稿中的原地址">
            可从地址簿改选或切换为手动填写。未更改时沿用原地址。
          </Alert>
        )
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="mm-grid-3">
            <Input
              label="联系人姓名"
              placeholder="现场对接联系人"
              value={draft[`${prefix}ContactName`] ?? ""}
              disabled={disabled}
              required
              onChange={e => onUpdate({ [`${prefix}Mode`]: "手填", [`${prefix}ContactName`]: e.target.value })}
            />
            <Input
              label="联系电话"
              placeholder="手机或座机号码"
              value={draft[`${prefix}ContactPhone`] ?? ""}
              disabled={disabled}
              required
              onChange={e => onUpdate({ [`${prefix}Mode`]: "手填", [`${prefix}ContactPhone`]: e.target.value })}
            />
            <Input
              label="所在省市区 / 港站区域"
              placeholder="例如：河南省郑州市管城区"
              value={draft[`${prefix}Region`] ?? ""}
              disabled={disabled}
              required
              onChange={e => onUpdate({ [`${prefix}Mode`]: "手填", [`${prefix}Region`]: e.target.value })}
            />
          </div>
          <Input
            label="详细街道门牌 / 园区场站地址"
            placeholder="请输入准确的提送货场站、仓库或街道门牌号"
            value={draft[`${prefix}Address`] ?? ""}
            disabled={disabled}
            required
            onChange={e => onUpdate({ [`${prefix}Mode`]: "手填", [`${prefix}Address`]: e.target.value })}
          />
        </div>
      )}
    </div>
  );
}

function NewsSubscriptionFields({
  draft,
  disabled,
  pageItems,
  onUpdate,
}: {
  draft: Readonly<Record<string, string>>;
  disabled: boolean;
  pageItems: readonly ClientItem[];
  onUpdate: (patch: Readonly<Record<string, string>>, life?: ClientLifetime, silentInit?: boolean) => void;
}) {
  const enabledVal = draft.enabled || "订阅";
  const categoryItems = pageItems.filter(
    i => !["state", "categories", "scope", "empty"].includes(i.id) && !i.destination && i.detail,
  );
  const selectedIds = (draft.categoryIds ?? "")
    .split(/[,，]+/u)
    .map(s => s.trim())
    .filter(Boolean);
  const isAll = draft.categoryIds?.trim() === "全部";

  useEffect(() => {
    if (!draft.enabled) {
      onUpdate({ enabled: "订阅", categoryMode: "名称", categoryIds: "全部" }, undefined, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div>
        <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>新闻分类订阅状态</div>
        <SegmentedControl
          value={enabledVal}
          onValueChange={val => onUpdate({ enabled: val })}
          options={[
            { value: "订阅", label: "开启新闻订阅" },
            { value: "停用", label: "暂停新闻订阅" },
          ]}
        />
      </div>

      {enabledVal === "订阅" && (
        <div className="mm-ws-subform-block">
          <div className="mm-ws-subform-head">
            <div>
              <h3>订阅范围设置</h3>
              <p>可订阅全部分类，或按需勾选关注的行业资讯分类。</p>
            </div>
            <SegmentedControl
              value={isAll ? "all" : "custom"}
              onValueChange={val => {
                if (val === "all") onUpdate({ categoryMode: "名称", categoryIds: "全部" });
                else onUpdate({ categoryMode: "名称", categoryIds: "" });
              }}
              options={[
                { value: "all", label: "全部分类" },
                { value: "custom", label: "指定分类" },
              ]}
            />
          </div>

          {!isAll &&
            (categoryItems.length > 0 ? (
              <ChipGroup
                label="选择订阅的新闻分类"
                options={categoryItems.map(c => ({ value: c.title, label: c.title }))}
                value={selectedIds}
                onValueChange={vals => onUpdate({ categoryMode: "名称", categoryIds: vals.join("，") })}
              />
            ) : (
              <Input
                label="指定订阅分类名称（多个分类用逗号分隔）"
                placeholder="例如：政策动态，班列资讯"
                value={draft.categoryIds ?? ""}
                disabled={disabled}
                onChange={e => onUpdate({ categoryMode: "名称", categoryIds: e.target.value })}
              />
            ))}
        </div>
      )}
    </div>
  );
}

function PortalPreferencesFields({
  draft,
  pageItems,
  onUpdate,
}: {
  draft: Readonly<Record<string, string>>;
  pageItems: readonly ClientItem[];
  onUpdate: (patch: Readonly<Record<string, string>>, life?: ClientLifetime, silentInit?: boolean) => void;
}) {
  const enabledVal = draft.enabled || "是";
  const categoryOptions = pageItems.filter(i => i.id !== "current" && i.detail);
  const selectedIds = (draft.categoryIds ?? "")
    .split(/\r?\n/u)
    .map(s => s.trim())
    .filter(Boolean);

  useEffect(() => {
    if (!draft.enabled) onUpdate({ enabled: "是" }, undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div>
        <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>资讯推荐排序方式</div>
        <SegmentedControl
          value={enabledVal}
          onValueChange={val => onUpdate({ enabled: val })}
          options={[
            { value: "是", label: "启用兴趣优先排序" },
            { value: "否", label: "恢复平台综合排序" },
          ]}
        />
      </div>

      {enabledVal === "是" && categoryOptions.length > 0 && (
        <div className="mm-ws-subform-block">
          <div className="mm-ws-subform-head">
            <div>
              <h3>关注的资讯分类</h3>
              <p>勾选您希望优先展示的公开资讯栏目。</p>
            </div>
          </div>
          <ChipGroup
            label="关注分类"
            options={categoryOptions.map(c => ({ value: c.id, label: c.title }))}
            value={selectedIds}
            onValueChange={vals => onUpdate({ categoryIds: vals.join("\n") })}
          />
        </div>
      )}
    </div>
  );
}

export function ShipperStructuredFields({
  shortRouteId,
  action,
  draft,
  disabled,
  busy,
  locale,
  pageItems,
  context,
  renderField,
  onUpdate,
  onFieldActivity,
  onNavigate,
}: ShipperStructuredFieldsProps): ReactNode {
  const fields = action.fields ?? [];

  // 1. 运输需求草稿 / 独立服务需求草稿 / 修改草稿地址
  if (
    action.id === "save-transport-draft" ||
    action.id === "save-service-draft" ||
    action.id === "save-demand-addresses"
  ) {
    const isTransport = action.id === "save-transport-draft";
    const isService = action.id === "save-service-draft";
    const isAddressesOnly = action.id === "save-demand-addresses";
    const originalKind = isAddressesOnly ? context.request.params.draftKind : undefined;

    return (
      <div style={{ display: "grid", gap: 18 }}>
        {(isTransport || isService) && (
          <DemandLinesEditor
            key={context.generation}
            kind={isTransport ? "transport" : "service"}
            fillRegions={isTransport ? (origin,destination) => {
              const patch: Record<string,string> = {};
              for (const [prefix,region] of Object.entries({origin,destination})) {
                if (draft[prefix+"Region"] || draft[prefix+"Address"] || draft[prefix+"Mode"] === "已选"
                  || pageItems.some(item=>item.id==="selected-"+prefix)) continue;
                patch[prefix+"Mode"]="手填"; patch[prefix+"Region"]=region;
              }
              if (Object.keys(patch).length) onUpdate(patch);
              return [...(patch.originRegion ? ["发货地"] : []),...(patch.destinationRegion ? ["收货地"] : [])];
            } : undefined}
            actionBasis={context.page.actionBasis}
            disabled={disabled || busy}
            onSerialize={(serialized, silentInit) =>
              onUpdate({ [DEMAND_DRAFT_LINES.field]: serialized }, undefined, silentInit)
            }
          />
        )}

        {(isTransport || originalKind === "transport") && (
          <>
            <AddressGroupSection
              prefix="origin"
              title="发货方与起运地址"
              draft={draft}
              disabled={disabled || busy}
              editing={isAddressesOnly}
              selectedItem={pageItems.find(i => i.id === "selected-origin")}
              chooseItem={pageItems.find(i => i.id === "choose-origin")}
              onUpdate={onUpdate}
              onNavigate={onNavigate}
            />
            <AddressGroupSection
              prefix="destination"
              title="收货方与目的地址"
              draft={draft}
              disabled={disabled || busy}
              editing={isAddressesOnly}
              selectedItem={pageItems.find(i => i.id === "selected-destination")}
              chooseItem={pageItems.find(i => i.id === "choose-destination")}
              onUpdate={onUpdate}
              onNavigate={onNavigate}
            />
          </>
        )}

        {(isService || originalKind === "service") && (
          <AddressGroupSection
            prefix="contact"
            title="服务对接与联系地址"
            draft={draft}
            disabled={disabled || busy}
            editing={isAddressesOnly}
            selectedItem={pageItems.find(i => i.id === "selected-contact")}
            chooseItem={pageItems.find(i => i.id === "choose-contact")}
            onUpdate={onUpdate}
            onNavigate={onNavigate}
          />
        )}

        {isTransport && (
          <div className="mm-ws-subform-block">
            <div className="mm-ws-subform-head">
              <div>
                <h3>提送货时间要求</h3>
                <p>选择货物备妥可提时间区间及期望送达时间。</p>
              </div>
            </div>
            <div className="mm-grid-3">
              <DateTimeField
                label="最早备货时间"
                value={draft.readyFrom ?? ""}
                required
                disabled={disabled || busy}
                onChange={iso => onUpdate({ readyFrom: iso })}
              />
              <DateTimeField
                label="最晚提货时间"
                value={draft.readyUntil ?? ""}
                required
                disabled={disabled || busy}
                onChange={iso => onUpdate({ readyUntil: iso })}
              />
              <DateTimeField
                label="期望送达时间"
                value={draft.requestedArrivalAt ?? ""}
                required
                disabled={disabled || busy}
                onChange={iso => onUpdate({ requestedArrivalAt: iso })}
              />
            </div>
          </div>
        )}

        {isService && (
          <div className="mm-ws-subform-block">
            <div className="mm-ws-subform-head">
              <div>
                <h3>服务执行期间</h3>
                <p>选择预计开始与结束时间。</p>
              </div>
            </div>
            <div className="mm-grid-2">
              <DateTimeField
                label="服务开始时间"
                value={draft.serviceFrom ?? ""}
                required
                disabled={disabled || busy}
                onChange={iso => onUpdate({ serviceFrom: iso })}
              />
              <DateTimeField
                label="服务截止时间"
                value={draft.serviceUntil ?? ""}
                required
                disabled={disabled || busy}
                onChange={iso => onUpdate({ serviceUntil: iso })}
              />
            </div>
          </div>
        )}

        <Textarea
          label="托运备注与办理说明"
          placeholder="填写合同结算偏好、优先承运方式或其他需承运企业知悉的说明"
          rows={3}
          value={draft.evidence ?? ""}
          disabled={disabled || busy}
          required
          onChange={e => onUpdate({ evidence: e.target.value })}
        />
      </div>
    );
  }

  // 2. 编辑既有需求草稿明细页
  if (action.id === DEMAND_DRAFT_LINES.action) {
    const isService = context.page.title.includes("服务");
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <DemandLinesEditor
          kind={isService ? "service" : "transport"}
          actionBasis={context.page.actionBasis}
          disabled={disabled || busy}
          onSerialize={(serialized, silentInit) => onUpdate({ [DEMAND_DRAFT_LINES.field]: serialized }, undefined, silentInit)}
        />
        <Textarea
          label="修改原因与说明"
          placeholder="简要说明本次明细调整内容"
          rows={2}
          value={draft.evidence ?? ""}
          disabled={disabled || busy}
          required
          onChange={e => onUpdate({ evidence: e.target.value })}
        />
      </div>
    );
  }

  // 3. 新闻分类订阅
  if (action.id === "save-news-subscription") {
    return (
      <NewsSubscriptionFields
        draft={draft}
        disabled={disabled || busy}
        pageItems={pageItems}
        onUpdate={onUpdate}
      />
    );
  }

  // 4. 资讯兴趣偏好
  if (action.id === "save-preferences") {
    return <PortalPreferencesFields draft={draft} pageItems={pageItems} onUpdate={onUpdate} />;
  }

  // 5. 新增 / 编辑收发地址簿记录
  if (action.id === "save-address") {
    const isCreate = shortRouteId === "profile-address-create";
    return (
      <div style={{ display: "grid", gap: 16 }}>
        <div className="mm-grid-2">
          <Input
            label="联系人姓名"
            placeholder="收发货对接人姓名"
            value={draft.contactName ?? ""}
            disabled={disabled || busy}
            required={isCreate}
            onChange={e => onUpdate({ contactName: e.target.value })}
          />
          <Input
            label="联系电话"
            placeholder="手机或固定电话"
            value={draft.contactPhone ?? ""}
            disabled={disabled || busy}
            required={isCreate}
            onChange={e => onUpdate({ contactPhone: e.target.value })}
          />
        </div>
        <div className="mm-grid-3">
          <Input
            label="省份 / 直辖市"
            placeholder="例如：河南省"
            value={draft.province ?? ""}
            disabled={disabled || busy}
            onChange={e => onUpdate({ province: e.target.value })}
          />
          <Input
            label="城市"
            placeholder="例如：郑州市"
            value={draft.city ?? ""}
            disabled={disabled || busy}
            onChange={e => onUpdate({ city: e.target.value })}
          />
          <Input
            label="区 / 县"
            placeholder="例如：管城回族区"
            value={draft.district ?? ""}
            disabled={disabled || busy}
            onChange={e => onUpdate({ district: e.target.value })}
          />
        </div>
        <Input
          label="街道门牌 / 场站详细地址"
          placeholder="请输入准确的仓库、铁路货场、码头或街道门牌地址"
          value={draft.street ?? ""}
          disabled={disabled || busy}
          required={isCreate}
          onChange={e => onUpdate({ street: e.target.value })}
        />
        <div className="mm-grid-2">
          <Input
            label="地址简称标签（选填）"
            placeholder="例如：华中成品仓 / 二号站台"
            value={draft.label ?? ""}
            disabled={disabled || busy}
            onChange={e => onUpdate({ label: e.target.value })}
          />
          <Input
            label="邮政编码（选填）"
            placeholder="6 位邮编"
            value={draft.postalCode ?? ""}
            disabled={disabled || busy}
            onChange={e => onUpdate({ postalCode: e.target.value })}
          />
        </div>
        <Textarea
          label="进场与装卸备注（选填）"
          placeholder="例如：园区限高、收货作业时间窗或门岗预约要求"
          rows={2}
          value={draft.notes ?? ""}
          disabled={disabled || busy}
          onChange={e => onUpdate({ notes: e.target.value })}
        />
      </div>
    );
  }

  // 6. 公开班期预订申请
  if (action.id === "request-booking") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <div className="mm-grid-2">
          <Input
            label="业务联系人"
            placeholder="订舱对接人姓名"
            value={draft.contactName ?? ""}
            disabled={disabled || busy}
            required
            onChange={e => onUpdate({ contactName: e.target.value })}
          />
          <Input
            label="联系电话"
            placeholder="用于接收配额核定通知"
            value={draft.contactPhone ?? ""}
            disabled={disabled || busy}
            required
            onChange={e => onUpdate({ contactPhone: e.target.value })}
          />
        </div>

        <div className="mm-ws-subform-block">
          <div className="mm-ws-subform-head">
            <div>
              <h3>申请舱位 / 配额数量</h3>
              <p>按本班次支持的计量口径填写其中一项或多项需求。</p>
            </div>
          </div>
          <div className="mm-grid-3">
            <Input label="重量（吨）" placeholder="如：60" value={draft.tonne ?? ""} disabled={disabled || busy} onChange={e => onUpdate({ tonne: e.target.value })} />
            <Input label="标准箱位（TEU）" placeholder="如：2" value={draft.teu ?? ""} disabled={disabled || busy} onChange={e => onUpdate({ teu: e.target.value })} />
            <Input label="铁路车皮数" placeholder="如：1" value={draft.wagon ?? ""} disabled={disabled || busy} onChange={e => onUpdate({ wagon: e.target.value })} />
            <Input label="体积（m³）" placeholder="如：45" value={draft.m3 ?? ""} disabled={disabled || busy} onChange={e => onUpdate({ m3: e.target.value })} />
            <Input label="件数" placeholder="如：120" value={draft.piece ?? ""} disabled={disabled || busy} onChange={e => onUpdate({ piece: e.target.value })} />
            <Input label="车辆数" placeholder="按班次可申请车辆数填写" value={draft.vehicle ?? ""} disabled={disabled || busy} onChange={e => onUpdate({ vehicle: e.target.value })} />
            <Input label="重量（千克 kg）" placeholder="航空散货适用" value={draft.kg ?? ""} disabled={disabled || busy} onChange={e => onUpdate({ kg: e.target.value })} />
          </div>
        </div>

        <div className="mm-grid-2">
          <Textarea
            label="货物名称与包装说明"
            placeholder="说明货物品名、件重尺寸与包装形态"
            rows={3}
            value={draft.cargoDescription ?? ""}
            disabled={disabled || busy}
            required
            onChange={e => onUpdate({ cargoDescription: e.target.value })}
          />
          <Textarea
            label="装卸及运输衔接要求"
            placeholder="说明预计进港/进站时间、箱型要求或关联订单说明"
            rows={3}
            value={draft.customerRequirements ?? ""}
            disabled={disabled || busy}
            required
            onChange={e => onUpdate({ customerRequirements: e.target.value })}
          />
        </div>

        <Textarea
          label="申请补充依据"
          placeholder="填写订舱备注说明"
          rows={2}
          value={draft.evidence ?? ""}
          disabled={disabled || busy}
          required
          onChange={e => onUpdate({ evidence: e.target.value })}
        />
      </div>
    );
  }

  // 7. 通用字段智能升级（日期时间选择器、枚举下拉框、多列紧凑编排）
  return (
    <div style={{ display: "grid", gap: 14 }}>
      {fields.map(field => {
        const fieldContext: ClientActionFieldContext = {
          ...context,
          disabled: disabled || busy,
          action,
          field,
          values: draft,
          setValue: value => onUpdate({ [field.name]: value }),
          setFields: onUpdate,
          onActivityChange: next => onFieldActivity(field.name, next),
        };
        if (action.id === "submit-invoice" && ["lineAmounts", "net", "tax", "gross"].includes(field.name)) {
          return field.name === "lineAmounts" ? <AmountFields key={field.name} context={fieldContext} update={onUpdate} /> : null;
        }
        if (action.id === "decide-statement-lines" && field.name === "lines") {
          return <AmountFields key={field.name} context={fieldContext} update={onUpdate} />;
        }
        const custom = renderField?.(fieldContext);
        if (custom !== undefined) {
          return (
            <div key={field.name} className="mm-ws-custom-field">
              {custom}
            </div>
          );
        }

        if (shortRouteId === "transport-project-confirm" && field.name === "schedule") {
          return <ProjectSchedule key={field.name} segments={context.page.items} value={draft.schedule ?? ""}
            disabled={disabled || busy} onChange={schedule => onUpdate({ schedule })} />;
        }

        if (action.id === "grant-receipt-authority" && field.name.startsWith("pickup") && !pageItems.some(item => item.id === "pickup")) return null;
        const choices = transportChoices(action.id, field.name);
        if (choices) {
          return <Select key={field.name} label={choices.label} placeholder="请选择" value={draft[field.name] ?? ""}
            disabled={disabled || busy} required={field.required || field.name === "pickupCredentialType"}
            options={choices.values.map(value => ({ value, label: value }))}
            onValueChange={value => onUpdate({ [field.name]: value })} />;
        }

        if (DATETIME_FIELD_NAMES.has(field.name)) {
          return (
            <DateTimeField
              key={field.name}
              label={cleanFieldLabel(field.label[locale], field.required).replace(/（含时区，如[^）]+）/u, "")}
              value={draft[field.name] ?? ""}
              required={field.required}
              disabled={disabled || busy}
              onChange={iso => onUpdate({ [field.name]: iso })}
            />
          );
        }

        if (field.name === "cycle") {
          return (
            <Select
              key={field.name}
              label="发运生成周期"
              value={draft.cycle ?? ""}
              placeholder={context.request.params.id ? "保留原周期" : "请选择生成周期"}
              required={!context.request.params.id}
              disabled={disabled || busy}
              onValueChange={val => onUpdate({ cycle: val })}
              options={[
                { value: "每日", label: "每日定期发运" },
                { value: "每周", label: "每周定期发运" },
                { value: "每月", label: "每月定期发运" },
              ]}
            />
          );
        }

        if (field.name === "method" && action.id === "register-customer-signature") {
          return (
            <Select
              key={field.name}
              label="签署凭证方式"
              value={draft.method ?? ""}
              placeholder="请选择实际签署凭证"
              required
              disabled={disabled || busy}
              onValueChange={val => onUpdate({ method: val })}
              options={[
                { value: "纸签", label: "纸质合同盖章签署" },
                { value: "外部电子签", label: "外部合规电子签章" },
              ]}
            />
          );
        }

        if (field.name === "state" && action.id === "progress-cooperation") {
          return (
            <Select
              key={field.name}
              label="任务执行状态"
              value={draft.state || "working"}
              disabled={disabled || busy}
              onValueChange={val => onUpdate({ state: val })}
              options={[
                { value: "working", label: "实施推进中" },
                { value: "completed", label: "已完成交付" },
              ]}
            />
          );
        }

        const required = field.required || (action.id === "save-recurring-template" && !context.request.params.id && ["title", "batchCount"].includes(field.name))
          || (action.id === "grant-receipt-authority" && field.name.startsWith("pickup"));
        const niceLabel = cleanFieldLabel(field.label[locale], required);
        return (
          <Fragment key={field.name}>
            {field.kind === "textarea" ? (
              <Textarea
                label={niceLabel}
                name={field.name}
                rows={3}
                value={draft[field.name] ?? ""}
                disabled={disabled || busy}
                required={required}
                maxLength={field.maxLength}
                onChange={e => onUpdate({ [field.name]: e.target.value })}
              />
            ) : (
              <Input
                label={niceLabel}
                name={field.name}
                value={draft[field.name] ?? ""}
                disabled={disabled || busy}
                required={required}
                maxLength={field.maxLength}
                onChange={e => onUpdate({ [field.name]: e.target.value })}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
