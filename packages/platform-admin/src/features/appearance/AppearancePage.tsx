import { SettingsWorkspace } from "../../components/settings/SettingsWorkspace";
import { useAppearance } from "../../app/theme";
import {
  AudioLines, Building2, Check, ChevronRight, CircleDot, Eye, FileSpreadsheet,
  Monitor, Moon, MousePointer2, PanelTop, Pipette, RotateCcw, Search,
  SlidersHorizontal, Sun, TextCursorInput, User, X,
} from "lucide-react";
import { Typography } from "antd";
import { Slider, App, Form, Alert, Button, SaveButton, Switch } from "../../components/ui";
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { applyArcThemeTokens } from "../../app/arcTokens";
import { useServerFormSync } from "../../app/useServerFormSync";
import { isTransientRefreshError, useAdminSession } from "../../runtime";
import { PlatformApplicationContext } from "../../application-context";
import { canManagePublicResource } from "../../application-access";
import { canReadOrganizations, PLATFORM_SETTINGS_ROUTES } from "../platform-settings/platformSettingsAccess";
import { useAppearanceApi } from "./client";
import { AppearanceHeading, AppearanceSection, type AppearancePageProps } from "./appearance-adapter";
import { useMutation, useQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import type { SaveTenantAppearanceRequest } from "@rental-os/platform-contracts";
import { ADMIN_UI_CORNER_RADIUS_DEFAULTS, ADMIN_UI_CORNER_RADIUS_MAX, ADMIN_UI_CORNER_RADIUS_MIN } from "@rental-os/platform-contracts";
import { ADMIN_DEFAULT_PRIMARY_COLOR, resolveAdminCornerRadius, resolveAdminPrimaryColor, resolveAdminRadiusGroup, resolveAdminRadii } from "../../app/designTokens";
import { LoadingState } from "../../components/LoadingState";
import { useLocale } from "../../app/locale";
import { SoundSettingCard } from "../sound/SoundSettingCard";
import { MotionSettingCard } from "./MotionSettingCard";
import styles from "./AppearancePage.module.css";

const THEME_SWATCHES = [
  { color: "#2563EB", zh: "蓝色", en: "Blue" },
  { color: "#6D5BD0", zh: "紫色", en: "Violet" },
  { color: "#C43E78", zh: "玫红", en: "Rose" },
  { color: "#C86419", zh: "暖橙", en: "Orange" },
  { color: "#0D8A5B", zh: "翡翠绿", en: "Emerald" },
  { color: "#0E7C94", zh: "青蓝", en: "Teal" },
  { color: "#353535", zh: "石墨黑", en: "Graphite" },
] as const;

function colorNameFor(hex: string, en: boolean) {
  const normalized = resolveAdminPrimaryColor(hex);
  const hit = THEME_SWATCHES.find(item => item.color === normalized);
  return hit ? (en ? hit.en : hit.zh) : normalized;
}

/** 04/04 主题色选择控件（与 Form.Item name="themeColor" 双向同步）。 */
function ThemeColorField({ value, onChange, fallbackColor }: { value?: string; onChange?: (next: string) => void; fallbackColor?: string }) {
  const { locale } = useLocale(), en = locale === "en-US";
  const effectiveHex = resolveAdminPrimaryColor(value?.trim() || fallbackColor || ADMIN_DEFAULT_PRIMARY_COLOR);
  const displayValue = (value ?? "").trim() || effectiveHex;
  const pick = (hex: string) => onChange?.(hex.toUpperCase());
  return <div className={styles.swatchBar}>
    <div className={styles.swatchList} role="radiogroup" aria-label={en ? "Preset theme colors" : "预设主题色"}>
      {THEME_SWATCHES.map(swatch => {
        const selected = effectiveHex === swatch.color;
        return <button key={swatch.color} type="button" role="radio" aria-checked={selected}
          aria-label={en ? swatch.en : swatch.zh} title={`${en ? swatch.en : swatch.zh} (${swatch.color})`}
          className={styles.swatchBtn} style={{ backgroundColor: swatch.color, color: swatch.color }}
          onClick={() => pick(swatch.color)}>
          {selected && <Check size={14} strokeWidth={2.5} color="#ffffff" aria-hidden="true" />}
        </button>;
      })}
    </div>
    <div className={styles.hexBox}>
      <span className={styles.hexChip} style={{ backgroundColor: effectiveHex }} aria-hidden="true" />
      <input className={styles.hexInput} aria-label={en ? "Hex theme color" : "十六进制主题色"}
        value={displayValue} maxLength={7}
        onChange={event => onChange?.(event.target.value.toUpperCase())} />
      <label className={styles.nativeColorWrap} title={en ? "Pick custom color" : "自定义取色"}>
        <Pipette size={15} aria-hidden="true" />
        <input type="color" value={effectiveHex} aria-label={en ? "Pick custom color" : "自定义取色"}
          onChange={event => pick(event.target.value)} />
      </label>
    </div>
  </div>;
}

/** The slider and preview show the same effective radius, including inherited values. */
function AdminRadiusSlider({ name, kind, label, tooltip, legacy, value }: {
  name: string; kind: "container" | "button" | "input"; label: string; tooltip: string; legacy?: number; value: number;
}) {
  const Icon = kind === "container" ? PanelTop : kind === "button" ? MousePointer2 : TextCursorInput;
  const sliderMax = ADMIN_UI_CORNER_RADIUS_MAX;
  return (
    <div className={styles.radiusBlock}>
      <div className={styles.radiusBlockHead}><Icon size={16} aria-hidden="true" /><span>{label}</span></div>
      <p className={styles.radiusBlockDesc}>{tooltip}</p>
      <div className={styles.radiusSliderRow}>
        <div>
          <Form.Item name={name}
            getValueProps={(v) => ({ value: resolveAdminRadiusGroup(v, legacy, kind) })}
            trigger="onValueChange" rules={[{ type: "integer", min: ADMIN_UI_CORNER_RADIUS_MIN, max: sliderMax }]}>
            <Slider className={styles.bareSlider} label={label} showValue={false} min={ADMIN_UI_CORNER_RADIUS_MIN} max={sliderMax} step={1}
              format={v => `${v} px`} />
          </Form.Item>
          <div className={styles.radiusBounds}>
            <span>{ADMIN_UI_CORNER_RADIUS_MIN} px</span>
            <span>{sliderMax} px</span>
          </div>
        </div>
        <span className={styles.valueBadge}>{value} px</span>
      </div>
    </div>
  );
}

function RadiusPreview({ radii, showOrgLink }: { radii: { container: number; button: number; input: number }; showOrgLink?: boolean }) {
  const { locale } = useLocale(), en = locale === "en-US";
  const { accentGradient } = useAppearance();
  return (
    <div>
      <div className={styles.previewHeader}>
        <h3 className={styles.previewTitle}><Eye size={16} aria-hidden="true" />{en ? "Actual size preview" : "实际尺寸预览"}</h3>
      </div>
      <p className={styles.sectionDesc}>{en ? "Edit forms update immediately with the settings on the left." : "编辑表单会随左侧设置同步变化。"}</p>
      <div className={styles.dialogPreview} style={{ borderRadius: radii.container }} data-accent-gradient={accentGradient ? "" : undefined}>
        <div className={styles.dialogPreviewHead}>
          <strong>{en ? "Edit organization" : "编辑组织"}</strong>
          <X size={16} aria-hidden="true" />
        </div>
        <div className={styles.dialogPreviewBody}>
          <label>{en ? "Organization name" : "组织名称"}</label>
          <div className={styles.dialogPreviewInput} style={{ borderRadius: radii.input }}>
            {en ? "East China Operations Center" : "华东运营中心"}
          </div>
        </div>
        <div className={styles.dialogPreviewFoot}>
          <span className={styles.dialogBtnSecondary} style={{ borderRadius: radii.button }}>{en ? "Cancel" : "取消"}</span>
          <span className={styles.dialogBtnPrimary} style={{ borderRadius: radii.button }}>{en ? "Save" : "保存"}</span>
        </div>
      </div>
      <div className={styles.radiusSummaryBar}>
        <span>{en ? `Container ${radii.container} px` : `容器 ${radii.container} px`}</span>
        <span>{en ? `Button ${radii.button} px` : `按钮 ${radii.button} px`}</span>
        <span>{en ? `Input ${radii.input} px` : `输入框 ${radii.input} px`}</span>
      </div>
      {showOrgLink && <Link to={PLATFORM_SETTINGS_ROUTES.organizations.path} className={styles.radiusOrgLink}>
        {en ? "View organizations" : "查看组织管理"}<ChevronRight size={14} aria-hidden="true" />
      </Link>}
    </div>
  );
}

type AppearanceForm = Pick<SaveTenantAppearanceRequest, "adminContainerRadius" | "adminButtonRadius" | "adminInputRadius" | "expectedRevision">;

function MiniModeThumb({ scene }: { scene: "light" | "dark" }) {
  return <div className={styles.modeThumb} data-scene={scene} aria-hidden="true">
    <div className={styles.modeThumbRail}>
      <span><i data-dot="accent" /><b /></span>
      <span><i data-dot="violet" /><b /></span>
      <span><i data-dot="jade" /><b /></span>
      <span><i /><b /></span>
    </div>
    <div className={styles.modeThumbCanvas}>
      <div className={styles.modeThumbTop}><b /><i /></div>
      <div className={styles.modeThumbRow}><i data-dot="accent" /><b /><em /></div>
      <div className={styles.modeThumbRow}><i data-dot="jade" /><b /><em /></div>
      <div className={styles.modeThumbRow}><i data-dot="violet" /><b /><em /></div>
    </div>
  </div>;
}

function ThemeModeChoices() {
  const { locale } = useLocale(), en = locale === "en-US";
  const { preference, setMode } = useAppearance();
  const options = [
    { value: "default" as const, label: en ? "Light" : "浅色", icon: <Sun size={15} /> },
    { value: "dark" as const, label: en ? "Dark" : "深色", icon: <Moon size={15} /> },
    { value: "system" as const, label: en ? "System" : "跟随系统", icon: <Monitor size={15} /> },
  ];
  return <section aria-label={en ? "Display mode" : "显示模式"}>
    <h2 className={styles.sectionTitle}>{en ? "Display mode" : "显示模式"}</h2>
    <p className={styles.sectionDesc}>{en ? "Applies immediately in this browser." : "在当前浏览器中立即生效。"}</p>
    <div className={styles.modeGrid} role="radiogroup" aria-label={en ? "Display mode" : "显示模式"}>
      {options.map(option => {
        const checked = preference === option.value;
        return <button key={option.value} type="button" role="radio" aria-checked={checked}
          className={styles.modeCard} onClick={() => setMode(option.value)}>
          {option.value === "system" ? <div className={styles.modeThumbSystem} aria-hidden="true">
            <div className={styles.modeThumbHalf}><MiniModeThumb scene="light" /></div>
            <div className={`${styles.modeThumbHalf} ${styles.modeThumbHalfDark}`}><MiniModeThumb scene="dark" /></div>
          </div> : <MiniModeThumb scene={option.value === "dark" ? "dark" : "light"} />}
          <div className={styles.modeCardFoot}>
            <span className={styles.modeLabel}>{option.icon}<span>{option.label}</span></span>
            <span className={styles.radioDot} data-checked={checked || undefined} aria-hidden="true" />
          </div>
        </button>;
      })}
    </div>
  </section>;
}

/** 账户偏好单独保存；清除个人选择后，预览与后台同样回到当前企业主题。 */
function AccountThemeColorCard({ onSaved, modeSelector, canManageRadius, onSelectSection }: {
  onSaved?: AppearancePageProps["onAccountThemeSaved"];
  modeSelector?: ReactNode;
  canManageRadius?: boolean;
  onSelectSection?: (key: string) => void;
}) {
  const { tenant, user, sessionVerified } = useAdminSession();
  const tenantColor = sessionVerified && user && !user.isSaasAdmin && tenant?.tenantId === user.tenantId ? tenant?.themeColor : undefined;
  const { accountAppearanceApi } = useAppearanceApi();
  const { t, locale } = useLocale(), en = locale === "en-US";
  const { mode, preference, accentGradient, setAccentGradient } = useAppearance();
  const [form] = Form.useForm<{ themeColor?: string }>();
  const watchThemeColor = Form.useWatch("themeColor", form);
  const previewRef = useRef<HTMLDivElement>(null);
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ["account-appearance"], queryFn: accountAppearanceApi.getProfile });
  const profileCurrent = useServerFormSync(form, profile.data, () => { if (profile.data) form.setFieldsValue({ themeColor: profile.data.themeColor }); });
  const effectiveColor = watchThemeColor?.trim() || tenantColor || ADMIN_DEFAULT_PRIMARY_COLOR;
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
  const modeSummary = preference === "system" ? (en ? "System" : "跟随系统") : mode === "dark" ? (en ? "Dark" : "深色") : (en ? "Light" : "浅色");

  return (
    <div className={styles.splitLayout} data-copilot-anchor="theme-color">
      <div className={styles.splitLeft}>
        {modeSelector}
        {modeSelector && <div className={styles.sectionDivider} />}
        <h2 className={styles.sectionTitle}>{en ? "Admin theme color" : "后台主题色"}</h2>
        <p className={styles.sectionDesc}>
          {en
            ? "Follows your account. Only changes interactive controls; enterprise branding remains unchanged."
            : "跟随你的账号。只改变操作和选择控件，企业品牌保持原样。"}
        </p>
        <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <Form.Item name="themeColor" rules={[{ pattern: /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}))?$/, message: t("请输入 #RRGGBB 十六进制颜色") }]}>
            <ThemeColorField fallbackColor={tenantColor} />
          </Form.Item>
          <div className={styles.gradientRow}>
            <div>
              <strong>{t("主题色渐变质感")}</strong>
              <p>{en ? "Applies to primary buttons, switches and progress bars in this browser." : "应用于主按钮、开关与进度条，保存在当前浏览器。"}</p>
            </div>
            <Switch aria-label={t("主题色渐变质感")} checked={accentGradient} onChange={setAccentGradient} />
          </div>
          <div className={styles.actionFooter}>
            <Button icon={<RotateCcw size={14} />} onClick={() => form.setFieldValue("themeColor", "")}>
              {en ? "Reset default" : "恢复默认"}
            </Button>
            <SaveButton label={t("保存主题色")} form={form} pending={save.isPending} onSave={(values) => save.mutateAsync(values)} />
          </div>
        </Form>
      </div>

      <aside className={styles.splitRight} aria-label={en ? "Live preview" : "效果预览"}>
        <div className={styles.previewHeader}>
          <h3 className={styles.previewTitle}><Eye size={16} aria-hidden="true" />{en ? "Live preview" : "效果预览"}</h3>
        </div>
        <div ref={previewRef} className={styles.liveListCard} data-accent-gradient={accentGradient ? "" : undefined} aria-hidden="true">
          <div className={styles.liveListTop}>
            <span><FileSpreadsheet size={15} />{en ? "Waybill list" : "运单列表"}</span>
            <span className={styles.livePrimaryBtn}>+ {en ? "New" : "新建"}</span>
          </div>
          <div className={styles.liveSearchBar}>
            <span className={styles.liveSearchInput}><Search size={13} />{en ? "Enter waybill no." : "输入运单号"}</span>
            <SlidersHorizontal size={14} color="var(--text-muted)" />
          </div>
          <div className={styles.liveRow}>
            <span className={styles.liveCheck} data-checked="true"><Check size={11} strokeWidth={2.8} /></span>
            <div className={styles.liveRowCopy}>
              <strong>{en ? "Ningbo Port → Wuhan" : "宁波港 → 武汉"}</strong>
              <small>{en ? "Road freight" : "公路运输"}</small>
            </div>
            <span className={styles.liveBadgeAccent}><i />{en ? "In transit" : "运输中"}</span>
          </div>
          <div className={styles.liveRow}>
            <span className={styles.liveCheck} />
            <div className={styles.liveRowCopy}>
              <strong>{en ? "Qingdao → Shanghai" : "青岛 → 上海"}</strong>
              <small>{en ? "Sea freight" : "海运"}</small>
            </div>
            <span className={styles.liveBadgeSuccess}><i />{en ? "Delivered" : "已签收"}</span>
          </div>
          <div className={styles.liveListFoot}>
            <span>{en ? "2 items" : "共 2 条"}</span>
            <span className={styles.livePager}>‹ <b>1</b> ›</span>
          </div>
        </div>

        <div className={styles.schemeSummary}>
          <strong>{en ? "Current scheme" : "当前方案"}</strong>
          <span>{`${modeSummary} · ${colorNameFor(effectiveColor, en)}`}</span>
        </div>

        {onSelectSection && <div className={styles.shortcutList}>
          {canManageRadius && <button type="button" className={styles.shortcutItem} onClick={() => onSelectSection("radius")}>
            <span className="uxd-symbol" data-tone="violet" aria-hidden="true"><CircleDot size={17} /></span>
            <span className={styles.shortcutCopy}>
              <strong>{t("组件圆角")}</strong>
              <small>{en ? "Shared container and control shapes" : "企业共用的容器和控件形状"}</small>
            </span>
            <ChevronRight size={15} color="var(--text-muted)" aria-hidden="true" />
          </button>}
          <button type="button" className={styles.shortcutItem} onClick={() => onSelectSection("sound")}>
            <span className="uxd-symbol" data-tone="jade" aria-hidden="true"><AudioLines size={17} /></span>
            <span className={styles.shortcutCopy}>
              <strong>{t("界面音效")}</strong>
              <small>{en ? "Interaction feedback and notification sounds" : "交互反馈与通知提示音"}</small>
            </span>
            <ChevronRight size={15} color="var(--text-muted)" aria-hidden="true" />
          </button>
        </div>}
      </aside>
    </div>
  );
}

