/** 从当前授权页恢复本人选择和待补材料。提交仍使用原端口，由服务端复核版本及文件归属。 */
import { z } from "zod";
import { CooperationTask, PortalPreference, PortalReference, PortalRevision } from "@rental-os/multimodal-core/portal-contracts";
import type { ClientPageData } from "@rental-os/platform-client-contracts";
import { Alert } from "@/registry/components/alert/alert";
import { Button } from "@/registry/components/button/button";
import { ChipGroup } from "@/registry/components/chip-group/chip-group";
import { Input } from "@/registry/components/input/input";
import { Select } from "@/registry/components/select/select";
import { Textarea } from "@/registry/components/textarea/textarea";
import type { ShipperStructuredFieldsProps } from "./shipper-forms";

type Fields = Pick<ShipperStructuredFieldsProps, "draft" | "disabled" | "onUpdate" | "context">;
const newsSource = z.object({ revision: PortalRevision, stopOnly: z.boolean() });
const interestSource = z.object({ preference: PortalPreference.pick({ enabled: true, categoryIds: true }) });
const taskSource = PortalReference.extend({ taskId: CooperationTask.shape.id,
  progress: CooperationTask.pick({ completionEvidence: true, delayReason: true }) });
const materialsSource = PortalReference.extend({ materialNames: z.array(z.string().min(1).max(200)).max(30) });
function basis(page: ClientPageData): unknown {
  try { return JSON.parse(page.actionBasis ?? "null"); } catch { return null; }
}
export function portalInitialValues(action: string, { page, request }: Fields["context"]): Record<string, string> {
  if (action === "save-preferences") {
    const original = interestSource.safeParse(basis(page)).data?.preference;
    if (original) return { enabled: original.enabled ? "是" : "否", categoryIds: original.categoryIds.join("\n") };
  }
  if (action === "supplement-cooperation") {
    const original = page.items.find(row => row.id === "proposal")?.detail;
    if (original) return { proposal: original };
  }
  if (action === "progress-cooperation") {
    const original = taskSource.safeParse(basis(page)).data;
    if (original && original.id === request.params.id && original.taskId === request.params.taskId) return original.progress;
  }
  return {};
}

function CategoryChoices({ disabled, draft, context: { page }, onUpdate, news }: Fields & { news: boolean }) {
  const choices = page.items.filter(item => PortalReference.shape.id.safeParse(item.id).success);
  const selected = (draft.categoryIds ?? "").split(news ? "," : "\n").filter(Boolean);
  const missing = selected.filter(id => !choices.some(item => item.id === id));
  const change = (ids: string[]) => onUpdate({ categoryIds: ids.join(news ? "," : "\n") });
  return <div className="mm-form-stack">
    {missing.length > 0 && <Alert tone="warning" title="部分原分类当前不可选">
      请核对后再移除这 {missing.length} 项。保留时，原服务会重新核对可用范围。
      <Button type="button" size="sm" variant="secondary" disabled={disabled}
        onClick={() => change(selected.filter(id => !missing.includes(id)))}>移除不可选分类</Button>
    </Alert>}
    {choices.length ? <fieldset disabled={disabled} style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}>
      <ChipGroup label={"关注分类（已选 " + selected.length + " / 30）"} value={selected}
        options={choices.map(c => ({ value: c.id, label: choices.filter(row => row.title === c.title).length > 1 ? c.title + " · " + c.id : c.title }))}
        onValueChange={ids => { if (ids.length <= 30) change(ids); }} />
    </fieldset> : <p>暂无可选分类。</p>}
  </div>;
}

