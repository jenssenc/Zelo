/** 负责人要求保留的双通道动态交互演示。所有材料为固定虚构样例，仅在当前身份内存按脚本驱动对话与右侧独立侧窗（成果工作区）实时联动，不调用模型、任务或业务接口。 */
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useLocale } from "../../app/locale";
import { PlatformApplicationContext, usePlatformApplication, type PlatformAgentDemoSession, type PlatformAgentDemoStreamSource, type PlatformAgentDemoStreamTool } from "../../application-context";
import { Alert, Button, Tabs } from "../../components/ui";
import { ContentTransition } from "../../components/workspace/ContentTransition";
import { useAgentWorkspaceControls } from "./AgentResultWorkspace";
import { isMotionReduced } from "../../app/motionPreferences";
import { useAdminRuntime, useAdminSession } from "../../runtime";

export type DemoPhase =
  | "idle"
  | "analyzing"
  | "comparing"
  | "drafting"
  | "awaiting_approval"
  | "executing"
  | "verified";

export type DemoSchemeKind = "rail" | "express";
export type DemoTabKey = "results" | "plan" | "approvals" | "activity";
export type DemoStepStatus = "pending" | "running" | "waiting" | "done";

export interface DemoStepItem {
  id: string;
  title: string;
  detail: string;
  status: DemoStepStatus;
  durationText?: string;
}

export interface DemoActivityEntry {
  id: string;
  time: string;
  label: string;
  detail: string;
}

export interface AgentDemoController {
  available: boolean;
  receiptCurrent(): boolean;
  phase: DemoPhase;
  scheme: DemoSchemeKind;
  revision: number;
  running: boolean;
  interrupted: boolean;
  activeTab: DemoTabKey;
  setActiveTab(tab: DemoTabKey): void;
  steps: readonly DemoStepItem[];
  activities: readonly DemoActivityEntry[];
  session: PlatformAgentDemoSession;
  startExample(kind?: DemoSchemeKind): void;
  approveDraft(): void;
  requestExpressReplan(): void;
  resetDemo(): void;
}

const DEMO_CHAT_ID = "demo-multimodal";

// In a composed host the shared router can only resolve a real capability.
// Older single-chat hosts receive the explicit demoSession on the same port.
function demoChat(options: React.ContextType<typeof PlatformApplicationContext>) {
  return options?.agentDemoChat ?? (options?.agentContributions === undefined ? options?.agentWorkspaceChat : undefined);
}

