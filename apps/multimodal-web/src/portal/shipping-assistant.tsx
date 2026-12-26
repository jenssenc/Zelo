/** 本页按明确字段整理运输需求。对话仅在本次编辑内生效，不发模型、不自动报价、保存或提交。 */
import { createContext, useContext, useState } from "react";
import { isoToLocalInput, localInputToIso } from "./shipping-time";
import { Sparkles } from "lucide-react";
import { Button } from "@/registry/components/button/button";
import { ChatThread, type ChatMessage } from "@/registry/components/chat-thread/chat-thread";

export const ShippingPrompt = createContext("");
const units = { 吨:"tonne", 千克:"kg", 公斤:"kg", 件:"piece", 集装箱:"container", 车:"vehicle", 立方米:"m3" };
const questions = { origin:"从哪里发货？", destination:"货物送到哪里？", title:"货物名称是什么？", quantity:"托运数量和单位是多少？例如 20 吨。" };
type Key = keyof typeof questions;
const conditions = { 危险品: "dangerousGoods", 冷链: "coldChain", 超限: "oversize" } as const;
const windows = { 最早备货: "readyFrom", 最晚提货: "readyUntil", 期望送达: "requestedArrivalAt" } as const;
const indicators = { 是: "yes", 否: "no", 待核: "unknown" } as const;
type WindowKey = typeof windows[keyof typeof windows];
type Flag = typeof conditions[keyof typeof conditions];
type Extra = Partial<Record<WindowKey | Flag | "category" | "specialRequirements" | "weightTonnes" | "volumeM3", string>>;
type Input = Partial<Record<Key | "unit", string>> & Extra;
export type ShippingValues = {
  origin: string; destination: string; schedule: Pick<Extra, WindowKey>;
  cargo: { title: string; quantity: string; unit: string } & Omit<Extra, WindowKey>;
};
const participants = [{id:"customer",name:"货主"}, {id:"guide",name:"发货助手"}];
const message = (authorId: string,text: string): ChatMessage => ({ id:crypto.randomUUID(), authorId, text, createdAt:Date.now() });
const clean = (s?:string) => s?.trim().replace(/[，。！、,.!?]+$/u,"").trim();
const nextKey = (v:Input) => (Object.keys(questions) as Key[]).find(k=>!v[k]);

