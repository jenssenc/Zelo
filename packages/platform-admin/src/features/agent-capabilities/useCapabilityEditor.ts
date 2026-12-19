/** 模板、当前配置和人员目录共同构成编辑依据；原收据与当前状态分开读取。
 * 保留瞬时失败时的草稿；永久拒绝清除旧内容。未知写入只核原键，不自动重发。 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SystemRoleRow, SystemUserRow } from "@rental-os/platform-contracts";
import { ChangeCoreAiTenantConfigurationSchema, type CoreAiPresetReference, type CoreAiTenantConfiguration } from "@rental-os/core-contracts/ai";
import { useLocale } from "../../app/locale";
import { useAdminRuntime, isTransientRefreshError } from "../../runtime";
import { Form } from "../../components/ui";
import { createPublicManagementApi } from "../access/management-client";
import { canManageAgentCapabilities, useAgentCapabilitiesApi, type TemplateEntry } from "./client";
import { capabilityRestrictions, capabilityValues, type CapabilityValues } from "./CapabilityFields";
import { configurationRejectedBeforeCommit, readRecovery, recoveryFor, verifyConfigurationReceipt, type ConfigurationRecovery } from "./recovery";

type Basis = { current?: CoreAiTenantConfiguration; template?: TemplateEntry; users: SystemUserRow[]; roles: SystemRoleRow[];
  editable: boolean; templateUnavailable: boolean };
const denied = (error: unknown) => [401, 403].includes((error as { response?: { status?: number } })?.response?.status ?? 0);

export function useCapabilityEditor(reference: CoreAiPresetReference, journalKey: string) {
  const runtime = useAdminRuntime(), api = useAgentCapabilitiesApi(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [form] = Form.useForm<CapabilityValues>();
  const [basis, setBasis] = useState<Basis>(), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false), [error, setError] = useState<string>(), [receipt, setReceipt] = useState<string>();
  const [recovery, setRecovery] = useState(() => readRecovery(journalKey));
  const epoch = useRef(runtime.currentSessionEpoch()).current, lifetime = useRef<AbortController | null>(null);
  const inFlight = useRef<{ action: string; promise: Promise<unknown> } | null>(null), latest = useRef({ basis, ready, recovery });
  latest.current = { basis, ready, recovery };
  useLayoutEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => { controller.abort(); inFlight.current = null; };
  }, []);
  const current = () => lifetime.current && !lifetime.current.signal.aborted && epoch === runtime.currentSessionEpoch()
    && runtime.getSession().sessionVerified && canManageAgentCapabilities(runtime.getSession().user);
  const assertCurrent = (signal?: AbortSignal) => {
    if (!current() || signal?.aborted || signal && signal !== lifetime.current?.signal) throw new DOMException("原配置页面已失效", "AbortError");
    return lifetime.current!.signal;
  };
  const clearProtected = () => { setBasis(undefined); setReady(false); setDirty(false); form.resetFields(); };
  const run = (action: string, work: () => Promise<unknown>) => {
    if (inFlight.current) return inFlight.current.action === action ? inFlight.current.promise
      : Promise.reject(new Error("请等待当前操作完成"));
    const signal = assertCurrent();
    setBusy(true); setError(undefined);
    const pending = Promise.resolve().then(() => {
      if (signal.aborted) throw new DOMException("原页面已退出", "AbortError");
      return work();
    }).catch(caught => {
      if (!signal.aborted && current()) setError(previous => previous ?? text(
        "操作未完成，请核对字段、当前版本及浏览器存储后再处理。", "The operation did not finish. Check the fields, current version and browser storage."));
      throw caught;
    }).finally(() => {
      if (inFlight.current?.promise === pending) inFlight.current = null;
      if (!signal.aborted && current()) setBusy(false);
    });
    inFlight.current = { action, promise: pending };
    return pending;
  };
  const load = async () => {
    const signal = assertCurrent(), directory = createPublicManagementApi(runtime.request);
    setReady(false);
    const [observed, templates, users, roles] = await Promise.allSettled([
      api.read(reference, signal), api.templates(reference.coreId, signal), directory.users(signal), directory.roles(signal),
    ]);
    assertCurrent(signal);
    const errors = [observed, templates, users, roles].flatMap(result => result.status === "rejected" ? [result.reason] : []);
    // 一个永久拒绝不能被另一个并发网络错误遮住；旧表单不再显示。
    if ([observed, users, roles].some(result => result.status === "rejected" && denied(result.reason))) {
      clearProtected(); setError(text("当前身份无权读取配置或人员目录，请重新核对授权。", "Your identity cannot read this configuration or directory. Check your access."));
      return false;
    }
    if (observed.status === "rejected") {
      if (!isTransientRefreshError(observed.reason)) clearProtected();
      setError(text("当前配置读取失败，请重新读取后再操作。", "Could not read the current configuration. Read it again before making changes."));
      return false;
    }
    const fact = observed.value.status === "recorded" ? observed.value.configuration : undefined;
    if (fact && (fact.coreId !== reference.coreId || fact.presetId !== reference.presetId || fact.templateVersion !== reference.templateVersion)) {
      clearProtected(); setError(text("配置响应与当前能力不一致，已停止编辑。", "The configuration does not match this capability. Editing stopped."));
      return false;
    }
    const template = templates.status === "fulfilled" ? templates.value.find(item => item.coreId === reference.coreId
      && item.template.id === reference.presetId && item.template.version === reference.templateVersion) : undefined;
    const compatible = Boolean(template && (!fact || fact.templateDigest === template.templateDigest));
    const complete = compatible && users.status === "fulfilled" && roles.status === "fulfilled";
    if (!complete) {
      // 模板或目录失效仍可停用准确的旧配置；不拿部分读取替换未保存表单。
      const transient = errors.length > 0 && errors.every(isTransientRefreshError);
      if (!transient) { form.resetFields(); setDirty(false); }
      // Core授权撤销可能只使模板接口403；当前配置读口仍成功时保留紧急停用。
      setBasis(previous => ({ current: fact, template: template ?? (transient ? previous?.template : undefined),
        users: transient ? previous?.users ?? [] : [], roles: transient ? previous?.roles ?? [] : [],
        editable: false, templateUnavailable: !transient && !compatible }));
      setReady(true);
      setError(!compatible ? text("此模板版本暂不可编辑。已有配置仍可停用，原保存结果仍可核对。", "This template version is unavailable for editing. Existing configuration can still be disabled or reconciled.")
        : text("人员目录读取失败，请重新读取后编辑。", "The assignee directory could not be read. Reload before editing."));
      return false;
    }
    try {
      const values = capabilityValues(template!.template, fact);
      assertCurrent(signal); form.resetFields(); form.setFieldsValue(values);
      setBasis({ current: fact, template, users: users.status === "fulfilled" ? users.value : [],
        roles: roles.status === "fulfilled" ? roles.value : [], editable: true, templateUnavailable: false });
      setDirty(false); setReady(true); setError(undefined); return true;
    } catch {
      form.resetFields(); setDirty(false);
      setBasis({ current: fact, template, users: [], roles: [], editable: false, templateUnavailable: true }); setReady(true);
      setError(text("原配置与模板上限不一致，只能核对或停用。", "The configuration no longer matches the template. Only reconciliation or disabling is available."));
      return false;
    }
  };
  useEffect(() => { void run("read", load).catch(() => undefined); }, []);
  const refresh = () => run("read", async () => {
    if (!await load()) throw new Error("最新编辑依据尚不可用");
  });
  const assertNoOriginal = () => {
    const stored = readRecovery(journalKey);
    if (stored.original || stored.corrupt) { setRecovery(stored); throw new Error("请先核对原保存结果"); }
  };
  const settle = (original: ConfigurationRecovery) => {
    assertCurrent();
    const stored = readRecovery(journalKey);
    if (stored.corrupt || stored.original?.operationId !== original.operationId) throw new Error("本机原操作定位发生变化");
    sessionStorage.removeItem(journalKey); setRecovery({ corrupt: false });
  };
  const save = (values: CapabilityValues, stopping = false) => run(stopping ? "stop" : "save", async () => {
    const signal = assertCurrent(), state = latest.current;
    assertNoOriginal();
    if (!state.ready || !state.basis || !stopping && !state.basis.editable) throw new Error("请先读取当前配置");
    const fact = state.basis.current, template = state.basis.template;
    if (stopping && !fact?.enabled) throw new Error("当前没有已启用的配置");
    const input = ChangeCoreAiTenantConfigurationSchema.parse({ ...reference, expectedRevision: fact?.revision ?? 0,
      operationId: crypto.randomUUID(), enabled: stopping ? false : values.enabled,
      assignees: stopping ? fact!.assignees : { users: values.users, roles: values.roles },
      restrictions: stopping ? fact!.restrictions : capabilityRestrictions(template!.template, values) });
    const original = await recoveryFor(input, stopping ? fact!.templateDigest : template!.templateDigest);
    assertCurrent(signal); assertNoOriginal();
    // 摘要/原键持久化失败时绝不派发；缓存内容永远不被作为重发请求。
    sessionStorage.setItem(journalKey, JSON.stringify(original)); setRecovery({ original, corrupt: false }); setReceipt(undefined);
    try {
      const result = await api.change(input, signal);
      await verifyConfigurationReceipt(original, result); assertCurrent(signal);
    } catch (caught) {
      if (!signal.aborted && current()) {
        if (configurationRejectedBeforeCommit(caught)) {
          settle(original); setReady(false);
          setError(text("配置未被接受，请重新读取当前版本与分配对象后修改。", "The change was rejected. Reload the current version and assignees before editing."));
          if (denied(caught)) clearProtected();
        } else setError(text("保存结果待核，请查询原操作；不要再次保存。", "Save outcome unconfirmed. Check the original operation before saving again."));
      }
      throw caught;
    }
    settle(original); setReceipt(original.operationId); setDirty(false);
    // 保存成功后的读失败单独提示，不改写原成功事实，不重复派发。
    await load();
  });
  const reconcile = () => run("reconcile", async () => {
    const signal = assertCurrent();
    const original = readRecovery(journalKey).original;
    if (!original) throw new Error("没有可核对的原操作");
    setRecovery({ original, corrupt: false });
    try {
      const observed = await api.operation({ coreId: original.coreId, presetId: original.presetId,
        templateVersion: original.templateVersion, operationId: original.operationId }, signal);
      assertCurrent(signal);
      if (observed.status !== "recorded") throw new Error("原收据尚不可用");
      await verifyConfigurationReceipt(original, observed.configuration); assertCurrent(signal);
      settle(original); setReceipt(original.operationId); setDirty(false); await load();
    } catch (caught) {
      if (!signal.aborted && current()) {
        if (denied(caught)) clearProtected();
        setError(text("尚无法核定原保存结果。继续保留原编号，不能重发。", "The original save remains unconfirmed. Its reference is retained; do not resubmit."));
      }
      throw caught;
    }
  });
  return { form, basis, dirty, setDirty, busy, ready, error, receipt, recovery, refresh, save, reconcile };
}
