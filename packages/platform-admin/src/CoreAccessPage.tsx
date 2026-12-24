/** 公共目录选择真实租户/成员和已登记Core；授权命令及原结果由同一Core管理面板处理。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Blocks, Box, Building2, Check, Truck, User, UserCheck, Users, X } from "lucide-react";
import type { CoreSessionContext } from "@rental-os/core-contracts";
import type { PlatformTenantSummary, SystemUserRow } from "@rental-os/platform-contracts";
import { Alert, Button, DataTableStatus, Empty, Result, SearchField, Select } from "./components/ui";
import { PageHeading, QueryState } from "./shell";
import { CoreDeploymentAdmissionPanel, CoreMemberAssignmentPanel, CoreTenantGrantPanel, useCoreManagementApi, useCoreSession } from "./core";
import { useAdminSession } from "./runtime";
import { useLocale } from "./app/locale";
import { usePlatformApplication } from "./application-context";
import { canManagePublicResource } from "./application-access";
import ui from "./components/platform/PlatformConsole.module.css";
import grantStyles from "./components/settings/MemberCoreGrants.module.css";

type Target = { id: string; name: string; tenantCode?: string; account?: string; roleText?: string; label: string; status: "active" | "frozen" | "disabled" };

function CoreSymbol({ coreId }: { coreId: string }) {
  if (/multimodal|freight|logistics/i.test(coreId)) return <span className="uxd-symbol" aria-hidden="true"><Truck size={17} /></span>;
  if (/rental/i.test(coreId)) return <span className="uxd-symbol" data-tone="jade" aria-hidden="true"><Box size={17} /></span>;
  if (/crm/i.test(coreId)) return <span className="uxd-symbol" data-tone="violet" aria-hidden="true"><Users size={17} /></span>;
  return <span className="uxd-symbol" aria-hidden="true"><Blocks size={17} /></span>;
}

function MemberGrantsWorkbench({ cores, targets, loading, error, retry }: {
  cores: readonly Pick<CoreSessionContext["assignable"][number], "id" | "name" | "version">[];
  targets: readonly Target[]; loading: boolean; error: unknown; retry: () => unknown;
}) {
  const { brandName } = usePlatformApplication(), { locale } = useLocale(), en = locale === "en-US";
  const { tenant } = useAdminSession();
  const [params, setParams] = useSearchParams();
  const [keyword, setKeyword] = useState("");
  const requestedTarget = params.get("target");
  const requestedCore = params.get("core");
  const target = requestedTarget ? targets.find(item => item.id === requestedTarget) : targets[0];
  const core = requestedCore ? cores.find(item => item.id === requestedCore) : cores[0];
  const selectionMissing = Boolean(requestedTarget && !target) || Boolean(requestedCore && !core);

  const choose = (key: "target" | "core", value: string | undefined) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next);
  };

  const q = keyword.trim().toLowerCase();
  const visibleMembers = q ? targets.filter(item => `${item.name} ${item.account ?? ""} ${item.roleText ?? ""}`.toLowerCase().includes(q)) : targets;

  return <div className={grantStyles.page}>
    <PageHeading title={en ? "Member Core access" : "成员 Core 分配"} brandName={brandName} />
    <header className={grantStyles.header}>
      <h2>{en ? "Member Core access" : "成员 Core 分配"}</h2>
      {tenant?.tenantName && <span className={grantStyles.tenantBadge}><Building2 size={14} aria-hidden="true" />{tenant.tenantName}</span>}
    </header>
    <QueryState loading={loading} error={error} onRetry={retry}>
      {selectionMissing && <Alert type="warning" showIcon style={{ marginBottom: 16 }}
        title={en ? "The selection is outside the current authorized directory. Choose it again." : "所选对象不在当前授权目录中，请重新选择。"} />}
      {!error && !loading && (!cores.length
        ? <section className={ui.panelCard}><div className={ui.stateCard}>
          <span className={ui.stateIcon}><Blocks size={20} strokeWidth={1.75} aria-hidden="true" /></span>
          <Empty description={en ? "Ask your SaaS administrator to enable a Core for this tenant." : "请联系 SaaS 管理员为租户开通业务 Core。"} />
        </div></section>
        : !targets.length ? <section className={ui.panelCard}><div className={ui.panelBody}>
          <Empty description={en ? "No authorized directory entries." : "当前没有可管理的成员账号。"} />
        </div></section>
        : <>
          <div className={grantStyles.mobilePickers}>
            <div className={grantStyles.mobileField}>
              <label>{en ? "Member" : "成员"}</label>
              <Select<string> showSearch={{ optionFilterProp: "label" }} style={{ width: "100%" }}
                aria-label={en ? "Member" : "选择成员"} value={target?.id}
                options={targets.map(item => ({ value: item.id, label: item.account ? `${item.name} · ${item.account}` : item.name }))}
                onChange={value => choose("target", value)} />
            </div>
            <div className={grantStyles.mobileField}>
              <label>{en ? "Business" : "业务"}</label>
              <Select<string> style={{ width: "100%" }}
                aria-label={en ? "Business Core" : "已开通的业务"} value={core?.id}
                options={cores.map(item => ({ value: item.id, label: item.name }))}
                onChange={value => choose("core", value)} />
            </div>
          </div>

          <div className={grantStyles.layout}>
            <aside className={grantStyles.memberCol} aria-label={en ? "Select member" : "选择成员"}>
              <div className={grantStyles.colHeader}>
                <span className={grantStyles.colTitle}><User size={15} aria-hidden="true" />{en ? "Select member" : "选择成员"}</span>
                <span className={grantStyles.colMeta}>{en ? `${targets.length} members` : `${targets.length} 人`}</span>
              </div>
              <div className={grantStyles.memberSearch}>
                <SearchField label={en ? "Search name or account" : "搜索姓名或账号"} placeholder={en ? "Search name or account" : "搜索姓名或账号"}
                  value={keyword} onValueChange={setKeyword} />
              </div>
              <ul className={grantStyles.memberList} role="listbox" aria-label={en ? "Members" : "成员列表"}>
                {visibleMembers.map(item => {
                  const selected = target?.id === item.id;
                  return <li key={item.id}>
                    <button type="button" role="option" aria-selected={selected} className={grantStyles.memberBtn}
                      onClick={() => choose("target", item.id)}>
                      <span className={grantStyles.memberAvatar} aria-hidden="true">{item.name.slice(0, 1)}</span>
                      <span className={grantStyles.memberCopy}>
                        <strong>{item.name}</strong>
                        {item.account && <span>{item.account}</span>}
                      </span>
                      {item.roleText && <span className={grantStyles.memberRole}>{item.roleText}</span>}
                      {selected && <Check size={15} className={grantStyles.memberCheck} aria-hidden="true" />}
                    </button>
                  </li>;
                })}
                {!visibleMembers.length && <li style={{ padding: "20px 8px" }}><Empty description={en ? "No matching member" : "没有匹配的成员"} /></li>}
              </ul>
            </aside>

            <div className={grantStyles.detailCol}>
              <section className={grantStyles.coreSection} aria-label={en ? "Enabled businesses" : "已开通的业务"}>
                <div className={grantStyles.colHeader}>
                  <span className={grantStyles.colTitle}><Blocks size={15} aria-hidden="true" />{en ? "Enabled businesses" : "已开通的业务"}</span>
                  <span className={grantStyles.colMeta}>{en ? "Select one to check assignment status" : "选择一项核对分配状态"}</span>
                </div>
                <div className={grantStyles.coreGrid} role="radiogroup" aria-label={en ? "Enabled businesses" : "已开通的业务"}>
                  {cores.map(item => {
                    const selected = core?.id === item.id;
                    return <button key={item.id} type="button" role="radio" aria-checked={selected}
                      className={grantStyles.coreCard} onClick={() => choose("core", item.id)}>
                      <CoreSymbol coreId={item.id} />
                      <strong>{item.name}</strong>
                      <span className={grantStyles.radioDot} data-checked={selected || undefined} aria-hidden="true" />
                    </button>;
                  })}
                </div>
              </section>

              {!selectionMissing && target && core && <CoreMemberAssignmentPanel member={target} core={core} presentation="member-workbench" />}
            </div>
          </div>
        </>)}
    </QueryState>
  </div>;
}

function AccessDirectory({ audience, cores, targets, loading, error, retry }: {
  audience: "saas" | "tenant"; cores: readonly Pick<CoreSessionContext["assignable"][number], "id" | "name" | "version">[];
  targets: readonly Target[]; loading: boolean; error: unknown; retry: () => unknown;
}) {
  const { brandName } = usePlatformApplication(), { locale } = useLocale(), en = locale === "en-US";
  const [params, setParams] = useSearchParams();
  const target = targets.find(item => item.id === params.get("target"));
  const core = cores.find(item => item.id === params.get("core"));
  const title = audience === "saas" ? en ? "Tenant Core access" : "租户 Core 授权" : en ? "Member Core access" : "成员 Core 分配";
  const targetLabel = audience === "saas" ? en ? "Tenant" : "目标租户" : en ? "Member" : "目标成员";
  const selectionMissing = params.has("target") && !target || params.has("core") && !core;
  const choose = (key: "target" | "core", value: string | undefined) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next);
  };
  const clearAll = () => {
    const next = new URLSearchParams(params);
    next.delete("target");
    next.delete("core");
    setParams(next);
  };
  const targetStatusTone = target?.status === "active" ? "success" : target?.status === "frozen" ? "warning" : "neutral";
  const targetStatusLabel = target?.status === "active"
    ? (en ? "Active" : "正常")
    : target?.status === "frozen" ? (en ? "Frozen" : "已冻结") : (en ? "Disabled" : "已停用");

  return <><PageHeading title={title} brandName={brandName} />
    <QueryState loading={loading} error={error} onRetry={retry}>
      <div className={ui.root}>
        {selectionMissing && <Alert type="warning" title={en ? "The selection is outside the current authorized directory. Choose it again." : "所选对象不在当前授权目录中，请重新选择。"} />}
        {!error && !loading && (!cores.length
          ? <section className={ui.panelCard}><div className={ui.stateCard}>
            <span className={ui.stateIcon}><Blocks size={20} strokeWidth={1.75} aria-hidden="true" /></span>
            <Empty description={audience === "saas" ? en ? "No Core is registered in this deployment." : "当前部署尚未注册业务 Core。"
              : en ? "Ask your SaaS administrator to enable a Core for this tenant." : "请联系 SaaS 管理员为租户开通业务 Core。"} />
          </div></section>
          : <>
            <section className={ui.panelCard} aria-label={en ? "Target and Core selection" : "授权对象与 Core 选择"}>
              <div className={ui.panelHeader}>
                <div className={ui.panelTitleBlock}>
                  <div className={ui.panelTitleGroup}>
                    <h2 className={ui.panelTitle}>{en ? "Directory & Core selector" : "授权对象与业务 Core"}</h2>
                    <span className={ui.panelCount}>{en ? `${targets.length} entries · ${cores.length} Cores` : `${targets.length} 个对象 · ${cores.length} 个 Core`}</span>
                  </div>
                  <p className={ui.panelSubtitle}>{audience === "saas"
                    ? (en ? "Select a tenant and a registered Core to inspect live deployment admission and tenant access grants." : "选择租户与已注册业务 Core，读取当前部署准入与租户授权状态。")
                    : (en ? "Select a member and an assigned Core to manage member access." : "选择成员与已开通业务 Core，管理该成员的访问分配。")}</p>
                </div>
                {(target || core) && <div className={ui.panelActions}>
                  <Button type="text" size="small" onClick={clearAll}><X size={14} aria-hidden="true" />{en ? "Clear selection" : "清除选择"}</Button>
                </div>}
              </div>
              <div className={ui.selectorBar}>
                {targets.length > 0 && <div className={ui.selectorField}>
                  <span className={ui.selectorFieldLabel}>{targetLabel}</span>
                  <Select<string> showSearch={{ optionFilterProp: "label" }} allowClear popupMatchSelectWidth={false}
                    style={{ width: "100%" }} aria-label={targetLabel}
                    placeholder={audience === "saas" ? en ? "Choose a tenant" : "选择租户" : en ? "Choose a member" : "选择成员"}
                    value={target?.id} options={targets.map(item => ({ value: item.id, label: item.label }))}
                    onChange={value => choose("target", value)} />
                </div>}
                <div className={`${ui.selectorField} ${ui.selectorFieldCore}`}>
                  <span className={ui.selectorFieldLabel}>{en ? "Business Core" : "业务 Core"}</span>
                  <Select<string> aria-label={en ? "Business Core" : "业务 Core"} placeholder={en ? "Choose a Core" : "选择 Core"}
                    allowClear popupMatchSelectWidth={false} style={{ width: "100%" }}
                    value={core?.id} options={cores.map(item => ({ value: item.id, label: `${item.name} v${item.version}` }))}
                    onChange={value => choose("core", value)} />
                </div>
                {(target || core) && <div className={ui.selectorSummary}>
                  {target && <DataTableStatus variant="soft" tone={targetStatusTone}>{target.name} · {targetStatusLabel}</DataTableStatus>}
                  {core && <DataTableStatus variant="soft" tone="neutral">{`${core.name} v${core.version}`}</DataTableStatus>}
                </div>}
              </div>
            </section>

            {!targets.length ? <section className={ui.panelCard}><div className={ui.panelBody}>
              <Empty description={en ? "No authorized directory entries." : "当前没有可管理的目录对象。"} />
            </div></section>
              : !selectionMissing && (target && core
                ? audience === "saas"
                  ? <>
                    <section className={ui.panelCard} aria-label={en ? "Selected Core context" : "当前所选业务 Core"}>
                      <div className={ui.heroTop}>
                        <div className={ui.heroLead}>
                          <CoreSymbol coreId={core.id} />
                          <div className={ui.heroIdentity}>
                            <div className={ui.heroTitleRow}>
                              <h3 className={ui.heroTitle}>{core.name}</h3>
                              <span className={ui.panelCount}>{`v${core.version}`}</span>
                            </div>
                            <p className={ui.heroDesc}>{en ? `Tenant / ${target.name} · ${targetStatusLabel}` : `当前租户 / ${target.name} · ${targetStatusLabel}`}</p>
                          </div>
                        </div>
                        <DataTableStatus variant="soft" tone={targetStatusTone}>{targetStatusLabel}</DataTableStatus>
                      </div>
                    </section>
                    <div className={ui.splitGrid}>
                      <CoreDeploymentAdmissionPanel core={core} />
                      <CoreTenantGrantPanel tenant={target} core={core} />
                    </div>
                  </>
                  : <CoreMemberAssignmentPanel member={target} core={core} />
                : <>
                  {audience === "saas" && core && <CoreDeploymentAdmissionPanel core={core} />}
                  <section className={ui.panelCard} aria-label={en ? "Selection guide" : "操作引导"}>
                    <div className={ui.panelBody}>
                      <div className={ui.guideGrid}>
                        <div className={ui.guideStep}>
                          <span className={ui.stepIndex}>1</span>
                          <div className={ui.boundaryBody}>
                            <p className={ui.boundaryTitle}>{audience === "saas" ? (en ? "Choose a tenant" : "选择目标租户") : (en ? "Choose a member" : "选择目标成员")}</p>
                            <p className={ui.boundaryDesc}>{audience === "saas"
                              ? (en ? "Tenant grants only apply to active tenants; frozen or disabled accounts retain historical records." : "仅可对正常状态租户开通新 Core；冻结或停用租户保留既有授权记录。")
                              : (en ? "Select the member whose Core access should be verified or updated." : "选择需要核对或调整 Core 分配关系的成员账号。")}</p>
                          </div>
                        </div>
                        <div className={ui.guideStep}>
                          <span className={ui.stepIndex}>2</span>
                          <div className={ui.boundaryBody}>
                            <p className={ui.boundaryTitle}>{en ? "Choose a registered Core" : "选择已注册业务 Core"}</p>
                            <p className={ui.boundaryDesc}>{en ? "Reads real-time access receipts and deployment admission state from the server." : "选定后将实时读取服务端当前授权状态、修订号与部署准入预检结果。"}</p>
                          </div>
                        </div>
                      </div>
                      {!target && targets.length > 0 && <div className={ui.quickPickRow}>
                        <span className={ui.quickPickLabel}>{audience === "saas" ? (en ? "Quick pick tenant:" : "快捷选择租户：") : (en ? "Quick pick member:" : "快捷选择成员：")}</span>
                        {targets.slice(0, 6).map(item => <button key={item.id} type="button" className={ui.quickChip}
                          onClick={() => choose("target", item.id)}>
                          {audience === "saas" ? <Building2 size={13} aria-hidden="true" /> : <UserCheck size={13} aria-hidden="true" />}
                          <span>{item.name}</span>
                        </button>)}
                      </div>}
                      {!core && cores.length > 0 && <div className={ui.quickPickRow}>
                        <span className={ui.quickPickLabel}>{en ? "Quick pick Core:" : "快捷选择 Core："}</span>
                        {cores.slice(0, 6).map(item => <button key={item.id} type="button" className={ui.quickChip}
                          onClick={() => choose("core", item.id)}>
                          <Blocks size={13} aria-hidden="true" />
                          <span>{`${item.name} v${item.version}`}</span>
                        </button>)}
                      </div>}
                    </div>
                  </section>
                </>)}
          </>)}
      </div>
    </QueryState></>;
}

function TenantDirectory() {
  const { session } = usePlatformApplication(), api = useCoreManagementApi();
  const key = ["public-core-access-directory", session.currentSessionEpoch(), "saas"];
  const tenants = useQuery({ queryKey: [...key, "tenants"], queryFn: ({ signal }) =>
    session.runtime.request<PlatformTenantSummary[]>("/platform/tenants", { signal }), meta: { liveRefresh: false } });
  const cores = useQuery({ queryKey: [...key, "registered"], queryFn: ({ signal }) => api.registered(signal), meta: { liveRefresh: false } });
  return <AccessDirectory audience="saas" cores={cores.data ?? []} targets={(tenants.data ?? []).filter(item => item.tenantCode !== "platform")
    .map(item => ({ id: item.tenantId, tenantCode: item.tenantCode, name: item.tenantName, label: `${item.tenantName} (${item.tenantCode})`, status: item.tenantStatus }))}
    loading={tenants.isPending || cores.isPending} error={tenants.error || cores.error}
    retry={() => Promise.all([tenants.refetch(), cores.refetch()])} />;
}

function MemberDirectory() {
  const { session } = usePlatformApplication(), context = useCoreSession();
  const members = useQuery({ queryKey: ["public-core-access-directory", session.currentSessionEpoch(), "tenant", "members"],
    queryFn: ({ signal }) => session.runtime.request<SystemUserRow[]>("/platform/users", { signal }),
    enabled: context.data?.canManageMembers === true, meta: { liveRefresh: false } });
  if (context.data && !context.data.canManageMembers) return <Result status="403" title="403" />;
  return <MemberGrantsWorkbench cores={context.data?.assignable ?? []} targets={(members.data ?? [])
    .map(item => ({ id: item.id, name: item.displayName, account: item.account, roleText: item.roleNames?.filter(Boolean)[0], label: `${item.displayName} (${item.account})`, status: item.isActive ? "active" : "disabled" }))}
    loading={context.isPending || !context.error && members.isPending} error={context.error || members.error}
    retry={async () => {
      const current = await context.refetch();
      if (current.isError) throw current.error;
      if (!current.data?.canManageMembers) return;
      const result = await members.refetch();
      if (result.isError) throw result.error;
    }} />;
}

export function CoreAccessPage({ audience }: { audience: "saas" | "tenant" }) {
  const { user, sessionVerified } = useAdminSession();
  if (!sessionVerified || !canManagePublicResource(user, audience, audience === "saas" ? "system:tenant:manage" : "system:user:manage"))
    return <Result status="403" title="403" />;
  return audience === "saas" ? <TenantDirectory /> : <MemberDirectory />;
}