function collectShipment(raw:string, previous:Input) {
  const text = clean(raw) ?? "", next = {...previous};
  const quantities = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(立方米|千克|公斤|吨|件|集装箱|箱|车)/gu)];
  const qty = quantities[0];
  const invalid = (reply:string) => ({next:{...previous,quantity:undefined,unit:undefined},reply});
  if (!qty && /[0-9]/u.test(text) && !/(?:货名|货物|发货地|起点|收货地|终点)\s*[:：是]/u.test(text))
    return invalid("请把数量和单位一起写出，例如 20 吨。");
  if (quantities.length > 1) return invalid("有多项货物，请在下方逐行填写，避免把不同货物合并。");
  if (qty && (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(qty[1]) || Number(qty[1]) <= 0 ||
    /[-−—~～+负约近至到.多半\d]\s*$/.test(text.slice(0,qty.index)) || /\d[,，]\d{3}/.test(text) ||
    /^(多|左右|以上|以下|以内|上下|到\d|至\d)/.test(text.slice(qty.index!+qty[0].length))))
    return invalid("请给出一个确定的正数和单位，例如 20 吨。");
  if (qty?.[2]==="箱") return invalid("箱装货物请按件填写，整箱运输请写明集装箱数量。");
  if (qty && ["件", "集装箱", "车"].includes(qty[2]) && /\.\d*[1-9]/.test(qty[1]))
    return invalid("件、集装箱和整车请填写整数，其他计量单位请按原数量和单位填写。");
  const sentence = text.replace(/^(?:请帮我|帮我|我想|我要|需要)?(?:发货|托运|运输|发运)?[：:，, ]*/u,"");
  // 先隔离数量与货名，再解析线路，以免把中间的货物误当成地名。
  const normalized = qty ? sentence.replace(qty[0],"#") : sentence;
  const route = normalized.match(/(?:从|^)([^，,。；\s#\d]{2,30}?)(?:(?:发|运|送|托运)?\s*#\s*([^，,。；\s#]*?))?\s*(?:送到|发往|发到|运到|到|至|→)\s*([^，,。；\s#\d]{2,30}?)(?=发货|运输|托运|[，,。；\s#]|$)/u);
  if (route) { next.origin = route[1]; next.destination = route[3]; }
  if (qty) {
    next.quantity = qty[1]; next.unit = qty[2];
    const left = normalized.replace(route?.[0] ?? "","").replace(/^[，,；。\s]+|[，,；。\s]+$/gu,"");
    const cargo = clean(route?.[2] || left.match(/^(?:发|运|送|托运|货物[:：]?|货名[:：]?)?\s*#\s*([^，,。；#]+)$/u)?.[1]
      || left.match(/^([^，,。；#]+?)\s*#$/u)?.[1]);
    if (cargo && cargo.length <= 40 && !/^(?:数量|共|重|托运|发货|发|送|运|有|总计|合计|我要发|改成|改为)$|到|从|[:：]/u.test(cargo)) next.title = cargo;
  }
  for (const part of text.split(/[，,；。\n]/u)) {
    const field = part.trim().match(/^(发货地|起点|收货地|终点|货物|货名)\s*[:：是]\s*(.{1,60})$/u);
    if (field) next[/发货地|起点/.test(field[1])?"origin":/收货地|终点/.test(field[1])?"destination":"title"] = field[2].trim();
  }
  const waiting = nextKey(previous);
  if (!route && !qty && !/^(发货地|起点|收货地|终点|货物|货名)\s*[:：是]/u.test(text) && waiting && waiting !== "quantity"
    && text.length <= 40 && !/[，,。；:：?\d]/.test(text) && !/发货|查询|你好|帮助|托运|下单|运输需求|运送|发运|[？]/.test(text)) next[waiting]=text;
  return { next, reply: "" };
}

// 附加约束只采用货主明确标注的字段，避免把特殊要求中的温度、时刻和重量当作托运数量。
function collect(raw: string, previous: Input): { next: Input; reply: string; issue?: boolean } {
  const shipment: string[] = [];
  const patch: Extra = {};
  const seen = new Set<string>();
  const invalid = (reply: string) => ({ next: previous, reply, issue: true });
  for (const part of raw.split(/[，,；;。\n]/u)) {
    const field = part.trim().match(/^(危险品|冷链|超限|品类|特殊要求|最早备货|最晚提货|期望送达|总重|体积)\s*[:：]\s*(.*)$/u);
    if (!field) { shipment.push(part); continue; }
    // 运输属性须显式选择，未说明的状态保留待核。
    const [, label, value] = field;
    if (seen.has(label)) return invalid("本次有多处" + label + "，请核对并只填写一项。");
    seen.add(label);
    if (!value) return invalid("请补充" + label + "。");
    if (Object.hasOwn(conditions, label)) {
      if (!Object.hasOwn(indicators, value)) return invalid(label + "请填是、否或待核。");
      patch[conditions[label as keyof typeof conditions]] = indicators[value as keyof typeof indicators];
    } else if (Object.hasOwn(windows, label)) {
      const iso = localInputToIso(value.replace(" ", "T"));
      if (!iso) return invalid(label + "请按设备时区填写完整年月日和时分，例如 2027-01-15 09:30。");
      patch[windows[label as keyof typeof windows]] = iso;
    } else if (label === "总重" || label === "体积") {
      const amount = value.match(/^((?:0|[1-9]\d{0,11})(?:\.\d{1,6})?)\s*(吨|立方米)$/u);
      const unit = label === "总重" ? "吨" : "立方米";
      if (!amount || amount[2] !== unit || !/[1-9]/.test(amount[1])) return invalid(label + "请按" + unit + "填写正数并带上单位。");
      patch[label === "总重" ? "weightTonnes" : "volumeM3"] = amount[1];
    } else {
      if (label === "品类" && value.length > 160) return invalid("货物品类最多 160 字。");
      patch[label === "品类" ? "category" : "specialRequirements"] = value;
    }
  }
  const text = shipment.join("，").replace(/^[，\s]+|[，\s]+$/gu, "");
  if (!text && !Object.keys(patch).length) return invalid("请补充发货资料。");
  const {next, reply} = text ? collectShipment(text, previous) : { next: previous, reply: "" };
  if (reply) return { next, reply, issue: true };
  if (text && !Object.keys(patch).length && !nextKey(previous) && JSON.stringify(next) === JSON.stringify(previous))
    return invalid("没能识别新的资料。请用字段名补充，例如「货名：钢卷」或「冷链：待核」。");
  const values = { ...next, ...patch };
  const start = values.readyFrom;
  if (start && ((values.readyUntil && values.readyUntil <= start) || (values.requestedArrivalAt && values.requestedArrivalAt <= start)))
    return { next: values, reply: "最晚提货和期望送达都要晚于最早备货时间。请更正有冲突的时刻。", issue: true };
  const missing = nextKey(values);
  return { next: values, reply: missing ? questions[missing] : "请核对下方资料。可以补充品类、时窗和运输条件，也可以先填入草稿再修改。" };
}

function summary(v: Input) {
  const flags = Object.entries(conditions).map(([label, key]) => label + (v[key] === "yes" ? "是" : v[key] === "no" ? "否" : "待核"));
  const times = Object.entries(windows).map(([label, key]) => v[key] && label + " " + isoToLocalInput(v[key]).replace("T", " "));
  return [v.origin && "发货地 " + v.origin, v.destination && "收货地 " + v.destination, v.title && "货物 " + v.title,
    v.quantity && v.quantity + v.unit, v.category && "品类 " + v.category, v.weightTonnes && "总重 " + v.weightTonnes + " 吨",
    v.volumeM3 && "体积 " + v.volumeM3 + " 立方米", ...flags, v.specialRequirements && "特殊要求 " + v.specialRequirements,
    ...times].filter(Boolean).join(" · ");
}

export function ShippingAssistant({ disabled, apply }: { disabled:boolean; apply(v: ShippingValues):string }) {
  const prompt = useContext(ShippingPrompt);
  const [initial] = useState(() => prompt ? collect(prompt,{}) : undefined);
  const [values,setValues] = useState<Input>(initial?.next ?? {});
  const [messages,setMessages] = useState<ChatMessage[]>(()=>initial
    ? [message("customer",prompt),message("guide",initial.reply)]
    : [message("guide","请描述发货需求，例如「从上海到武汉，20吨钢材」。也可以逐项回答。")]);
  const [applied,setApplied] = useState("");
  const [issue, setIssue] = useState(initial?.issue ?? false);
  return <section className="mm-shipping-assist" aria-label="对话发货">
    <div className="mm-assistant-head"><strong><Sparkles size={16}/> 对话发货</strong>
      <Button type="button" size="sm" variant="ghost" onClick={() => {
        setValues({}); setApplied(""); setIssue(false); setMessages([message("guide",questions.origin)]);
      }}>重新填写</Button>
    </div>
    <div className="mm-shipping-thread">
      <ChatThread participants={participants} currentUserId="customer" messages={messages} locale="zh-CN" label="发货对话"
        placeholder="输入发货地、收货地和货物" reactions={[]} allowAttachments={false} composer={!disabled}
        onSend={({text})=>{
          if (disabled || !text.trim()) return;
          const {next,reply,issue} = text.length > 240 ? {next:values,issue:true,reply:"请分次输入，每次不超过 240 字。"} : collect(text,values);
          setValues(next); setIssue(!!issue); setApplied("");
          setMessages(old=>[...old.slice(-10),message("customer",text.slice(0,240)),message("guide",reply)]);
        }}/>
    </div>
    <p>按设备时区（{Intl.DateTimeFormat().resolvedOptions().timeZone}）填写最早备货、最晚提货和期望送达时间。可分次补充，如「最早备货：2027-01-15 09:30，冷链：是，特殊要求：保持 2 至 8 度」。</p>
    {Object.values(values).some(Boolean) && <p aria-live="polite"><strong>待核资料</strong>　{summary(values)}</p>}
    <div className="mm-assistant-foot">
      <span role="status">{applied || "仅整理本次输入，确认后填入空白项。"}</span>
      {!issue && !nextKey(values) && !applied && <Button type="button" disabled={disabled} size="sm" onClick={()=>{
        if (!values.origin || !values.destination || !values.title || !values.quantity || !values.unit) return;
        const {origin, destination, title, quantity, unit, readyFrom, readyUntil, requestedArrivalAt, ...extra} = values;
        setApplied(apply({ origin, destination, schedule: {readyFrom, readyUntil, requestedArrivalAt},
          cargo: {...extra, title, quantity, unit:units[unit as keyof typeof units]} }));
      }}>确认填入草稿</Button>}
    </div>
  </section>;
}