function demoPause(ms: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.reject(new DOMException("Stopped", "AbortError"));
  if (isMotionReduced()) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(new DOMException("Stopped", "AbortError")); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function nowClockLabel() {
  const date = new Date();
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:${String(date.getSeconds()).padStart(2, "0")}`;
}

function buildInitialSteps(en: boolean): DemoStepItem[] {
  const t = (zh: string, english: string) => en ? english : zh;
  return [
    { id: "order", title: t("核对货主订单与交付约束", "Check order & delivery constraints"), detail: t("读取 DEMO-001 货物规格、起讫站点与 72h 时效要求", "Read DEMO-001 cargo specs, route and 72h SLA"), status: "pending" },
    { id: "capacity", title: t("检索公铁班列与公路短驳运力", "Query rail schedule & road capacity"), detail: t("比选公铁联运与全程公路直达的舱位、资质与报价", "Compare intermodal rail-road vs direct road options"), status: "pending" },
    { id: "draft", title: t("编排一单三段运单拆分草稿", "Compose 3-leg waybill draft"), detail: t("建立主订单与三段承运运单的交接与计费快照", "Build order-to-waybill links and handover checkpoints"), status: "pending" },
    { id: "approval", title: t("刚性检查点：人工审核方案", "Checkpoint: human review & approval"), detail: t("下发拆单与锁定运力前，等待负责人在工作区确认", "Await human confirmation before carrier assignment"), status: "pending" },
    { id: "commit", title: t("通过多式联运 Core 生成分段运单", "Submit split waybills via Core"), detail: t("按批准版本幂等创建 DEMO-WB-001～003 并记录原收据", "Create DEMO-WB-001..003 and record original receipt"), status: "pending" },
    { id: "verify", title: t("核验原收据与三轴交付状态", "Verify original receipt & delivery status"), detail: t("分别核实方案、模拟业务回执与零资金扣款边界", "Reconcile plan, simulated receipt and zero-charge boundary"), status: "pending" },
  ];
}

export function useAgentMultimodalDemo({ active, locale, onEnsurePanelOpen, onResetPanelClose }: {
  active: boolean;
  locale: string;
  onEnsurePanelOpen: () => void;
  onResetPanelClose?: () => void;
}): AgentDemoController {
  const runtime = useAdminRuntime(), sessionScope = useAdminSession(), epoch = runtime.currentSessionEpoch();
  const location = useLocation(), options = useContext(PlatformApplicationContext);
  const params = new URLSearchParams(location.search);
  const available = active && !!demoChat(options) && params.getAll("demo").length === 1 && params.get("demo") === "multimodal"
    && !["task", "admission", "conversation", "capability", "role", "view"].some(name => params.has(name));
  const visit = available ? location.key : undefined;
  const owner = JSON.stringify([sessionScope.sessionVerified, sessionScope.tenant?.tenantId, sessionScope.user, epoch, visit]);
  const live = useRef({ available, owner }); live.current = { available, owner };
  const mounted = useRef(false);
  const ownsSession = () => {
    const now = runtime.getSession();
    return mounted.current && live.current.owner === owner && !runtime.currentSessionSignal().aborted
      && runtime.currentSessionEpoch() === epoch && now.sessionVerified && !!now.tenant?.tenantId && !!now.user?.id
      && !now.user.isSaasAdmin && !now.user.mustChangePassword
      && owner === JSON.stringify([now.sessionVerified, now.tenant.tenantId, now.user, epoch, visit]);
  };
  const current = () => ownsSession() && live.current.available && !document.hidden
    && window.location.pathname === location.pathname && window.location.search === location.search && window.location.hash === location.hash;
  const en = locale === "en-US";
  const t = useCallback((zh: string, english: string) => en ? english : zh, [en]);
  const [phase, setPhase] = useState<DemoPhase>("idle");
  const [scheme, setScheme] = useState<DemoSchemeKind>("rail");
  const [revision, setRevision] = useState(1);
  const [running, setRunning] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [activeTab, selectTab] = useState<DemoTabKey>("results");
  const manualTab = useRef(false), opened = useRef(false);
  const setActiveTab = useCallback((tab: DemoTabKey) => {
    if (!current()) return;
    manualTab.current = true; selectTab(tab);
  }, [owner, runtime]);
  const followTab = useCallback((tab: DemoTabKey) => { if (!manualTab.current) selectTab(tab); }, []);
  const [resetVersion, setResetVersion] = useState(0);
  const resetRef = useRef(0);
  const [steps, setSteps] = useState<DemoStepItem[]>(() => buildInitialSteps(en));
  const [activities, setActivities] = useState<DemoActivityEntry[]>([]);
  const [queuedPrompt, setQueuedPrompt] = useState<{ id: string; text: string; chatId: string } | null>(null);
  const generationRef = useRef(0);
  const playback = useRef<AbortController | null>(null), queued = useRef<string | null>(null);
  const stateRef = useRef({ phase, scheme, revision, running });
  stateRef.current = { phase, scheme, revision, running };

  useEffect(() => {
    setSteps(prev => {
      const templates = buildInitialSteps(en);
      return templates.map((item, idx) => ({ ...item, status: prev[idx]?.status ?? "pending", durationText: prev[idx]?.durationText }));
    });
  }, [en]);

  // The conversation unmounts on leaving the demo, while its panel controller
  // belongs to the shell. Retire both together, including queued decisions.
  useLayoutEffect(() => {
    mounted.current = true;
    const stop = () => { if (playback.current) setInterrupted(true);
      generationRef.current++; playback.current?.abort(); playback.current = null;
      queued.current = null; setQueuedPrompt(null); setRunning(false);
      stateRef.current = { ...stateRef.current, running: false }; };
    stop(); manualTab.current = false; opened.current = false;
    stateRef.current = { phase: 'idle', scheme: 'rail', revision: 1, running: false };
    setInterrupted(false);
    setPhase('idle'); setScheme('rail'); setRevision(1); selectTab('results');
    setSteps(buildInitialSteps(en)); setActivities([]); setResetVersion(++resetRef.current);
    const hidden = () => { if (document.hidden) stop(); };
    const signal = runtime.currentSessionSignal(); signal.addEventListener('abort', stop);
    document.addEventListener('visibilitychange', hidden);
    return () => { mounted.current = false; generationRef.current++; playback.current?.abort(); playback.current = null;
      signal.removeEventListener('abort', stop); document.removeEventListener('visibilitychange', hidden); };
  }, [available, owner, runtime]);

  const appendActivity = useCallback((label: string, detail: string) => {
    setActivities(current => [...current, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, time: nowClockLabel(), label, detail }]);
  }, []);

  const updateStep = useCallback((index: number, status: DemoStepStatus, durationText?: string) => {
    setSteps(current => current.map((step, idx) => idx === index ? { ...step, status, ...(durationText ? { durationText } : {}) } : step));
  }, []);

  const resetDemo = useCallback(() => {
    if (!current() || resetRef.current !== resetVersion) return;
    generationRef.current += 1;
    playback.current?.abort(); playback.current = null; queued.current = null;
    manualTab.current = false; opened.current = false;
    stateRef.current = { phase: 'idle', scheme: 'rail', revision: 1, running: false };
    setInterrupted(false);
    setRunning(false);
    setPhase("idle");
    setScheme("rail");
    setRevision(1);
    selectTab("results");
    setSteps(buildInitialSteps(en));
    setActivities([]);
    setQueuedPrompt(null);
    setResetVersion(++resetRef.current);
    onResetPanelClose?.();
  }, [en, onResetPanelClose, owner, runtime, resetVersion]);

  const enqueueActionPrompt = useCallback((text: string) => {
    if (!current() || resetRef.current !== resetVersion || stateRef.current.running || queued.current) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    queued.current = id;
    setQueuedPrompt({ id, text, chatId: DEMO_CHAT_ID });
  }, [owner, runtime, resetVersion]);

  const startExample = useCallback((kind: DemoSchemeKind = "rail") => {
    if (stateRef.current.phase !== "idle" || stateRef.current.running) return;
    const prompt = kind === "express"
      ? t("为紧急订单 DEMO-001（平顶山→苏州，64吨工业卷材）优先按最快公路加急时效编排三段联运方案，生成草稿供我审核。",
        "Prepare an express road-priority 3-leg transport plan for urgent order DEMO-001 (64t coils) and pause for my review.")
      : t("为订单 DEMO-001（平顶山→苏州，64吨工业卷材）编排公铁联运三段方案，核算各段承运报价并准备一单制拆单草稿，待我审核后再下发。",
        "Prepare a road–rail–road 3-leg plan for shipment DEMO-001 (64t coils), compare carrier quotes, and hold the split-waybill draft for my approval.");
    enqueueActionPrompt(prompt);
  }, [enqueueActionPrompt, t]);

  const approvalPrompt = useCallback((rev: number) => t(
    `批准方案草稿 v${rev}，按受控规则生成三张分段运单并核验模拟回执。`,
    `Approve draft v${rev}: generate the three leg waybills via Core and verify the simulated receipt.`), [t]);
  const reviewing = useCallback(() => phase === "awaiting_approval" && stateRef.current.phase === phase
    && !stateRef.current.running && stateRef.current.revision === revision && stateRef.current.scheme === scheme,
  [phase, revision, scheme]);
  const approveDraft = useCallback(() => {
    if (reviewing()) enqueueActionPrompt(approvalPrompt(revision));
  }, [enqueueActionPrompt, approvalPrompt, revision, reviewing]);

  const requestExpressReplan = useCallback(() => {
    if (!reviewing()) return;
    const targetExpress = scheme === "rail";
    enqueueActionPrompt(targetExpress
      ? t("客户要求提前至 40 小时内送达，请保留订单事实，局部重规划为干线公路加急联运方案供我重审。",
        "Customer tightened SLA to 40h. Keep order facts and partially re-plan to the express road option for re-approval.")
      : t("恢复按成本优先的公铁联运标准方案重新生成草稿供我审核。",
        "Switch back to the cost-optimal road–rail–road intermodal plan for review."));
  }, [enqueueActionPrompt, reviewing, scheme, t]);

  const suggestions = useMemo(() => [
    {
      label: t("比较公铁联运方案", "Compare road and rail options"),
      description: t("核算三段运费，生成待审运单。", "Compare costs and prepare waybills for review."),
      prompt: t("为订单 DEMO-001（平顶山→苏州，64吨工业卷材）编排公铁联运三段方案，核算各段承运报价并准备一单制拆单草稿，待我审核后再下发。",
        "Prepare a road–rail–road 3-leg plan for shipment DEMO-001 (64t coils), compare carrier quotes, and hold the split-waybill draft for my approval."),
      icon: "activity" as const,
    },
    {
      label: t("规划 40 小时加急方案", "Plan for a 40-hour deadline"),
      description: t("比较公路直达和接驳，提交方案供审核。", "Compare express routes and pause for review."),
      prompt: t("为紧急订单 DEMO-001（平顶山→苏州，64吨工业卷材）优先按最快公路加急时效编排三段联运方案，生成草稿供我审核。",
        "Prepare an express road-priority 3-leg transport plan for urgent order DEMO-001 (64t coils) and pause for my review."),
      icon: "search" as const,
    },
  ], [t]);

  const respond: PlatformAgentDemoSession["respond"] = useCallback(async function* (messages, { signal: sourceSignal }) {
    if (!current() || resetRef.current !== resetVersion || sourceSignal.aborted || playback.current) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); playback.current = controller;
    const signal = AbortSignal.any([sourceSignal, controller.signal, runtime.currentSessionSignal()]);
    const token = ++generationRef.current;
    const isCurrent = () => token === generationRef.current && !signal.aborted && current();
    const lastPrompt = (messages.filter(m => m.role === "user").at(-1)?.content ?? "").trim();
    const currentState = { ...stateRef.current };
    // Only the exact demo command approves the displayed revision. Merely
    // mentioning approval (including a refusal) must leave that draft intact.
    // Replanning leaves the user's input intact. A short approval typed for
    // v1 must not approve v2 when sent after the panel has changed.
    const command = lastPrompt.replace(/[。.!！]$/u, "").toLowerCase();
    const isApprovalTurn = currentState.phase === "awaiting_approval"
      && (currentState.revision === 1 && /^(?:批准方案|approve)$/u.test(command)
        || command === "批准方案 v" + currentState.revision || command === "approve v" + currentState.revision
        || lastPrompt === approvalPrompt(currentState.revision));
    const chosenScheme: DemoSchemeKind = isApprovalTurn
      ? currentState.scheme
      : /加急|最快|40\s*小时|express|40h/iu.test(lastPrompt) ? "express" : "rail";
    const isReplanTurn = currentState.phase === "awaiting_approval" && chosenScheme !== currentState.scheme
      && (/^(?:改用加急方案|switch to express)[。.!！]?$/iu.test(lastPrompt) || [
          t("客户要求提前至 40 小时内送达，请保留订单事实，局部重规划为干线公路加急联运方案供我重审。",
            "Customer tightened SLA to 40h. Keep order facts and partially re-plan to the express road option for re-approval."),
          t("恢复按成本优先的公铁联运标准方案重新生成草稿供我审核。",
            "Switch back to the cost-optimal road–rail–road intermodal plan for review."),
        ].includes(lastPrompt));
    const nextRevision = isApprovalTurn ? currentState.revision : isReplanTurn ? currentState.revision + 1 : 1;

    const sources: PlatformAgentDemoStreamSource[] = [
      {
        id: "demo-src-order",
        title: t("多式联运订单主档 · DEMO-001（示例）", "Multimodal Order Master · DEMO-001 (Sample)"),
        url: `${window.location.origin}/agent?demo=multimodal`,
        description: t("本地演示来源：64吨冷轧卷材，平顶山卫东集配中心 → 苏州工业园交付仓。", "Local demo fixture: 64t coils, Pingdingshan → Suzhou."),
        brand: "web",
      },
      {
        id: "demo-src-tariff",
        title: t("公铁联运班列时刻与合格承运商运价目录（示例）", "Rail Schedule & Qualified Carrier Tariff (Sample)"),
        url: `${window.location.origin}/agent?demo=multimodal`,
        description: t("本地演示来源：核验承运资质、班列舱位与分段计价规则，未发起真实接口调用。", "Local demo fixture: carrier qualifications and leg tariffs."),
        brand: "web",
      },
    ];

    stateRef.current = { ...currentState, running: true };
    setRunning(true); setInterrupted(false);
    try {
      if (!opened.current) { opened.current = true; onEnsurePanelOpen(); }
      if (currentState.phase === "verified") {
        yield { type: "text", delta: t("此方案已完成模拟核验。可在成果区查看模拟回执，或点击重新演示。",
          "This plan has been verified in the demo. View its simulated receipt in Results or replay the demo.") };
        return;
      }
      if (currentState.phase !== "idle" && currentState.phase !== "awaiting_approval") {
        setInterrupted(true);
        yield { type: "text", delta: t("演示回放已中断。请点击重新演示，原步骤不会自动重做。",
          "Playback stopped. Choose Replay demo to start again. No steps were repeated.") };
        return;
      }
      if (currentState.phase === "awaiting_approval" && !isApprovalTurn && !isReplanTurn) {
        yield { type: "text", delta: t(`草稿 v${currentState.revision} 保持待审。请在审批页选择批准或重规划，也可输入“批准方案 v${currentState.revision}”。`,
          `Draft v${currentState.revision} is still pending. Use the review actions or type 'Approve v${currentState.revision}'.`) };
        return;
      }
      if (isApprovalTurn) {
        stateRef.current = { ...stateRef.current, phase: "executing" };
        setPhase("executing");
        followTab("results");
        updateStep(3, "done", t("人工已批", "Approved"));
        updateStep(4, "running");
        appendActivity(t(`人工批准方案 v${nextRevision}`, `Approved draft v${nextRevision}`),
          t("绑定当前草稿版本哈希，开始执行模拟 Core 拆单。", "Bound draft revision hash; starting simulated Core split."));

        yield {
          type: "reasoning",
          delta: t(`已收到针对 DEMO-001 草稿 v${nextRevision} 的批准决定。正在校验版本一致性并调用多式联运 Core 幂等拆单接口，随后核对原收据。`,
            `Received approval for DEMO-001 draft v${nextRevision}. Verifying revision hash, submitting split waybills via Core, and reconciling original receipt.`),
        };
        await demoPause(450, signal);
        if (!isCurrent()) return;
        yield { type: "reasoning-end", seconds: 1 };

        const commitToolBase: PlatformAgentDemoStreamTool = {
          id: `demo-commit-v${nextRevision}`,
          name: t("提交多式联运 Core 原子拆单", "Submit atomic waybill split via Core"),
          kind: "query",
          brand: "web",
          status: "running",
          summary: t("正在签发 3 张分段运单", "Issuing 3 leg waybills"),
          input: `core:multimodal:order.splitWaybills({ orderId: "DEMO-001", draftRevision: ${nextRevision}, operationId: "DEMO-OP-00${nextRevision}" })`,
        };
        yield { type: "tool", tool: commitToolBase };
        await demoPause(720, signal);
        if (!isCurrent()) return;

        updateStep(4, "done", "0.7s");
        updateStep(5, "running");
        yield {
          type: "tool",
          tool: {
            ...commitToolBase,
            status: "done",
            summary: t("已生成 DEMO-WB-001～003", "DEMO-WB-001..003 created"),
            output: "DEMO-WB-001 (公路集货) | DEMO-WB-002 (干线运输) | DEMO-WB-003 (末端配送)\nreceiptId: DEMO-RECEIPT-001",
          },
        };
        if (!isCurrent()) return;
        appendActivity(t("生成模拟分段运单", "Generated simulated leg waybills"), "DEMO-WB-001 / DEMO-WB-002 / DEMO-WB-003");

        const verifyToolBase: PlatformAgentDemoStreamTool = {
          id: `demo-verify-v${nextRevision}`,
          name: t("读取原收据并执行三轴交付核验", "Reconcile original receipt & verify delivery"),
          kind: "search",
          brand: "web",
          status: "running",
          summary: t("核对 DEMO-RECEIPT-001", "Checking DEMO-RECEIPT-001"),
          queries: ["DEMO-RECEIPT-001", "一单三运单交接链路完整性"],
        };
        yield { type: "tool", tool: verifyToolBase };
        await demoPause(620, signal);
        if (!isCurrent()) return;

        updateStep(5, "done", "0.6s");
        stateRef.current = { ...stateRef.current, phase: "verified" };
        setPhase("verified");
        appendActivity(t("完成模拟回执核验", "Completed receipt verification"),
          t("原收据 DEMO-RECEIPT-001 与批准版本一致，未产生真实业务写入或扣费。", "DEMO-RECEIPT-001 reconciled; zero live writes or charges."));

        yield {
          type: "tool",
          tool: {
            ...verifyToolBase,
            status: "done",
            summary: t("核验通过 · DEMO-RECEIPT-001", "Verified · DEMO-RECEIPT-001"),
            sources,
          },
        };
        if (!isCurrent()) return;
        yield { type: "sources", sources };

        const reply = en
          ? `### Simulated Execution & Verification Complete\n\nApproved draft **v${nextRevision}** has been processed in local playback:\n\n- **Master Order:** \`DEMO-001\` linked to **3 leg waybills** (\`DEMO-WB-001\` to \`DEMO-WB-003\`)\n- **Original Receipt:** \`DEMO-RECEIPT-001\` verified against draft v${nextRevision}\n- **Accounting & Safety:** Fictional demonstration only — no carrier dispatch, invoice, or payment was executed.\n\nThe live execution summary and waybill tracker are now updated in the right workspace.`
          : `### 模拟拆单与原收据核验已完成\n\n已按你批准的 **草稿 v${nextRevision}** 完成受控执行回放，右侧工作区已实时更新为执行回执与分段跟踪视图：\n\n- **一单制主单关联**：订单 \`DEMO-001\` 已绑定 **3 张分段运单**（\`DEMO-WB-001\` ～ \`DEMO-WB-003\`）\n- **原收据对账**：回执 \`DEMO-RECEIPT-001\` 与批准版本一致，交接节点完整\n- **账务与安全边界**：本次仅为本地演示回放，未向真实承运商发单，未产生开票或资金扣款 [1] [2]`;
        for (const chunk of isMotionReduced() ? [reply] : reply.match(en ? /(?:\S+\s*){1,4}/g : /[\s\S]{1,10}/gu) ?? [reply]) {
          await demoPause(24, signal);
          if (!isCurrent()) return;
          yield { type: "text", delta: chunk };
        }
        return;
      }

      // 初次规划或局部重规划流程
      setScheme(chosenScheme);
      setRevision(nextRevision);
      stateRef.current = { ...stateRef.current, scheme: chosenScheme, revision: nextRevision };
      followTab("results");

      if (!isReplanTurn) {
        setSteps(buildInitialSteps(en));
        setActivities([]);
        setPhase("analyzing");
        updateStep(0, "running");
        appendActivity(t("受理演示目标", "Accepted demo goal"),
          t("启动多式联运规划演示，右侧工作区开始同步构建方案。", "Started multimodal planning playback; syncing right workspace."));
      } else {
        setPhase("comparing");
        updateStep(0, "done", t("已冻结", "Unchanged"));
        updateStep(1, "running");
        updateStep(2, "pending");
        updateStep(3, "pending");
        appendActivity(t(`触发局部重规划 v${nextRevision}`, `Triggered partial re-plan v${nextRevision}`),
          t("保留订单 DEMO-001 已核对事实，淘汰旧待审草稿并重新比选运力。", "Preserved DEMO-001 order facts; superseding prior draft."));
      }

      yield {
        type: "reasoning",
        delta: isReplanTurn
          ? t(`保留已核实的订单 DEMO-001 货物与交接事实，将旧草稿标为已替代，按新时效约束重新检索运力并生成草稿 v${nextRevision}。`,
            `Preserving verified order facts for DEMO-001, marking previous draft superseded, and re-planning draft v${nextRevision}.`)
          : t("先读取订单 DEMO-001 的货物重量、起讫站点与时效红线，再检索平顶山至苏州公铁联运班列与两端短驳运力，编排一单三段草稿并在下发前停在人工审核节点。",
            "Reading DEMO-001 cargo and SLA constraints, querying rail/road capacity, composing a 3-leg split-waybill draft, and pausing at the mandatory human review gate."),
      };
      await demoPause(480, signal);
      if (!isCurrent()) return;
      yield { type: "reasoning-end", seconds: 2 };

      if (!isReplanTurn) {
        const readOrderTool: PlatformAgentDemoStreamTool = {
          id: `demo-order-v${nextRevision}`,
          name: t("读取订单与交接约束 · DEMO-001", "Read order & handover constraints · DEMO-001"),
          kind: "query",
          brand: "web",
          status: "running",
          summary: t("读取货主、箱型与时效要求", "Reading cargo & SLA"),
          input: `core:multimodal:order.read({ orderId: "DEMO-001" })`,
        };
        yield { type: "tool", tool: readOrderTool };
        await demoPause(680, signal);
        if (!isCurrent()) return;

        updateStep(0, "done", "0.7s");
        updateStep(1, "running");
        setPhase("comparing");
        appendActivity(t("完成订单与货物核对", "Verified order & cargo constraints"),
          t("64吨冷轧卷材（2×标准重箱），平顶山卫东 → 苏州工业园。", "64t cold-rolled coils (2 heavy containers), Pingdingshan → Suzhou."));
        yield {
          type: "tool",
          tool: {
            ...readOrderTool,
            status: "done",
            summary: t("64吨卷材 · 2标准箱 · 限72h", "64t coils · 2 containers · 72h SLA"),
            output: "货主：中原新材平顶山基地 | 路线：平顶山卫东集配中心 → 苏州工业园交付仓 | 货物：64吨冷轧工业卷材",
          },
        };
        if (!isCurrent()) return;
      }

      const capacityTool: PlatformAgentDemoStreamTool = {
        id: `demo-capacity-v${nextRevision}`,
        name: t("检索班列时刻与合格承运商报价", "Query schedules & carrier quotes"),
        kind: "search",
        brand: "web",
        status: "running",
        summary: t("比选 2 套联运路径与 3 类承运资质", "Comparing 2 route options"),
        queries: [t("平顶山西—苏州西 货运班列舱位", "Pingdingshan–Suzhou rail freight slot"), t("重箱短驳承运资质与分段运价", "Heavy container drayage tariff")],
      };
      yield { type: "tool", tool: capacityTool };
      await demoPause(760, signal);
      if (!isCurrent()) return;

      updateStep(1, "done", "0.8s");
      updateStep(2, "running");
      setPhase("drafting");
      appendActivity(t("生成多方案运价与时效对比", "Generated scheme cost & SLA comparison"),
        chosenScheme === "express"
          ? t("选定方案 B：干线公路加急联运（预计 38h · ¥19,600）", "Selected Option B: Express road intermodal (38h · ¥19,600)")
          : t("选定方案 A：公铁公标准联运（预计 54h · ¥14,800）", "Selected Option A: Road–rail–road intermodal (54h · ¥14,800)"));
      yield {
        type: "tool",
        tool: {
          ...capacityTool,
          status: "done",
          summary: t("已匹配 2 套候选方案、3 家合格承运商", "Matched 2 schemes & 3 carriers"),
          sources,
        },
      };
      if (!isCurrent()) return;
      yield { type: "sources", sources };
      if (!isCurrent()) return;

      const draftTool: PlatformAgentDemoStreamTool = {
        id: `demo-draft-v${nextRevision}`,
        name: t(`生成一单三运单拆分草稿 v${nextRevision}`, `Compose 3-leg split-waybill draft v${nextRevision}`),
        kind: "query",
        brand: "web",
        status: "running",
        summary: t("编排三段交接节点与费用明细", "Building 3-leg handover schedule"),
        input: `core:multimodal:plan.prepareDraft({ orderId: "DEMO-001", scheme: "${chosenScheme}", revision: ${nextRevision} })`,
      };
      yield { type: "tool", tool: draftTool };
      await demoPause(720, signal);
      if (!isCurrent()) return;

      updateStep(2, "done", "0.7s");
      updateStep(3, "waiting");
      stateRef.current = { ...stateRef.current, phase: "awaiting_approval" };
      setPhase("awaiting_approval");
      followTab("approvals");
      appendActivity(t(`草稿 v${nextRevision} 就绪，等待人工审核`, `Draft v${nextRevision} ready; awaiting human review`),
        t("已触及刚性审批检查点，未经确认不会下发承运商或写库。", "Mandatory review gate active; awaiting confirmation in workspace."));
      yield {
        type: "tool",
        tool: {
          ...draftTool,
          status: "done",
          summary: chosenScheme === "express"
            ? t(`草稿 v${nextRevision} · ¥19,600 · 38小时`, `Draft v${nextRevision} · ¥19,600 · 38h`)
            : t(`草稿 v${nextRevision} · ¥14,800 · 54小时`, `Draft v${nextRevision} · ¥14,800 · 54h`),
          output: chosenScheme === "express"
            ? "第1段 集货短驳(¥2,400) + 第2段 双驾干线直达(¥14,600) + 第3段 园区精配(¥2,600)"
            : "第1段 公路集货(¥2,400) + 第2段 铁路班列干线(¥9,600) + 第3段 公路配送(¥2,800)",
        },
      };

      const draftReply = chosenScheme === "express"
        ? (en
          ? `### Express Intermodal Draft v${nextRevision} Ready for Review\n\nOrder \`DEMO-001\` facts were preserved and re-planned for **38-hour express delivery**:\n\n1. **Leg 1 · Origin Pickup:** Pingdingshan Hub → Expressway Dispatch Port (\`4h · ¥2,400\`)\n2. **Leg 2 · Dual-Driver Trunk Linehaul:** Pingdingshan → Suzhou West Hub (\`29h · ¥14,600\`)\n3. **Leg 3 · Final Park Delivery:** Suzhou West Hub → Suzhou Industrial Park (\`5h · ¥2,600\`)\n\n**Paused for human review:** Please inspect the live comparison and 3-leg schedule in the right workspace, then click **Approve & Generate Waybills** to continue. [1] [2]`
          : `### 加急联运方案草稿 v${nextRevision} 已生成（待你审核）\n\n已保留订单 \`DEMO-001\` 原核对事实，按 **40 小时内加急送达** 完成局部重规划，右侧工作区已实时刷新：\n\n1. **第一段 · 集货接驳**：平顶山卫东集配中心 → 高速干线集结港（\`4h · ¥2,400\`，豫鹰重卡短驳）\n2. **第二段 · 双驾干线直达**：平顶山干线港 → 苏州西分拨枢纽（\`29h · ¥14,600\`，中州干线快运）\n3. **第三段 · 末端园区精配**：苏州西分拨枢纽 → 苏州工业园交付仓（\`5h · ¥2,600\`，苏吴城配车队）\n\n**当前已停在人工审核节点**：正式下发拆单前不会锁定运力或产生费用。请在右侧工作区核对方案明细并点击 **「批准方案并生成分段运单」** 继续。[1] [2]`)
        : (en
          ? `### Road–Rail–Road Plan Draft v${nextRevision} Ready for Review\n\nI have organized a **one-order, three-waybill** intermodal plan for \`DEMO-001\` (64t coils, Pingdingshan → Suzhou):\n\n1. **Leg 1 · Road Pickup:** Pingdingshan Weidong Hub → Pingdingshan West Rail Terminal (\`5h · ¥2,400\`)\n2. **Leg 2 · Rail Linehaul:** Pingdingshan West → Suzhou West Rail Freight Station (\`42h · ¥9,600\`)\n3. **Leg 3 · Road Delivery:** Suzhou West Rail Station → Suzhou Industrial Park Warehouse (\`7h · ¥2,800\`)\n\n**Paused for human review:** Estimated total **¥14,800 / 54h** (saves ¥4,800 vs. direct road while meeting the 72h SLA). Review the live workspace on the right and confirm to issue leg waybills. [1] [2]`
          : `### 公铁联运方案草稿 v${nextRevision} 已就绪（待你审核）\n\n已为订单 \`DEMO-001\`（64吨冷轧卷材，平顶山 → 苏州）完成运力比选与**一单三运单**草稿编排，右侧工作区已实时生成方案页：\n\n1. **第一段 · 公路集货**：平顶山卫东集配中心 → 平顶山西铁路货场（\`5h · ¥2,400\`，豫鹰重卡短驳）\n2. **第二段 · 铁路干线**：平顶山西站 → 苏州西铁路货运站（\`42h · ¥9,600\`，国铁货运班列 K8294）\n3. **第三段 · 公路配送**：苏州西铁路货场 → 苏州工业园交付仓（\`7h · ¥2,800\`，苏吴城配重卡）\n\n**当前已停在人工审核节点**：预估总运费 **¥14,800**、总时效 **54 小时**（满足 72h 交期且较全程公路节省 ¥4,800）。请在右侧工作区审阅变更明细，确认无误后点击 **「批准方案并生成分段运单」** 继续推进。[1] [2]`);

      for (const chunk of isMotionReduced() ? [draftReply] : draftReply.match(en ? /(?:\S+\s*){1,4}/g : /[\s\S]{1,10}/gu) ?? [draftReply]) {
        await demoPause(24, signal);
        if (!isCurrent()) return;
        yield { type: "text", delta: chunk };
      }
    } finally {
      if (playback.current === controller) playback.current = null;
      if (token === generationRef.current && ownsSession()) {
        stateRef.current = { ...stateRef.current, running: false };
        if (signal.aborted && ownsSession()) setInterrupted(true);
        setRunning(false);
      }
    }
  }, [appendActivity, approvalPrompt, en, onEnsurePanelOpen, t, updateStep, followTab, owner, runtime, resetVersion]);

  const session: PlatformAgentDemoSession = useMemo(() => ({
    chatId: DEMO_CHAT_ID,
    resetVersion,
    greeting: t("点击下方示例，体验对话跑动与右侧工作区实时生成方案", "Click an example below to run the live conversation & workspace demo"),
    placeholder: phase === "awaiting_approval"
      ? t(`在审批页核对方案，或输入“批准方案 v${revision}”继续…`, `Review the draft in the panel or type 'Approve v${revision}'…`)
      : t("点击上方示例开始，或输入演示要求（本地回放，不调用真实模型）…", "Click an example above or enter a demo instruction…"),
    suggestions,
    queuedPrompt,
    onQueuedPromptUsed: () => {
      if (!ownsSession() || resetRef.current !== resetVersion || !queuedPrompt || queued.current !== queuedPrompt.id) return;
      queued.current = null; setQueuedPrompt(null);
    },
    canSend: text => current() && resetRef.current === resetVersion && !stateRef.current.running && Boolean(text.trim())
      && (!queued.current || queued.current === queuedPrompt?.id && text === queuedPrompt.text),
    onStop: () => {
      if (!ownsSession() || resetRef.current !== resetVersion) return;
      if (playback.current) setInterrupted(true);
      generationRef.current += 1; playback.current?.abort(); playback.current = null;
      queued.current = null; setQueuedPrompt(null); setRunning(false);
      stateRef.current = { ...stateRef.current, running: false };
    },
    respond,
  }), [phase, revision, queuedPrompt, resetVersion, respond, suggestions, t]);

  return {
    available,
    receiptCurrent: () => current() && resetVersion === resetRef.current && phase === "verified"
      && stateRef.current.phase === phase && stateRef.current.revision === revision && stateRef.current.scheme === scheme,
    phase,
    scheme,
    revision,
    running,
    interrupted,
    activeTab,
    setActiveTab,
    steps,
    activities,
    session,
    startExample,
    approveDraft,
    requestExpressReplan,
    resetDemo,
  };
}

