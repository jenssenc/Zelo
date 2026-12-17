import { SettingsWorkspace } from "../../components/settings/SettingsWorkspace";
import { RadioCards } from "@/registry/components/radio-cards/radio-cards";
import { useAppearance } from "../../app/theme";
import { Monitor, Moon, Sun } from "lucide-react";
import { Card, Col, Row, Typography } from "antd";
import { Slider } from "../../components/ui";
import { App } from "../../components/ui";
import { Form } from "../../components/ui";
import { Alert } from "../../components/ui";
import { Button, Checkbox, ColorPicker, Progress, SaveButton, Switch } from "../../components/ui";
import { useContext, useLayoutEffect, useRef, type CSSProperties } from "react";
import { applyArcThemeTokens } from "../../app/arcTokens";
import { useServerFormSync } from "../../app/useServerFormSync";
import { isTransientRefreshError, useAdminSession } from "../../runtime";
import { PlatformApplicationContext } from "../../application-context";
import { canManagePublicResource } from "../../application-access";
import { useAppearanceApi } from "./client";
import { AppearanceHeading, AppearanceSection, type AppearancePageProps } from "./appearance-adapter";
import { useMutation, useQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import type { SaveTenantAppearanceRequest } from "@rental-os/platform-contracts";
import { ADMIN_UI_CORNER_RADIUS_DEFAULTS, ADMIN_UI_CORNER_RADIUS_MAX, ADMIN_UI_CORNER_RADIUS_MIN } from "@rental-os/platform-contracts";
import { resolveAdminCornerRadius, resolveAdminRadiusGroup, resolveAdminRadii } from "../../app/designTokens";
import { LoadingState } from "../../components/LoadingState";
import { WorkspacePageActions } from "../../components/workspace/WorkspaceHeader";
import { useLocale } from "../../app/locale";
import { SoundSettingCard } from "../sound/SoundSettingCard";
import { MotionSettingCard } from "./MotionSettingCard";

/** The slider and preview show the same effective radius, including inherited values. */
function AdminRadiusSlider({ name, kind, label, tooltip, legacy }: { name: string; kind: "container" | "button" | "input"; label: string; tooltip: string; legacy?: number }) {
  const sliderMax = ADMIN_UI_CORNER_RADIUS_MAX;
  const marks: Record<number, string> = {
    [ADMIN_UI_CORNER_RADIUS_MIN]: `${ADMIN_UI_CORNER_RADIUS_MIN}px`,
    [ADMIN_UI_CORNER_RADIUS_DEFAULTS[kind]]: `${ADMIN_UI_CORNER_RADIUS_DEFAULTS[kind]}px`,
    [sliderMax]: `${sliderMax}px`
  };
  if (kind !== "container" && sliderMax > 16) marks[16] = "16px";
  return (
    <Form.Item name={name} extra={<span className="text-meta">{tooltip}</span>}
      getValueProps={(value) => ({ value: resolveAdminRadiusGroup(value, legacy, kind) })}
      trigger="onValueChange" rules={[{ type: "integer", min: ADMIN_UI_CORNER_RADIUS_MIN, max: sliderMax }]}>
      <Slider label={label} min={ADMIN_UI_CORNER_RADIUS_MIN} max={sliderMax} step={1} marks={Object.entries(marks).map(([value, label]) => ({ value: Number(value), label }))}
        format={value => `${value}px`} />
    </Form.Item>
  );
}

function RadiusPreview({ kind, radius }: { kind: "container" | "button" | "input"; radius: number }) {
  const { t } = useLocale();
  const { accentGradient } = useAppearance();
  const shape: CSSProperties = { borderRadius: radius };
  const meta = <span style={{ color: "var(--rental-color-text-description)", fontSize: 12 }}>{radius}px</span>;
  if (kind === "button") return <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10 }}><span style={{ ...shape, display: "inline-flex", alignItems: "center", height: 32, padding: "0 16px", background: accentGradient ? "var(--accent-gradient-surface)" : "var(--accent-solid, var(--foreground))", border: accentGradient ? "1px solid var(--accent-gradient-border)" : "1px solid transparent", boxShadow: accentGradient ? "var(--accent-gradient-shadow)" : undefined, color: accentGradient ? "var(--accent-gradient-foreground)" : "var(--accent-solid-foreground, var(--background))", fontSize: 13, fontWeight: 600 }}>{t("按钮")}</span>{meta}</div>;
  if (kind === "input") return <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10 }}><span style={{ ...shape, display: "inline-flex", alignItems: "center", height: 32, padding: "0 12px", minWidth: 120, border: "1px solid var(--rental-color-border)", background: "var(--rental-color-bg-container)", color: "var(--rental-color-text-description)", fontSize: 13 }}>{t("输入框示例")}</span>{meta}</div>;
  return <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10 }}><span style={{ ...shape, display: "inline-flex", alignItems: "center", height: 44, padding: "0 18px", border: "1px solid var(--rental-color-border-secondary)", background: "var(--rental-color-bg-container)", color: "var(--rental-color-text)", fontSize: 13, boxShadow: "var(--rental-box-shadow-tertiary)" }}>{t("容器卡片")}</span>{meta}</div>;
}