export function NewsSubscriptionFields(props: Fields) {
  const { draft, disabled, context: { page, request }, onUpdate } = props;
  const source = newsSource.safeParse(basis(page)).data;
  const selected = page.items.filter(row => row.status === "已选择" && PortalReference.shape.id.safeParse(row.id).success);
  // “全部”也会把每个可见分类标成已选择，不能把它等同于一份合法的指定分类清单。
  const ids = selected.length <= 30 ? selected.map(item => item.id).join(",") : "";
  const origin = page.items.find(row => row.id === request.params.categoryId && PortalReference.shape.id.safeParse(row.id).success);
  const state = page.items.find(row => row.id === "state");
  const enabled = state?.title === "已订阅新闻" || state?.title === "原新闻订阅已启用";
  const mode = draft.enabled === "停用" ? "pause" : draft.categoryMode === "名称" ? "all" : draft.categoryMode === "编号" ? "some" : "";
  const options = [
    ...(!source?.stopOnly && page.items.some(row => PortalReference.shape.id.safeParse(row.id).success)
      ? [{ value: "some", label: "仅订阅勾选分类" }, { value: "all", label: "订阅全部分类（含新增分类）" }] : []),
    ...(enabled ? [{ value: "pause", label: "停用订阅并保留原分类" }] : []),
  ];
  if (!source || !state || !options.length) return <p role="status">当前没有可调整的订阅，请稍后重新读取。</p>;
  return <div className="mm-form-stack">
    {selected.length > 0 && <div>当前已选的可见分类为 {selected.map(row => row.title).join("、")}。保存指定分类后仅订阅本次勾选项。</div>}
    {request.params.categoryId && !source.stopOnly && <div>{origin ? "来自「" + origin.title + "」，请核对订阅范围。" : "来源分类当前不可选，请核对后再保存。"}</div>}
    <Select label="本次订阅调整" value={mode} required disabled={disabled} placeholder="请选择订阅范围或停用" options={options}
      onValueChange={value => onUpdate(value === "pause" ? { enabled: "停用", categoryMode: "", categoryIds: "" }
        : value === "all" ? { enabled: "订阅", categoryMode: "名称", categoryIds: "全部" }
        : { enabled: "订阅", categoryMode: "编号", categoryIds: ids })} />
    {mode === "some" && <>
      {selected.length > 30 && <p>当前可见分类超过 30 项，请明确勾选要保留的分类。</p>}
      <CategoryChoices {...props} news />
      {!draft.categoryIds && <p role="status">请至少选择一个分类。</p>}
    </>}
  </div>;
}

export function PortalPreferencesFields(props: Fields) {
  const { draft, disabled, context: { page }, onUpdate } = props;
  if (!interestSource.safeParse(basis(page)).success) return <p role="status">未读到原兴趣设置，暂不能更改。</p>;
  return <div className="mm-form-stack">
    <Select label="资讯推荐排序方式" value={draft.enabled ?? ""} required disabled={disabled}
      options={[{ value: "是", label: "按本人兴趣排序" }, { value: "否", label: "使用公共顺序，保留所选分类" }]}
      onValueChange={enabled => onUpdate({ enabled })} />
    <CategoryChoices {...props} news={false} />
  </div>;
}

/** 附件控件也使用原有逐行格式。用户调整任一必填项时保留其他说明及已经关联的附件。 */
export function CooperationMaterials({ draft, context: { page, request }, onUpdate, disabled }: Fields) {
  const original = materialsSource.safeParse(basis(page)).data;
  const names = original?.materialNames ?? [];
  const lines = draft.materials ? draft.materials.split("\n") : [];
  const forName = (name: string) => lines.filter(line => line.startsWith(name + "："));
  const other = lines.filter(line => !names.some(name => line.startsWith(name + "：")));
  const editable = original && original.id === request.params.id && new Set(names).size === names.length
    && names.every(name => !/[：\r\n]/u.test(name) && forName(name).length <= 1);
  const update = (rows: string[]) => onUpdate({ materials: rows.join("\n") });
  return <section className="mm-form-stack">
    {editable && names.map(name => <Input key={name} label={name + " · 材料说明"} required disabled={disabled}
      value={forName(name)[0]?.slice(name.length + 1) ?? ""} maxLength={2000}
      onChange={event => update([...lines.filter(line => !line.startsWith(name + "：")), name + "：" + event.target.value])} />)}
    <Textarea label={(editable && names.length ? "其他材料" : "材料") + "（每行填写材料名称：说明）"} rows={3}
      value={editable ? other.join("\n") : draft.materials ?? ""} disabled={disabled} maxLength={12000}
      onChange={event => update([...(editable ? names.flatMap(forName) : []), event.target.value])} />
    {request.params.revision === undefined && <p>同名补件将替换原材料，请一并核对本项要保留的文件。</p>}
  </section>;
}