export function AgentDemoConversation() {
  const { locale } = useLocale(), en = locale === "en-US";
  const controls = useAgentWorkspaceControls(), options = usePlatformApplication(), navigate = useNavigate();
  const Chat = demoChat(options);
  const demo = controls.demoController;
  if (!Chat || !demo?.available) return <main className="platform-agent-workbench">
    <Alert type="info" title={en ? "Demo unavailable. Open it separately from the assistant directory." : "演示入口不可用，请从助手目录单独打开演示。"} />
    <Button onClick={() => navigate("/agent?view=new")}>{en ? "All assistants" : "全部助手"}</Button>
    <Button onClick={() => navigate("/work")}>{en ? "Business workbench" : "业务工作台"}</Button>
  </main>;
  return <main className="platform-agent-workbench agent-demo" aria-label={en ? "Multimodal plan demo" : "多式联运方案演示"}>
    <header className="agent-demo-heading">
      <div className="agent-demo-heading-row">
        <div className="agent-demo-title-group">
          <span className="agent-demo-badge" data-tone="neutral">{en ? "Interactive Demo" : "交互演示"}</span>
        </div>
        {demo.phase !== "idle" && <Button size="small" type="text" onClick={demo.resetDemo}>
          {en ? "Replay demo" : "重新演示"}
        </Button>}
      </div>
    </header>
    <section className="agent-chat-stage agent-demo-chat" aria-label={en ? "Demo conversation" : "演示对话"}>
      <Chat home={false} draft="" onDraftChange={() => undefined} demoSession={demo.session} />
    </section>
  </main>;
}