/** 圆角是租户级配置；主题色跟随登录账户；音效是浏览器本地偏好。品牌色在客户端配置维护。 */
export function AppearancePage({ PageHeader = AppearanceHeading, CopilotSection = AppearanceSection, onAccountThemeSaved, onTenantAppearanceSaved }: AppearancePageProps = {}) {
  const { appearanceApi } = useAppearanceApi();
  const application = useContext(PlatformApplicationContext);
  const refreshSession = () => application?.session.bootstrap();
  const { tenant, user, sessionVerified } = useAdminSession();
  const canManageTenantAppearance = sessionVerified && canManagePublicResource(user, "tenant", "system:integration:manage");
  const canViewOrganizations = sessionVerified && canReadOrganizations(user);
  const { t, locale } = useLocale(), en = locale === "en-US";
  const [section, setSection] = useState("theme");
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
      <SettingsWorkspace variant="tabs" value={section} onChange={setSection} sections={[
        {
          key: "theme", label: t("主题与配色"), description: t("当前账号"), icon: <User size={14} />,
          content: <AccountThemeColorCard
            modeSelector={<ThemeModeChoices />}
            canManageRadius={canManageTenantAppearance}
            onSelectSection={setSection}
            onSaved={onAccountThemeSaved ?? refreshSession}
          />
        },
        ...(canManageTenantAppearance ? [{
          key: "radius", label: t("组件圆角"), description: t("企业共用"), icon: <Building2 size={14} />,
          content: (profile.isLoading ? <LoadingState /> : !profile.data || profile.error && !isTransientRefreshError(profile.error) ? (
            <Alert showIcon type="error" title={t("无法读取圆角设置")} description={<Button onClick={() => profile.refetch()}>{t("重试")}</Button>} />
          ) : (
            <Form<AppearanceForm> form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
              <CopilotSection id="admin-radii" title={t("管理后台圆角（分组）")} fields={[
                { key: "adminContainerRadius", label: t("容器圆角"), value: watchContainer == null ? "inherit" : String(watchContainer), max: ADMIN_UI_CORNER_RADIUS_MAX },
                { key: "adminButtonRadius", label: t("按钮圆角"), value: watchButton == null ? "inherit" : String(watchButton), max: ADMIN_UI_CORNER_RADIUS_MAX },
                { key: "adminInputRadius", label: t("输入框圆角"), value: watchInput == null ? "inherit" : String(watchInput), max: ADMIN_UI_CORNER_RADIUS_MAX },
              ].map(field => ({ ...field, options: [
                { value: "inherit", label: t("沿用默认") },
                ...Array.from({ length: field.max - ADMIN_UI_CORNER_RADIUS_MIN + 1 }, (_, index) => ({ value: String(index + ADMIN_UI_CORNER_RADIUS_MIN), label: `${index + ADMIN_UI_CORNER_RADIUS_MIN}px` })),
              ] }))} onFill={save.isPending || profile.isFetching ? undefined : values => {
                const allowed = ["adminContainerRadius", "adminButtonRadius", "adminInputRadius"];
                form.setFieldsValue(Object.fromEntries(Object.entries(values).filter(([key]) => allowed.includes(key)).map(([key, value]) => [key, value === "inherit" ? null : Number(value)])));
              }}>
                <div className={styles.radiusHeader}>
                  <div>
                    <h2 className={styles.sectionTitle}>{t("组件圆角")}</h2>
                    <p className={styles.sectionDesc} style={{ marginBottom: 0 }}>
                      {en
                        ? "Adjust shapes across your enterprise admin. Avatars, circular icons and switches keep their shape."
                        : "统一调整本企业管理后台的形状。头像、圆形图标和开关保持原形。"}
                    </p>
                  </div>
                  <div className={styles.radiusHeaderActions}>
                    <Button icon={<RotateCcw size={14} />} onClick={() => form.setFieldsValue({
                      adminContainerRadius: ADMIN_UI_CORNER_RADIUS_DEFAULTS.container,
                      adminButtonRadius: ADMIN_UI_CORNER_RADIUS_DEFAULTS.button,
                      adminInputRadius: ADMIN_UI_CORNER_RADIUS_DEFAULTS.input,
                    })}>{en ? "Reset default" : "恢复默认"}</Button>
                    <SaveButton label={t("保存圆角设置")} form={form} pending={save.isPending} onSave={(values) => save.mutateAsync(values)} />
                  </div>
                </div>
                {[profile.data.adminContainerRadius, profile.data.adminButtonRadius, profile.data.adminInputRadius, profile.data.adminCornerRadius].some((value) => value != null && value !== resolveAdminCornerRadius(value, ADMIN_UI_CORNER_RADIUS_MAX)) && (
                  <Typography.Paragraph type="secondary" className="text-meta" style={{ marginBottom: 12 }}>
                    {t("旧配置超出当前范围，已按上限预览；点击保存后才更新本页设置。")}
                  </Typography.Paragraph>
                )}
                <div className={styles.splitLayout}>
                  <div className={styles.splitLeft}>
                    <AdminRadiusSlider name="adminContainerRadius" kind="container" legacy={profile.data.adminCornerRadius} value={previewRadii.container} label={t("容器圆角")} tooltip={en ? "Table frames, cards, dialogs and drawers" : "表格外框、卡片、弹窗和抽屉"} />
                    <AdminRadiusSlider name="adminButtonRadius" kind="button" legacy={profile.data.adminCornerRadius} value={previewRadii.button} label={t("按钮圆角")} tooltip={en ? "Buttons, selected menu items and segmented controls" : "操作按钮、选中菜单和分段选择"} />
                    <AdminRadiusSlider name="adminInputRadius" kind="input" legacy={profile.data.adminCornerRadius} value={previewRadii.input} label={t("输入框圆角")} tooltip={en ? "Text fields, dates and selectors" : "文本框、日期和选择器"} />
                  </div>
                  <aside className={styles.splitRight}>
                    <RadiusPreview radii={previewRadii} showOrgLink={canViewOrganizations} />
                  </aside>
                </div>
              </CopilotSection>
            </Form>
          ))
        }] : []),
        { key: "motion", label: t("界面动效"), description: t("当前浏览器"), icon: <Monitor size={14} />, content: <MotionSettingCard /> },
        { key: "sound", label: t("界面音效"), description: t("当前浏览器"), icon: <Monitor size={14} />, content: <SoundSettingCard /> },
      ]} />
    </>
  );
}