type AppearanceForm = Pick<SaveTenantAppearanceRequest, "adminContainerRadius" | "adminButtonRadius" | "adminInputRadius" | "expectedRevision">;

/** 账户偏好单独保存；清除个人选择后，预览与后台同样回到当前企业主题。 */
function AccountThemeColorCard({ onSaved }: { onSaved?: AppearancePageProps["onAccountThemeSaved"] }) {
  const { tenant, user, sessionVerified } = useAdminSession();
  const tenantColor = sessionVerified && user && !user.isSaasAdmin && tenant?.tenantId === user.tenantId ? tenant?.themeColor : undefined;
  const { accountAppearanceApi } = useAppearanceApi();
  const { t } = useLocale();
  const { mode, accentGradient, setAccentGradient } = useAppearance();
  const [form] = Form.useForm<{ themeColor?: string }>();
  const watchThemeColor = Form.useWatch("themeColor", form);
  const previewRef = useRef<HTMLDivElement>(null);
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ["account-appearance"], queryFn: accountAppearanceApi.getProfile });
  const profileCurrent = useServerFormSync(form, profile.data, () => { if (profile.data) form.setFieldsValue({ themeColor: profile.data.themeColor }); });
  // 预览区实时映射当前选中的草稿色，方便保存前直观对照纯色与渐变效果。
  useLayoutEffect(() => {
    if (previewRef.current) applyArcThemeTokens(previewRef.current, mode === "dark", watchThemeColor?.trim() || tenantColor);
  }, [mode, watchThemeColor, tenantColor]);
  const save = useMutation({
    meta: { soundFeedback: true },
    mutationFn: async (values: { themeColor?: string }) => {
      if (!profileCurrent()) throw new Error(t("服务端配置已变更，请重新打开本页核对后再保存"));
      return accountAppearanceApi.saveProfile({ themeColor: values.themeColor });
    },
    onSuccess: async (data) => {
      await onSaved?.(data.themeColor);
      void queryClient.invalidateQueries({ queryKey: ["account-appearance"] });
      message.success(t("主题色已保存"));
    },
    onError: (error: any) => message.error(error?.response?.data?.message ?? error?.message ?? t("保存失败"))
  });
  return (
    <Card size="small" title={t("管理后台主题色")} data-copilot-anchor="theme-color">
      <Typography.Paragraph type="secondary" className="text-meta" style={{ marginBottom: 12 }}>
        {t("仅影响你的后台。留空跟随当前企业主题，企业未设置时使用平台默认色。")}
      </Typography.Paragraph>
      <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
        <Form.Item name="themeColor" rules={[{ pattern: /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, message: t("请输入 #RRGGBB 十六进制颜色") }]}>
          <ColorPicker label={t("主题色")} />
        </Form.Item>
        <div style={{ marginBottom: 16, paddingTop: 14, borderTop: "1px solid var(--border-subtle)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 500, color: "var(--foreground)" }}>{t("主题色渐变质感")}</div>
              <div className="text-meta" style={{ marginTop: 2 }}>
                {t("开启后，主按钮、开关、复选框与进度条自动按当前主题色呈现通透光泽渐变；仅保存在当前浏览器，立即生效。")}
              </div>
            </div>
            <Switch aria-label={t("主题色渐变质感")} checked={accentGradient} onChange={setAccentGradient} />
          </div>
          <div ref={previewRef} className="arc-gradient-preview" data-accent-gradient={accentGradient ? "" : undefined} style={{ marginTop: 12, padding: "10px 12px", borderRadius: "var(--rental-ui-radius-container, 12px)", border: "1px solid var(--border-subtle)", background: "var(--surface-muted)", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16 }}>
            <Button type="primary" size="small" tabIndex={-1} style={{ pointerEvents: "none" }}>{t("主按钮效果")}</Button>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, pointerEvents: "none" }} aria-hidden="true">
              <Checkbox checked tabIndex={-1}>{t("已勾选")}</Checkbox>
            </div>
            <div style={{ flex: "1 1 140px", minWidth: 120, maxWidth: 220, pointerEvents: "none" }} aria-hidden="true">
              <Progress percent={68} showInfo={false} />
            </div>
          </div>
        </div>
        <div className="form-actions"><SaveButton label={t("保存主题色")} form={form} pending={save.isPending} onSave={(values) => save.mutateAsync(values)} /></div>
      </Form>
    </Card>
  );
}