export function AgentDemoResults({ controller }: { controller: AgentDemoController }) {
  const { locale } = useLocale(), en = locale === "en-US";
  const text = (zh: string, english: string) => en ? english : zh;
  const [feedback, setFeedback] = useState("");
  const { phase, scheme, revision, running, interrupted, activeTab, setActiveTab, steps, activities } = controller;

  const feedbackId = useRef(0);
  useLayoutEffect(() => {
    setFeedback("");
    return () => { feedbackId.current++; };
  }, [phase, scheme, revision, controller.session.resetVersion]);
  if (!controller.available) return <Alert type="info" title={text("当前未接入交互演示。", "Interactive demo unavailable.")} />;

  const express = scheme === "express";
  const totalFee = express ? "¥19,600" : "¥14,800";
  const totalDuration = express ? text("38 小时", "38 hrs") : text("54 小时", "54 hrs");
  const modeSummary = express ? text("集货短驳 + 双驾干线 + 园区精配", "Pickup + Express Trunk + Park Delivery") : text("公路集货 + 铁路班列 + 公路配送", "Road Pickup + Rail Linehaul + Road Delivery");

  const legs = express ? [
    { code: "DEMO-WB-001", mode: text("公路集货短驳", "Road pickup"), route: text("平顶山卫东集配中心 → 高速干线集结港", "Pingdingshan Hub → Trunk Port"), carrier: text("豫鹰重卡短驳车队", "Yuying Heavy Drayage"), sla: "4h", fee: "¥2,400", check: text("重箱铅封与吊装吨位核验", "Seal & tonnage check") },
    { code: "DEMO-WB-002", mode: text("双驾干线直达", "Express trunk road"), route: text("平顶山干线港 → 苏州西分拨枢纽", "Pingdingshan Port → Suzhou West Hub"), carrier: text("中州干线快运企业", "Zhongzhou Express Linehaul"), sla: "29h", fee: "¥14,600", check: text("GPS 在途温湿度与时效监控", "Live GPS & SLA tracking") },
    { code: "DEMO-WB-003", mode: text("末端园区精配", "Park delivery"), route: text("苏州西分拨枢纽 → 苏州工业园交付仓", "Suzhou West Hub → Industrial Park"), carrier: text("苏吴城配重卡车队", "Suwu Metro Fleet"), sla: "5h", fee: "¥2,600", check: text("收货人电子签收与回单上传", "e-POD signature & receipt") },
  ] : [
    { code: "DEMO-WB-001", mode: text("第一段 · 公路集货", "Leg 1 · Road pickup"), route: text("平顶山卫东集配中心 → 平顶山西铁路货场", "Pingdingshan Hub → West Rail Terminal"), carrier: text("豫鹰重卡短驳车队", "Yuying Heavy Drayage"), sla: "5h", fee: "¥2,400", check: text("箱号铅封、进站安检与装车交接单", "Container seal & rail gate-in handover") },
    { code: "DEMO-WB-002", mode: text("第二段 · 铁路干线", "Leg 2 · Rail linehaul"), route: text("平顶山西站 → 苏州西铁路货运站（班列 K8294）", "Pingdingshan West → Suzhou West Rail"), carrier: text("国铁多式联运干线承运", "National Rail Intermodal"), sla: "42h", fee: "¥9,600", check: text("班列编组舱位锁定与到站卸车回执", "Rail slot lock & arrival discharge") },
    { code: "DEMO-WB-003", mode: text("第三段 · 公路配送", "Leg 3 · Road delivery"), route: text("苏州西铁路货场 → 苏州工业园交付仓", "Suzhou West Rail → Industrial Park"), carrier: text("苏吴城配重卡车队", "Suwu Metro Fleet"), sla: "7h", fee: "¥2,800", check: text("预约月台卸货与客户签收回执", "Dock appointment & consignee POD") },
  ];

  const statusMeta: Record<DemoPhase, { tone: "neutral" | "info" | "warning" | "success"; label: string }> = {
    idle: { tone: "neutral", label: text("等待点击示例启动", "Waiting to start") },
    analyzing: { tone: "info", label: text("正在读取订单与约束…", "Reading order constraints…") },
    comparing: { tone: "info", label: text("正在检索运力与比选方案…", "Comparing route & carrier quotes…") },
    drafting: { tone: "info", label: text("正在生成分段运单草稿…", "Generating 3-leg draft…") },
    awaiting_approval: { tone: "warning", label: text(`待人工审核 · 草稿 v${revision}`, `Awaiting Review · Draft v${revision}`) },
    executing: { tone: "info", label: text("正在提交拆单并核对回执…", "Submitting waybills & verifying…") },
    verified: { tone: "success", label: text("模拟执行已核验", "Simulated Execution Verified") },
  };

  const showOrderCard = phase !== "idle";
  const showComparison = ["comparing", "drafting", "awaiting_approval", "executing", "verified"].includes(phase);
  const showLegs = ["drafting", "awaiting_approval", "executing", "verified"].includes(phase);
  const committed = phase === "verified";

  const printableSummary = [
    `${text("多式联运方案演示", "Multimodal Plan Demo")} · DEMO-001 (v${revision})`,
    `${text("方案路线", "Scheme")}: ${modeSummary} | ${text("预估总运费", "Est. Total")}: ${totalFee} | ${text("预计时效", "Est. SLA")}: ${totalDuration}`,
    ...legs.map(leg => `${committed ? leg.code : text("待签发", "Pending")} · ${leg.mode} · ${leg.route} · ${leg.carrier} · ${leg.fee} (${leg.sla})`),
    committed ? `${text("模拟回执编号", "Simulated Receipt")}: DEMO-RECEIPT-001` : text("状态：草稿待人工审核", "Status: Draft awaiting review"),
    text("说明：固定虚构演示材料，未调用真实模型或创建真实业务单据。", "Note: Fictional playback material; no real model call or business write occurred."),
  ].join("\n");

  const handleCopy = async () => {
    if (!controller.receiptCurrent()) return;
    const id = ++feedbackId.current;
    try {
      await navigator.clipboard.writeText(printableSummary);
      if (id === feedbackId.current && controller.receiptCurrent()) setFeedback(text("已复制方案摘要到剪贴板", "Copied plan summary to clipboard"));
    } catch {
      if (id === feedbackId.current && controller.receiptCurrent()) setFeedback(text("当前浏览器限制复制，请使用下载文本", "Clipboard unavailable; please use download"));
    }
  };

  const handleDownload = () => {
    if (!controller.receiptCurrent()) return;
    feedbackId.current++;
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([printableSummary], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `DEMO-001-v${revision}.txt`;
      link.click();
      setFeedback(text("已请求下载演示方案，请查看浏览器下载记录。", "Download requested. Check your browser downloads."));
    } catch {
      setFeedback(text("未能发起下载，请复制方案摘要。", "Unable to start download. Copy the summary instead."));
    } finally {
      if (url) setTimeout(URL.revokeObjectURL.bind(URL), 1000, url);
    }
  };

  return <div className="agent-demo-results">
    <div className="agent-demo-status-bar">
      <span className="agent-demo-badge" data-tone={interrupted ? "warning" : statusMeta[phase].tone} role="status">
        {interrupted ? text("演示回放已停止", "Demo playback stopped") : statusMeta[phase].label}
      </span>
      {phase === "awaiting_approval" && activeTab !== "approvals" && <Button size="small" type="text" onClick={() => setActiveTab("approvals")}>
        {text("查看待审方案", "Review draft")}
      </Button>}
      <span className="agent-demo-meta-note">{text("演示材料 · 非真实凭证", "Demo fixture · Non-binding")}</span>
    </div>
    {interrupted && <Alert type="info" title={text("已保留当前演示进度", "Current demo progress retained")}
      description={text("恢复页面或展开面板不会自动续跑。待审草稿可继续明确选择；其他未完成步骤可重新演示。",
        "Returning or opening the panel will not resume playback. Review a pending draft explicitly, or replay unfinished steps.")}
      action={<Button size="small" onClick={controller.resetDemo}>{text("重新演示", "Replay demo")}</Button>} />}

    <Tabs className="uxd-section-tabs" activeKey={activeTab} onChange={key => setActiveTab(key as DemoTabKey)} items={[
      {
        key: "results",
        label: text("成果", "Results"),
        children: <ContentTransition value={`${scheme}:${revision}`} className="agent-demo-pane">
          {!showOrderCard ? <section className="agent-demo-idle">
            <h2>{text("实时生成的方案与效果页将在此呈现", "Live generated plan & workspace view")}</h2>
            <p>{text("点击左侧对话区的示例任务后，Agent 将逐步读取订单、比选公铁运力、实时生成一单三运单方案页面，并在下发前停下等待你审核。",
              "Click an example in the chat: the Agent will inspect the order, compare carrier options, build the live 3-leg transport view here, and pause for your approval.")}</p>
            <div className="agent-demo-idle-actions">
              <Button type="primary" onClick={() => controller.startExample("rail")}>
                {text("立即运行公铁联运示例", "Run road–rail–road demo")}
              </Button>
            </div>
          </section> : <article className="agent-demo-artifact" aria-live="polite">
            <header className="agent-demo-artifact-header">
              <div>
                <h2>{express ? text("干线公路加急联运方案", "Express Road Intermodal Plan") : text("公铁公一单制联运方案", "Road–Rail–Road Intermodal Plan")}</h2>
                <p>{text(`主订单 DEMO-001 · 版本 v${revision} · ${modeSummary}`, `Order DEMO-001 · Revision v${revision} · ${modeSummary}`)}</p>
              </div>
            </header>

            {showLegs && <div className="agent-demo-metrics" role="group" aria-label={text("核心方案指标", "Key plan metrics")}>
              <div><span>{text("预估总运费", "Est. total freight")}</span><strong>{totalFee}</strong><small>{express ? text("含双驾加急保障", "Includes express team") : text("较全程公路省 ¥4,800", "Saves ¥4,800 vs road")}</small></div>
              <div><span>{text("预计总时效", "Est. transit time")}</span><strong>{totalDuration}</strong><small>{text("货主交期上限 72 小时", "Customer SLA ≤ 72 hrs")}</small></div>
              <div><span>{text("一单拆分子运单", "Split leg waybills")}</span><strong>{text("3 段", "3 legs")}</strong><small>{committed ? text("模拟单号已签发", "Simulated IDs issued") : text("批准后由 Core 签发", "Issued via Core on approval")}</small></div>
            </div>}

            <section className="agent-demo-card">
              <h3>{text("订单与货物基础约束", "Order & cargo constraints")}</h3>
              <dl className="agent-demo-kv">
                <div><dt>{text("委托货主", "Shipper")}</dt><dd>{text("中原新材平顶山生产基地（示例）", "Zhongyuan Materials Pingdingshan")}</dd></div>
                <div><dt>{text("起讫路线", "Origin → Dest")}</dt><dd>{text("平顶山卫东集配中心 → 苏州工业园交付仓", "Pingdingshan Weidong → Suzhou Industrial Park")}</dd></div>
                <div><dt>{text("货物规格", "Cargo")}</dt><dd>{text("冷轧工业卷材 · 64 吨（2 × 20ft 加重箱）", "Cold-rolled coils · 64t (2 × 20ft heavy)")}</dd></div>
                <div><dt>{text("结算与治理规则", "Governance")}</dt><dd>{text("一单制主单统一结算，分段承运资质与运价由 Core 校验", "Single-order billing; carrier rules enforced by Core")}</dd></div>
              </dl>
            </section>

            {!showComparison && running && <div className="agent-demo-skeleton-row" role="status">
              <span>{text("正在检索铁路班列时刻与两端公路短驳报价…", "Querying rail schedule and road drayage tariffs…")}</span>
            </div>}

            {showComparison && <section className="agent-demo-card">
              <h3>{text("候选联运路径比选", "Candidate route comparison")}</h3>
              <div className="agent-demo-table-wrap">
                <table className="agent-demo-table">
                  <thead>
                    <tr>
                      <th scope="col">{text("候选方案", "Option")}</th>
                      <th scope="col">{text("预计时效", "Transit")}</th>
                      <th scope="col">{text("预估总价", "Est. Cost")}</th>
                      <th scope="col">{text("当前采用", "Selection")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr data-selected={!express || undefined}>
                      <td>{text("方案 A · 公铁公标准联运", "Option A · Road–Rail–Road")}</td>
                      <td>54h</td>
                      <td className="is-num">¥14,800</td>
                      <td>{!express ? <span className="agent-demo-badge" data-tone="info">{text("当前方案", "Selected")}</span>
                        : phase === "awaiting_approval" ? <Button size="small" disabled={running} onClick={controller.requestExpressReplan}>{text("改用此方案", "Switch")}</Button>
                        : text("备选", "Alternative")}</td>
                    </tr>
                    <tr data-selected={express || undefined}>
                      <td>{text("方案 B · 干线公路加急联运", "Option B · Express Road")}</td>
                      <td>38h</td>
                      <td className="is-num">¥19,600</td>
                      <td>{express ? <span className="agent-demo-badge" data-tone="info">{text("当前方案", "Selected")}</span>
                        : phase === "awaiting_approval" ? <Button size="small" disabled={running} onClick={controller.requestExpressReplan}>{text("改用此方案", "Switch")}</Button>
                        : text("备选", "Alternative")}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>}

            {showComparison && !showLegs && running && <div className="agent-demo-skeleton-row" role="status">
              <span>{text("正在编排一单三段运单草稿与交接检查点…", "Composing 3-leg split-waybill draft and checkpoints…")}</span>
            </div>}

            {showLegs && <section className="agent-demo-card">
              <h3>{text("一单三段运单编排明细", "Three-leg waybill schedule")}</h3>
              <ol className="agent-demo-timeline">
                {legs.map((leg, index) => <li key={leg.code}>
                  <span className="agent-demo-step-index">{index + 1}</span>
                  <div className="agent-demo-leg-body">
                    <div className="agent-demo-leg-head">
                      <strong>{leg.mode}</strong>
                      <span className="agent-demo-leg-fee">{leg.fee} · {leg.sla}</span>
                    </div>
                    <p className="agent-demo-leg-route">{leg.route}</p>
                    <div className="agent-demo-leg-meta">
                      <span>{leg.carrier}</span>
                      <span>{committed ? `${leg.code} · ${text("已生成模拟运单", "Simulated waybill issued")}` : text("待审核确认后签发", "Pending approval")}</span>
                    </div>
                    <small>{text("交接核验：", "Handover check: ")}{leg.check}</small>
                  </div>
                </li>)}
              </ol>
            </section>}

            {phase === "awaiting_approval" && <section className="agent-demo-decision-card" role="region" aria-label={text("人工审核确认", "Human review decision")}>
              <div className="agent-demo-decision-head">
                <strong>{text(`需要你审核确认 · 草稿版本 v${revision}`, `Action Required · Approve Draft v${revision}`)}</strong>
                <span className="agent-demo-badge" data-tone="warning">{text("等待确认", "Pending")}</span>
              </div>
              <p>{text(`将按当前方案（预估 ${totalFee}，预计 ${totalDuration}）为订单 DEMO-001 生成 3 张分段运单草稿关联。未经你的批准，Agent 不会锁定承运舱位或执行写入。`,
                `Approving will generate 3 linked leg waybills for DEMO-001 (${totalFee}, ${totalDuration}). Nothing is committed without your confirmation.`)}</p>
              <div className="agent-demo-decision-actions">
                <Button type="primary" disabled={running} onClick={controller.approveDraft}>
                  {text("批准方案并生成分段运单", "Approve & generate leg waybills")}
                </Button>
                <Button disabled={running} onClick={controller.requestExpressReplan}>
                  {express ? text("改回公铁联运标准方案", "Switch to standard rail plan") : text("改用公路加急方案（重规划）", "Re-plan with express road")}
                </Button>
              </div>
            </section>}

            {phase === "executing" && !interrupted && <div className="agent-demo-skeleton-row" role="status">
              <span>{text("已收到批准，正在调用模拟 Core 生成分段运单并核对原收据…", "Approved; generating simulated leg waybills and reconciling receipt…")}</span>
            </div>}

            {committed && <section className="agent-demo-receipt-card" aria-label={text("模拟执行回执与核验", "Simulated execution receipt")}>
              <div className="agent-demo-decision-head">
                <strong>{text("模拟业务回执与三轴核验结论", "Simulated Receipt & Verification")}</strong>
                <span className="agent-demo-badge" data-tone="success">DEMO-RECEIPT-001</span>
              </div>
              <ul className="agent-demo-check-list">
                <li>{text("方案产出：草稿 v", "Plan artifact: Draft v")}{revision}{text(" 与三段交接参数已归档", " archived with handover specs")}</li>
                <li>{text("模拟业务回执：主单 DEMO-001 已关联 DEMO-WB-001 / 002 / 003", "Simulated receipt: DEMO-001 linked to DEMO-WB-001 / 002 / 003")}</li>
                <li>{text("账务与安全边界：演示零模型计费、零真实承运派单与资金划扣", "Safety boundary: Zero model billing, zero live dispatch or payment")}</li>
              </ul>
              <div className="agent-demo-toolbar">
                <Button size="small" onClick={() => void handleCopy()}>{text("复制方案摘要", "Copy summary")}</Button>
                <Button size="small" onClick={handleDownload}>{text("下载文本", "Download .txt")}</Button>
                <Button size="small" type="text" onClick={controller.resetDemo}>{text("重新演示", "Replay demo")}</Button>
              </div>
              {feedback && <p className="agent-demo-feedback" role="status">{feedback}</p>}
            </section>}
          </article>}
        </ContentTransition>,
      },
      {
        key: "plan",
        label: text("计划", "Plan"),
        children: <section className="agent-demo-document">
          <h2>{text(`两级任务计划 · 版本 v${revision}`, `Two-tier task plan · v${revision}`)}</h2>
          <p>{text("Core 刚性检查点确保“运力核验”与“人工审核”不可跳过；局部重规划保留已核实订单事实。",
            "Core checkpoints enforce capacity verification and human approval before any split-waybill commit.")}</p>
          <ol className="agent-demo-step-list">
            {steps.map((step, idx) => <li key={step.id} data-status={step.status}>
              <span className="agent-demo-step-index">{idx + 1}</span>
              <div>
                <div className="agent-demo-leg-head">
                  <strong>{step.title}</strong>
                  <span className="agent-demo-step-tag" data-status={step.status}>
                    {step.status === "done" ? (step.durationText ?? text("已完成", "Done"))
                      : step.status === "running" ? interrupted ? text("回放已停止", "Playback stopped") : text("执行中…", "Running…")
                      : step.status === "waiting" ? text("等待你确认", "Awaiting you")
                      : text("待执行", "Pending")}
                  </span>
                </div>
                <p>{step.detail}</p>
              </div>
            </li>)}
          </ol>
        </section>,
      },
      {
        key: "approvals",
        label: text("审批", "Review"),
        children: <section className="agent-demo-document">
          <h2>{text(`方案审批门禁 · 版本 v${revision}`, `Proposal Approval Gate · v${revision}`)}</h2>
          {phase === "idle" || phase === "analyzing" || phase === "comparing" || phase === "drafting" ? (
            <Alert type="info" title={text("尚未到达审批检查点", "Not yet at approval checkpoint")}
              description={text("待 Agent 完成订单读取、运力比选与三段运单草稿准备后，将在此生成绑定具体版本的待批准提案。",
                "Once order facts, route comparison, and the 3-leg draft are prepared, the version-bound proposal will appear here.")} />
          ) : phase === "awaiting_approval" ? (
            <div className="agent-demo-decision-card">
              <p><strong>{text("审批对象：", "Target: ")}</strong>{text(`多式联运订单 DEMO-001（草稿 v${revision} · ${modeSummary}）`, `Order DEMO-001 (Draft v${revision} · ${modeSummary})`)}</p>
              <p><strong>{text("拟执行动作：", "Proposed commit: ")}</strong>{text(`按预估总运费 ${totalFee}（预计 ${totalDuration}）创建 3 张关联分段运单草稿，不包含直接资金划扣或开票。`,
                `Create 3 linked leg waybills (${totalFee}, ${totalDuration}); excludes payment or invoicing.`)}</p>
              <div className="agent-demo-decision-actions">
                <Button type="primary" disabled={running} onClick={controller.approveDraft}>
                  {text("批准方案并生成分段运单", "Approve & generate leg waybills")}
                </Button>
                <Button disabled={running} onClick={controller.requestExpressReplan}>
                  {express ? text("改回公铁联运标准方案", "Switch to standard rail plan") : text("改用公路加急方案（重规划）", "Re-plan with express road")}
                </Button>
              </div>
            </div>
          ) : (
            <Alert type={committed ? "success" : "info"} title={text(`已演示批准草稿版本 v${revision}`, `Approved draft v${revision} (simulated)`)}
              description={committed ? text("已核对模拟回执。可在成果区查看本次演示结果。", "Simulated receipt verified. See Results.")
                : interrupted ? text("回放已停止，尚未核验模拟回执。", "Playback stopped before receipt verification.")
                : text("正在核验模拟回执。", "Checking the simulated receipt.")} />
          )}
        </section>,
      },
      {
        key: "activity",
        label: text("记录", "Activity"),
        children: <section className="agent-demo-document">
          <h2>{text("双通道联动执行记录", "Dual-channel activity log")}</h2>
          {activities.length === 0 ? <p>{text("尚未开始运行。点击左侧对话示例即可观察完整轨迹。", "No activity yet. Click an example in the chat to start.")}</p> : (
            <ul className="agent-demo-activity-list">
              {activities.map(item => <li key={item.id}>
                <span className="agent-demo-activity-time">{item.time}</span>
                <div><strong>{item.label}</strong><p>{item.detail}</p></div>
              </li>)}
            </ul>
          )}
          {phase !== "idle" && <div className="agent-demo-toolbar">
            <Button size="small" onClick={controller.resetDemo}>{text("复位演示状态", "Reset demo")}</Button>
          </div>}
        </section>,
      },
    ]} />
  </div>;
}
