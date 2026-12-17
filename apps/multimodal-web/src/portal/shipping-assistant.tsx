/** 本页按明确字段整理运输需求。对话仅在本次编辑内生效，不发模型、不自动报价、保存或提交。 */
import { createContext, useContext, useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/registry/components/button/button";
import { ChatThread, type ChatMessage } from "@/registry/components/chat-thread/chat-thread";

export const ShippingPrompt = createContext("");
const units = { 吨:"tonne", 千克:"kg", 公斤:"kg", 件:"piece", 集装箱:"container", 车:"vehicle", 立方米:"m3" };
const questions = { origin:"从哪里发货？", destination:"货物送到哪里？", title:"货物名称是什么？", quantity:"托运数量和单位是多少？例如 20 吨。" };
type Key = keyof typeof questions;
type Input = Partial<Record<Key | "unit",string>>;
const participants = [{id:"customer",name:"货主"}, {id:"guide",name:"发货助手"}];
const message = (authorId: string,text: string): ChatMessage => ({ id:crypto.randomUUID(), authorId, text, createdAt:Date.now() });
const clean = (s?:string) => s?.trim().replace(/[，。！、,.!?]+$/u,"").trim();
const nextKey = (v:Input) => (Object.keys(questions) as Key[]).find(k=>!v[k]);

function collect(raw:string, previous:Input) {
  const text = clean(raw) ?? "", next = {...previous};
  const quantities = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(立方米|千克|公斤|吨|件|集装箱|箱|车)/gu)];
  const qty = quantities[0];
  const invalid = (reply:string) => ({next:{...previous,quantity:undefined,unit:undefined},reply});
  if (!qty && /[0-9]/u.test(text) && !/(?:货名|货物|发货地|起点|收货地|终点)\s*[:：是]/u.test(text))
    return invalid("请把数量和单位一起写出，例如 20 吨。");
  if (quantities.length > 1) return invalid("有多项货物，请在下方逐行填写，避免把不同货物合并。");
  if (qty && (!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(qty[1]) || Number(qty[1]) <= 0 ||
    /[-−—~～+负约近至到.多半\d]\s*$/.test(text.slice(0,qty.index)) || /\d[,，]\d{3}/.test(text) ||
    /^(多|左右|以上|以下|以内|上下|到\d|至\d)/.test(text.slice(qty.index!+qty[0].length))))
    return invalid("请给出一个确定的正数和单位，例如 20 吨。");
  if (qty?.[2]==="箱") return invalid("箱装货物请按件填写，整箱运输请写明集装箱数量。");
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
  const summary = [next.origin && "发货地 "+next.origin,next.destination && "收货地 "+next.destination,
    next.title && "货物 "+next.title,next.quantity && next.quantity+next.unit].filter(Boolean).join(" · ");
  const missing = nextKey(next);
  return { next, reply:(summary ? summary + "\n" : "") + (missing ? questions[missing] :
    "请核对后填入草稿。详细地址、时间、联系人和运输条件还需在表单中确认。") };
}

export function ShippingAssistant({ disabled, apply }: { disabled:boolean; apply(v:{title:string;quantity:string;unit:string;origin:string;destination:string}):string }) {
  const prompt = useContext(ShippingPrompt);
  const [initial] = useState(() => prompt ? collect(prompt,{}) : undefined);
  const [values,setValues] = useState<Input>(initial?.next ?? {});
  const [messages,setMessages] = useState<ChatMessage[]>(()=>initial
    ? [message("customer",prompt),message("guide",initial.reply)]
    : [message("guide","请描述发货需求，例如「从上海到武汉，20吨钢材」。也可以逐项回答。")]);
  const [applied,setApplied] = useState("");
  return <section className="mm-shipping-assist" aria-label="对话发货">
    <div className="mm-assistant-head"><strong><Sparkles size={16}/> 对话发货</strong>
      <Button type="button" size="sm" variant="ghost" onClick={() => {
        setValues({}); setApplied(""); setMessages([message("guide",questions.origin)]);
      }}>重新填写</Button>
    </div>
    <div className="mm-shipping-thread">
      <ChatThread participants={participants} currentUserId="customer" messages={messages} locale="zh-CN" label="发货对话"
        placeholder="输入发货地、收货地和货物" reactions={[]} allowAttachments={false} composer={!disabled}
        onSend={({text})=>{
          if (disabled || !text.trim()) return;
          const {next,reply} = text.length > 240 ? {next:values,reply:"请分次输入，每次不超过 240 字。"} : collect(text,values);
          setValues(next); setApplied("");
          setMessages(old=>[...old.slice(-10),message("customer",text.slice(0,240)),message("guide",reply)]);
        }}/>
    </div>
    <div className="mm-assistant-foot">
      <span role="status">{applied || "仅整理本次输入，确认后填入空白项。"}</span>
      {!nextKey(values) && !applied && <Button type="button" disabled={disabled} size="sm" onClick={()=>{
        if (!values.origin || !values.destination || !values.title || !values.quantity || !values.unit) return;
        setApplied(apply({origin:values.origin,destination:values.destination,title:values.title,quantity:values.quantity,unit:units[values.unit as keyof typeof units]}));
      }}>确认填入草稿</Button>}
    </div>
  </section>;
}