/** 圆角是租户级配置；主题色跟随登录账户；音效是浏览器本地偏好。品牌色在客户端配置维护。 */
export function AppearancePage({ PageHeader = AppearanceHeading, CopilotSection = AppearanceSection, onAccountThemeSaved, onTenantAppearanceSaved }: AppearancePageProps = {}) {
  const { appearanceApi } = useAppearanceApi();
  const application = useContext(PlatformApplicationContext);
  const refreshSession = () => application?.session.bootstrap();
  const { tenant, user, sessionVerified } = useAdminSession();
  const canManageTenantAppearance = sessionVerified && canManagePublicResource(user, "tenant", "system:integration:manage");
  const { t } = useLocale();
  const [form] = Form.useForm<AppearanceForm>();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const tenantId = tenant?.tenantId;
  const profileOptions = queryOptions({ queryKey: ["tenant-appearance", tenantId], queryFn: appearanceApi.getProfile });
  const profile = useQuery({ ...profileOptions, enabled: Boolean(tenantId) && canManageTenantAppearance });
  const watchContainer = Form.useWatch("adminContainerRadius", form);
  const watchButton = Form.useWatch("adminButtonRadius", form);
  const watchInput = Form.useWatch("adminInputRadius", form);
  const previewRadii = resolveAdminRadii({ container: watchContainer, button: watchButton, input: watchInput, legacy: profile.data?.adminCornerRadius });

  useServerFormSync(form, profile.data, () => {
    if (!profile.data) return;
    const d = profile.data;
    // Map stored extremes into the editable draft only. Null/omitted groups keep inheritance;
    // the original revision still protects the explicit save, and reading does not write.
    form.setFieldsValue({ adminContainerRadius: d.adminContainerRadius == null ? d.adminContainerRadius : resolveAdminRadiusGroup(d.adminContainerRadius, d.adminCornerRadius, "container"),
      adminButtonRadius: d.adminButtonRadius == null ? d.adminButtonRadius : resolveAdminRadiusGroup(d.adminButtonRadius, d.adminCornerRadius, "button"),
      adminInputRadius: d.adminInputRadius == null ? d.adminInputRadius : resolveAdminRadiusGroup(d.adminInputRadius, d.adminCornerRadius, "input"),
      expectedRevision: d.revision });
  });

  const save = useMutation({
    meta: { soundFeedback: true },
    // 只发送本页圆角；未提交的品牌/主题字段由服务端保留，不能随表单拆分清空。
    mutationFn: (values: AppearanceForm) => {
      if (!canManageTenantAppearance) throw new Error(t("无权修改租户外观"));
      return appearanceApi.saveProfile({
        adminContainerRadius: values.adminContainerRadius,
        adminButtonRadius: values.adminButtonRadius,
        adminInputRadius: values.adminInputRadius,
        expectedRevision: form.getFieldValue("expectedRevision")
      });
    },
    onSuccess: async (data) => {
      await (onTenantAppearanceSaved ? onTenantAppearanceSaved(data) : refreshSession());
      void queryClient.invalidateQueries({ queryKey: ["tenant-appearance"] });
      void queryClient.invalidateQueries({ queryKey: ["client-channel-profile"] });
      message.success(t("圆角设置已保存"));
    },
    onError: (error: any) => message.error(error?.response?.data?.message ?? t("保存失败"))
  });

  return (
    <>
      <PageHeader title="外观与音效" />
      <SettingsWorkspace sections={[
        {key:"theme",label:t("主题与配色"),description:t("当前账号"),content:<><ThemeModeChoices/><AccountThemeColorCard onSaved={onAccountThemeSaved ?? refreshSession}/></>},
        ...(canManageTenantAppearance ? [{key:"radius",label:t("组件圆角"),description:t("租户共用"),content:(profile.isLoading ? <LoadingState /> : !profile.data || profile.error && !isTransientRefreshError(profile.error) ? (
          <Alert showIcon type="error" title={t("无法读取圆角设置")} description={<Button onClick={() => profile.refetch()}>{t("重试")}</Button>} />
        ) : (
          <Form<AppearanceForm> form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
            <CopilotSection id="admin-radii" title={t("管理后台圆角（分组）")} fields={[
              { key: 'adminContainerRadius', label: t('容器圆角'), value: watchContainer == null ? 'inherit' : String(watchContainer), max: ADMIN_UI_CORNER_RADIUS_MAX },
              { key: 'adminButtonRadius', label: t('按钮圆角'), value: watchButton == null ? 'inherit' : String(watchButton), max: ADMIN_UI_CORNER_RADIUS_MAX },
              { key: 'adminInputRadius', label: t('输入框圆角'), value: watchInput == null ? 'inherit' : String(watchInput), max: ADMIN_UI_CORNER_RADIUS_MAX },
            ].map(field => ({ ...field, options: [
              { value: 'inherit', label: t('沿用默认') },
              ...Array.from({ length: field.max - ADMIN_UI_CORNER_RADIUS_MIN + 1 }, (_, index) => ({ value: String(index + ADMIN_UI_CORNER_RADIUS_MIN), label: `${index + ADMIN_UI_CORNER_RADIUS_MIN}px` })),
            ] }))} onFill={save.isPending || profile.isFetching ? undefined : values => {
              const allowed = ['adminContainerRadius', 'adminButtonRadius', 'adminInputRadius'];
              form.setFieldsValue(Object.fromEntries(Object.entries(values).filter(([key]) => allowed.includes(key)).map(([key, value]) => [key, value === 'inherit' ? null : Number(value)])));
            }}><Card size="small" title={t("管理后台圆角（分组）")}>
              <Typography.Paragraph type="secondary" className="text-meta" style={{ marginBottom: 12 }}>
                {t("默认：容器 12px，按钮和输入框 8px。头像、圆形图标和开关保留原形。")}
              </Typography.Paragraph>
              {[profile.data.adminContainerRadius, profile.data.adminButtonRadius, profile.data.adminInputRadius, profile.data.adminCornerRadius].some((value) => value != null && value !== resolveAdminCornerRadius(value, ADMIN_UI_CORNER_RADIUS_MAX)) && <Typography.Paragraph type="secondary" className="text-meta" style={{ marginBottom: 12 }}>
                {t("旧配置超出当前范围，已按上限预览；点击保存后才更新本页设置。")}
              </Typography.Paragraph>}
              <Row gutter={[16, 0]}>
                <Col xs={24} md={8}><AdminRadiusSlider name="adminContainerRadius" kind="container" legacy={profile.data.adminCornerRadius} label={t("容器圆角")} tooltip={t("卡片、弹窗、抽屉、表格外框等大面")} /><RadiusPreview kind="container" radius={previewRadii.container} /></Col>
                <Col xs={24} md={8}><AdminRadiusSlider name="adminButtonRadius" kind="button" legacy={profile.data.adminCornerRadius} label={t("按钮圆角")} tooltip={t("按钮、分段控件、页签、选中菜单项")} /><RadiusPreview kind="button" radius={previewRadii.button} /></Col>
                <Col xs={24} md={8}><AdminRadiusSlider name="adminInputRadius" kind="input" legacy={profile.data.adminCornerRadius} label={t("输入框圆角")} tooltip={t("输入框、选择器、日期、数字等录入控件")} /><RadiusPreview kind="input" radius={previewRadii.input} /></Col>
              </Row>
              <WorkspacePageActions><SaveButton label={t("保存圆角设置")} form={form} pending={save.isPending} onSave={(values) => save.mutateAsync(values)} /></WorkspacePageActions>
            </Card></CopilotSection>
          </Form>
        ))}] : []),
        {key:"motion",label:t("界面动效"),description:t("当前浏览器"),content:<MotionSettingCard/>},
        {key:"sound",label:t("界面音效"),description:t("当前浏览器"),content:<SoundSettingCard/>},
      ]}/>

    </>
  );
}

function ThemeModeChoices() {
  const {t}=useLocale();const {preference,setMode}=useAppearance();
  return <Card size="small" title={t("显示模式")} style={{marginBottom:"var(--space-4)"}}><RadioCards aria-label={t("显示模式")} value={preference} onValueChange={value=>setMode(value as "default"|"dark"|"system")} options={[
    {value:"default",label:t("浅色"),description:t("清晰明亮的工作界面"),icon:<Sun size={20}/>},
    {value:"dark",label:t("深色"),description:t("适合低光环境"),icon:<Moon size={20}/>},
    {value:"system",label:t("跟随系统"),description:t("自动跟随设备外观"),icon:<Monitor size={20}/>},
  ]}/></Card>;
}
