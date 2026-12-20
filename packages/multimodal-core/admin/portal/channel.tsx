/** 站点渠道只维护公开资料，颜色只通过官网公开版本生效。保存与发布使用原操作恢复。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, CorePage, Form, Input, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ColorPicker, FormSection, Tabs } from "@rental-os/platform-admin/ui";
import { effectiveWebsiteBrand, WebsiteChannel, WebsiteChannelView, websiteChannelId } from "../../src/portal/contracts";
import { field } from "./fields";
import { permit, PortalOperationState, usePortalNavigation, usePortalOperation } from "./shared";

const path = "/portal/website-channel";
const tabs = [{ key: "brand", label: "品牌与站点" }, { key: "home", label: "首页与公告" }, { key: "sections", label: "栏目文案" }, { key: "routes", label: "联运通道" },
  { key: "faq", label: "常见问题" }, { key: "contact", label: "联系与备案" }];
function asset(name: (string | number)[], label: string) {
  return <Form.Item name={name} label={label} extra="本站图片路径，如 /branding/logo.png"
    rules={[{ validator: async (_, value) => {
      if (value !== undefined && !WebsiteChannel.shape.logo.safeParse(value).success) throw new Error("请使用 /branding/ 下的 PNG、JPG 或 WebP 文件");
    } }]}><Input maxLength={160} /></Form.Item>;
}
export function ChannelPage() {
  const { queryKey, request } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "website-channel"], meta: { liveRefresh: false },
    refetchOnWindowFocus: false, queryFn: async ({ signal }) => WebsiteChannelView.parse(await request(path, { signal })) });
  return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <ChannelForm key={JSON.stringify(queryKey)} initial={query.data}
      reload={async () => (await query.refetch({ throwOnError: true })).data!} />}
  </QueryState>;
}
type View = ReturnType<typeof WebsiteChannelView.parse>;
function BrandPreviewImage({ src, backup, mark }: { src: string; backup?: string; mark?: string }) {
  const [image, setImage] = useState(src);
  if (!image) return mark ? <strong>{mark}</strong> : null;
  return <img key={image} src={image} height={mark ? 32 : 18} style={{ maxWidth: mark ? 110 : 18, objectFit: "contain" }}
    alt={mark ? "品牌标志" : "浏览器图标"} onError={() => setImage(image === src && backup !== src ? backup || "" : "")} />;
}

function ChannelForm({ initial, reload }: { initial: View; reload(): Promise<View> }) {
  const [model, setModel] = useState(initial), [tab, setTab] = useState("brand");
  const [form] = Form.useForm<WebsiteChannel>();
  const brand = Form.useWatch("brandName",form);
  const color = Form.useWatch("themeColor",form);
  const mark = Form.useWatch("mark",form);
  const logo = Form.useWatch("logo", form);
  const favicon = Form.useWatch("favicon", form);
  const draftImage = (value: string | undefined) => {
    const asset = WebsiteChannel.shape.logo.safeParse(value);
    return asset.success ? asset.data : "";
  };
  const preview = effectiveWebsiteBrand({ ...model.draft,
    brandName: brand?.trim() || model.draft.brandName, mark: mark?.trim() || model.draft.mark,
    logo: draftImage(logo ?? model.draft.logo), favicon: draftImage(favicon ?? model.draft.favicon),
    themeColor: color !== undefined && WebsiteChannel.shape.themeColor.safeParse(color).success ? color : model.draft.themeColor,
  }, model.tenantBrand);
  const inherited = [model.tenantBrand?.brandName && "名称", model.tenantBrand?.logo && "标志",
    model.tenantBrand?.favicon && "浏览器图标", !(color ?? model.draft.themeColor) && model.tenantBrand?.themeColor && "品牌色"]
    .filter(Boolean).join("、");
  const { can } = usePortalNavigation(), op = usePortalOperation(websiteChannelId);
  const busy = op.busy || !op.ready || op.unknown || Boolean(op.receipt);
  const editor = useCoreForm({ form, permissions: permit("portal:manage"), disabled: busy || !can("portal:manage"),
    onSave: async (values: WebsiteChannel) => {
      const parsed = WebsiteChannel.safeParse(values);
      if (!parsed.success) throw new Error("请检查必填内容、品牌色、邮箱与图片路径");
      return op.execute(path + "/draft", { draft: parsed.data, expectedRevision: model.revision });
    } });
  // 成功时按原回执的版本刷新，后续编辑不会沿用旧修订。回读失败保留手动核对。
  useEffect(() => {
    if (!op.receipt) return;
    let active = true;
    const receipt = op.receipt;
    void reload().then(value => {
      if (!active || value.revision < receipt.records[0].revision) return;
      setModel(value);
      form.setFieldsValue(value.draft);
      editor.markClean();
      op.prepareNext();
    }).catch(() => { /* 保留原回执及重新读取入口 */ });
    return () => { active = false; };
  }, [op.receipt]);
  const refresh = async () => {
    const value = await reload();
    if (op.receipt && value.revision < op.receipt.records[0].revision) throw new Error("正在同步已保存版本，请稍后重新读取");
    setModel(value);
    form.setFieldsValue(value.draft);
    editor.markClean();
    op.prepareNext();
  };
  const actions: CoreAdminPageAction<WebsiteChannel>[] = [];
  if (op.unknown) actions.push({ id: "check", kind: "command", label: "核对原操作", execute: op.reconcile });
  else if (op.receipt) actions.push({ id: "refresh", kind: "command", label: "读取最新配置", execute: refresh });
  else {
    if (can("portal:manage")) actions.push({ id: "save", kind: "save", label: "保存草稿", intent: "save",
      emphasis: "primary", form, onSave: editor.submit, disabled: busy || editor.busy });
    if (can("portal:publish") && model.state === "draft") actions.push({ id: "publish", kind: "command", label: "发布到官网",
      disabled: busy || editor.busy || editor.dirty, confirmation: "确认将当前已保存版本公开到官网？",
      execute: () => op.execute(path + "/publish", { expectedRevision: model.revision }) });
    if (can("portal:publish") && model.publishedRevision) actions.push({ id: "withdraw", kind: "command", label: "撤回发布",
      disabled: busy || editor.busy || editor.dirty, confirmation: "撤回后官网恢复租户品牌和默认内容，当前配置仍保留。确认撤回？",
      execute: () => op.execute(path + "/withdraw", { expectedRevision: model.revision }) });
  }
  const state = ({ default: "默认配置", draft: "草稿", published: "已发布", withdrawn: "已撤回" })[model.state];
  return <Form form={form} initialValues={model.draft} layout="vertical" {...editor.formProps}
    onFinishFailed={({ errorFields }) => {
      const key = String(errorFields[0]?.name[0]);
      setTab(key === "sections" ? "sections" : key === "faq" ? "faq" : key === "corridors" ? "routes" : ["headline","subheading","introduction","serviceTitle","serviceIntro","closingTitle","closingIntro","heroImage","assistantImage","closingImage"].includes(key) ? "home" : ["email","footer","phone","operator","address","filing","policeFiling","hours"].includes(key) ? "contact" : "brand");
    }}>
    <UnsavedChangesGuard dirty={editor.dirty || op.unknown} busy={editor.busy || op.busy} />
    <CorePage<WebsiteChannel> title="客户端渠道管理" actions={actions} view={<Tabs className="uxd-section-tabs" items={tabs} activeKey={tab} onChange={setTab} />}>
      <PortalOperationState operation={op} error={editor.error} />
      <div>{state} · {model.revision ? "版本 " + model.revision : "尚未保存"}　{model.publishedRevision ? "官网使用版本 " + model.publishedRevision : "官网使用默认内容"}</div>
      <fieldset disabled={busy || editor.busy || !can("portal:manage")} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div hidden={tab !== "brand"}>
          <FormSection title="品牌预览">
            <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",overflowWrap:"anywhere"}}>
              <BrandPreviewImage key={`logo:${preview.logo}:${preview.fallbackLogo}`} src={preview.logo} backup={preview.fallbackLogo} mark={preview.mark} />
              <strong>{preview.brandName}</strong>
              {preview.favicon && <BrandPreviewImage key={`icon:${preview.favicon}:${preview.fallbackFavicon}`} src={preview.favicon} backup={preview.fallbackFavicon} />}
              <span aria-hidden="true" style={{height:18,width:18,borderRadius:4,background:preview.themeColor || "#000",border:"1px solid var(--border)"}} />
              <span>{preview.themeColor || "默认黑白"}</span>
            </div>
            {inherited && <div>{inherited}沿用租户配置</div>}
            <Form.Item name="themeColor" label="官网品牌色" extra="留空沿用租户品牌色，均未设置时使用黑白配色。">
              <ColorPicker label="品牌色" disabled={busy || editor.busy || !can("portal:manage")} /></Form.Item>
          </FormSection>
          <FormSection title="租户未设置时使用">
            {field(["brandName"], "备用品牌名称", 40)}{field(["mark"], "文字标识", 2)}
            {asset(["logo"], "备用标志")}{asset(["favicon"], "备用浏览器图标")}
          </FormSection>
          <FormSection title="站点与搜索">
            {field(["siteTitle"], "网页标题", 80)}{field(["description"], "网站简介", 240, true)}
            {field(["seoKeywords"], "搜索关键词", 160, false, false)}
          </FormSection>
          <FormSection title="货主登录">
            {field(["loginTitle"], "登录页标题", 40)}{field(["loginIntro"], "登录页说明", 160, true)}
            {asset(["loginImage"], "登录背景图")}
          </FormSection>
        </div>
        <div hidden={tab !== "home"}>
          <FormSection title="首页图片（留空使用内置照片）">
            {asset(["heroImage"], "首页主图")}{asset(["assistantImage"], "助手配图")}{asset(["closingImage"], "页尾背景图")}
          </FormSection>
          <FormSection title="首页首屏">{field(["headline"], "标题首行", 22)}{field(["subheading"], "标题次行", 22)}
            {field(["introduction"], "首屏介绍", 240, true)}</FormSection>
          <FormSection title="顶部公告（留空隐藏）">{field(["noticeSchedules"], "班期公告", 120, false, false)}
            {field(["noticeSign"], "签收公告", 120, false, false)}{field(["noticeApply"], "开户公告", 120, false, false)}</FormSection>
          <FormSection title="服务与引导">{field(["serviceTitle"], "服务标题", 60)}{field(["serviceIntro"], "服务介绍", 240, true)}
            {field(["closingTitle"], "页尾标题", 60)}{field(["closingIntro"], "页尾说明", 240, true)}</FormSection>
        </div>
        <div hidden={tab !== "sections"}>{["服务入口","通道展示","签约与结算","办理步骤","资讯公告","运输方式","常见问题"].map((label,i) =>
          <FormSection key={label} title={label}>{field(["sections",i,"title"],"栏目标题",60)}
            {field(["sections",i,"description"],"栏目介绍",240,true)}</FormSection>)}</div>
        <div hidden={tab !== "routes"}>{["水运船期","铁路班列","航空班期"].map((label,i) =>
          <FormSection key={label} title={label}>{field(["corridors",i,"title"], "通道名称", 40)}
            {field(["corridors",i,"caption"], "图片说明", 80)}{asset(["corridors",i,"image"], "通道图片")}
            {field(["corridors",i,"desc"], "通道介绍", 240, true)}</FormSection>)}</div>
        <div hidden={tab !== "faq"}><Form.List name="faq">{(items,{ add, remove }) => <>
          {items.map(item => <FormSection key={item.key} title={"问题 " + (item.name+1)}>
            {field([item.name,"question"],"问题",120)}{field([item.name,"answer"],"答复",600,true)}
            <Button onClick={() => remove(item.name)}>移除问题</Button></FormSection>)}
          {items.length < 12 && <Button onClick={() => add({ question: "", answer: "" })}>添加问题</Button>}
        </>}</Form.List></div>
        <div hidden={tab !== "contact"}><FormSection title="公开联系方式">
          {field(["phone"],"服务电话",40,false,false)}
          <Form.Item name="email" label="服务邮箱" rules={[{type:"email",message:"请输入有效的邮箱地址"}]}><Input maxLength={120} /></Form.Item>
          {field(["hours"],"服务时间",80,false,false)}{field(["address"],"办公地址",160,false,false)}</FormSection>
          <FormSection title="网站页脚">{field(["operator"],"运营单位",100,false,false)}
            {field(["filing"],"ICP备案号",80,false,false)}{field(["policeFiling"],"公安备案号",80,false,false)}
            {field(["footer"],"页脚简介",240,true)}</FormSection></div>
      </fieldset>
    </CorePage>
  </Form>;
}
