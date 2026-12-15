/** 工作中心的界面生命周期和原操作引用。只保留定位，不缓存正文/凭据，不自动续跑或重发写入。 */
import { AI_CONVERSATION_DRAFT_VERSION as version } from "@rental-os/platform-contracts/ai-original-result";
import { AI_PUBLIC_TEXT_SCENE, AI_PUBLIC_WORK_CENTER_OPERATIONS, type AiPublicWorkCenterOperation as Operation } from "@rental-os/platform-contracts/ai-work-center";
import { clearSettingsReference, readSettingsReference, retainSettingsReference, type SettingsReferenceStorage } from "@rental-os/platform-admin/forms";
import type { AiAdminHost } from "../host";
import { createAiModelSettingsApi } from "../tenant-model-settings/aiModelSettings";
import { settingsSummary } from "../tenant-model-settings/model-settings-session";
import type { AiTenantModelSettingsSummaryDraft } from "@rental-os/platform-contracts/ai-usage";
import { createPublicWorkCenterClient, record, records, text, workCenterValue, type WorkCenterRecord as Row } from "./client";

type Write = "create" | "archive" | "release" | "admit" | "createTask" | "start" | "savePolicy" | "allowText";
type Pending = { write: Write; read: Operation | "configurationOperation"; input: Row };
export type WorkCenterFeedback = "idle" | "unknown" | "unavailable" | "denied" | "conflict" | "invalid" | "reference_unavailable";
export type WorkCenterState = Readonly<{ busy: boolean; pending: Pending | null; feedback: WorkCenterFeedback;
  conversations: Row[]; next: string | null; conversation: Row | null; turns: Row[]; task: Row | null; result: Row | null; diagnostics: Row | null;
  policy: Row | null; policyRead: boolean; model: AiTenantModelSettingsSummaryDraft | null; modelRead: boolean }>;
const readers: Record<Write, Pending["read"]> = { create: "operation", archive: "operation", release: "operation", admit: "admission",
  createTask: "taskCreation", start: "snapshot", savePolicy: "policyOperation", allowText: "configurationOperation" };
const isWrite = (value: unknown): value is Write => typeof value === "string" && Object.hasOwn(readers, value);
const inputForRead = (write: Write, command: Row): Row => write === "create" || write === "archive" || write === "release"
  ? { draftVersion: version, operationKey: command.operationKey }
  : write === "admit" || write === "createTask"
    ? { draftVersion: version, conversationId: command.conversationId, admissionKey: command.admissionKey }
    : write === "start" ? { taskId: command.taskId, runId: command.runId } : write === "allowText" ? { ...command } : { operationKey: command.operationKey };
function parsePending(value: unknown): Pending | null {
  const row = record(value);
  if (!row || Object.keys(row).length !== 3 || !isWrite(row.write) || row.read !== readers[row.write]) return null;
  const read = readers[row.write];
  try { return { write: row.write, read, input: workCenterValue(read === "configurationOperation" ? "allowText" : read, "input", row.input) }; } catch { return null; }
}
function feedback(error: unknown, write = false): WorkCenterFeedback {
  const response = record(record(error)?.response), code = record(response?.data)?.code;
  if (response?.status === 401 || response?.status === 403) return "denied";
  if (code === "AI_REVISION_CONFLICT") return "conflict";
  if (response?.status === 400 && code === "AI_INVALID_INPUT") return "invalid";
  return write ? "unknown" : "unavailable";
}

export class PublicWorkCenterSession {
  private state: WorkCenterState;
  private listeners = new Set<() => void>();
  private active = true;
  private controller = new AbortController();
  private blocked: boolean;
  private generation = 0;
  private readonly client;
  constructor(private readonly host: AiAdminHost, private readonly current: () => boolean,
    private readonly storage: SettingsReferenceStorage | undefined, private readonly storageKey: string) {
    this.client = createPublicWorkCenterClient(host);
    const saved = readSettingsReference(storage, storageKey, parsePending);
    this.blocked = saved.blocked;
    this.state = { busy: false, pending: saved.pending, feedback: saved.blocked ? "reference_unavailable" : saved.pending ? "unknown" : "idle",
      conversations: [], next: null, conversation: null, turns: [], task: null, result: null, diagnostics: null,
      policy: null, policyRead: false, model: null, modelRead: false };
  }
  snapshot = () => this.state;
  isCurrent = () => this.valid();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  activate() { this.active = true; if (this.controller.signal.aborted) this.controller = new AbortController(); this.update({ busy: false }); }
  dispose() { this.active = false; this.generation++; this.controller.abort(); }
  private valid(generation = this.generation) { return this.active && this.current() && generation === this.generation; }
  private update(value: Partial<WorkCenterState>) {
    if (!this.valid()) return;
    this.state = Object.freeze({ ...this.state, ...value, ...(this.blocked ? { feedback: "reference_unavailable" as const } : {}) });
    for (const listener of this.listeners) listener();
  }
  private read = (action: Operation, input: Row) => this.client.consume(action, input, this.controller.signal);
  private async exclusive<T>(work: (generation: number) => Promise<T>) {
    if (!this.valid() || this.state.busy) throw Error("AI_WORK_CENTER_BUSY");
    const generation = this.generation; this.update({ busy: true });
    try { return await work(generation); }
    finally { if (this.valid(generation)) this.update({ busy: false }); }
  }
  async load(conversationId?: string, beforeId?: string) {
    return this.exclusive(async generation => {
      this.update({ feedback: this.state.pending ? "unknown" : "idle", conversation: null, turns: [], task: null, result: null, diagnostics: null });
      let historyError: unknown;
      try {
        const page = await this.read("list", { draftVersion: version, status: "active", limit: 20,
          capabilityCode: AI_PUBLIC_TEXT_SCENE, ...(beforeId ? { beforeId } : {}) });
        if (!this.valid(generation)) return;
        this.update({ conversations: records(page.items), next: typeof page.nextBeforeId === "string" ? page.nextBeforeId : null });
        if (conversationId) await this.selected(conversationId, generation);
      } catch (error) {
        historyError = error;
        if (this.valid(generation)) this.update({ feedback: feedback(error), conversations: [], next: null });
      }
      if (!this.valid(generation)) return;
      // Configuration reads are independent of conversation history. Missing configuration must not fabricate an empty history.
      try {
        const policy = await this.read("policy", {});
        if (this.valid(generation)) this.update({ policy: record(policy.policy), policyRead: true });
      } catch { if (this.valid(generation)) this.update({ policy: null, policyRead: false }); }
      if (!this.valid(generation)) return;
      try {
        const model = settingsSummary(await createAiModelSettingsApi(this.host, "tenant").read(), this.host.getSession().tenant!.tenantId);
        if (this.valid(generation)) this.update({ model, modelRead: true });
      } catch { if (this.valid(generation)) this.update({ model: null, modelRead: false }); }
      if (historyError && this.valid(generation)) throw Error("AI_WORK_CENTER_READ_UNAVAILABLE");
    });
  }
  private async selected(conversationId: string, generation: number) {
    const ref = { draftVersion: version, conversationId };
    const conversation = await this.read("read", ref);
    if (!this.valid(generation)) return;
    const turns = await this.read("turns", { ...ref, limit: 20 });
    if (conversation.conversationId !== conversationId || turns.conversationId !== conversationId) throw Error("AI_INVALID_RESPONSE");
    if (!this.valid(generation)) return;
    this.update({ conversation, turns: records(turns.items), task: null, result: null, diagnostics: null });
    const current = record(conversation.currentTurn), task = record(current?.task);
    if (task) await this.task(task, generation);
  }
  private async task(locator: Row, generation: number) {
    const task = await this.read("snapshot", { taskId: locator.taskId, runId: locator.runId });
    if (task.taskId !== locator.taskId || task.runId !== locator.runId) throw Error("AI_INVALID_RESPONSE");
    if (!this.valid(generation)) return;
    this.update({ task, result: null, diagnostics: null });
    if (task.resultId) {
      const result = await this.read("result", { taskId: task.taskId, resultId: task.resultId });
      if (result.taskId !== task.taskId || result.runId !== task.runId || result.resultId !== task.resultId) throw Error("AI_INVALID_RESPONSE");
      if (this.valid(generation)) this.update({ result });
    }
  }
  async observeTask(locator: Row) {
    return this.exclusive(async generation => {
      this.update({ task: null, result: null, diagnostics: null });
      try { await this.task(locator, generation); }
      catch (error) { if (this.valid(generation)) this.update({ feedback: feedback(error) }); throw Error("AI_ORIGINAL_RESULT_UNAVAILABLE"); }
    });
  }
  async observeDiagnostics(locator: Row) {
    return this.exclusive(async generation => {
      this.update({ diagnostics: null });
      try {
        const ref = { taskId: locator.taskId, runId: locator.runId }, before = await this.read("snapshot", ref);
        if (before.taskId !== ref.taskId || before.runId !== ref.runId || JSON.stringify(before) !== JSON.stringify(this.state.task))
          throw Error("AI_ORIGINAL_TASK_CHANGED");
        const diagnostics = await this.read("diagnostics", ref), after = await this.read("snapshot", ref);
        if (JSON.stringify(before) !== JSON.stringify(after)) throw Error("AI_ORIGINAL_TASK_CHANGED");
        if (this.valid(generation)) this.update({ diagnostics });
      } catch (error) {
        if (this.valid(generation)) this.update({ feedback: feedback(error), task: null, result: null, diagnostics: null });
        throw Error("AI_DIAGNOSTICS_UNAVAILABLE");
      }
    });
  }
  private observed(pending: Pending, value: Row) {
    if (pending.read === "configurationOperation") return value.tenantId === this.host.getSession().tenant?.tenantId
      && value.configRevision === Number(pending.input.expectedRevision) + 1;
    if (pending.read === "operation" || pending.read === "policyOperation")
      return value.operationKey === pending.input.operationKey && value.status === "observed";
    if (pending.read === "admission") return value.conversationId === pending.input.conversationId
      && value.admissionKey === pending.input.admissionKey && record(value.result) !== null;
    if (pending.read === "taskCreation") return value.state === "observed" && record(value.task) !== null;
    // queued does not prove a timed-out start never reached the server. Keep the reference and prohibit a second start.
    return value.taskId === pending.input.taskId && value.runId === pending.input.runId && value.status !== "queued";
  }
  private clear(pending: Pending) {
    clearSettingsReference(this.storage, this.storageKey, pending);
    this.update({ pending: null, feedback: "idle" });
  }
  async write(action: Write, command: Row): Promise<string | undefined> {
    if (this.blocked || this.state.pending) throw Error("AI_ORIGINAL_RESULT_PENDING");
    workCenterValue(action, "input", command);
    const conversation = this.state.conversation;
    if (action === "admit" && (!conversation || conversation.conversationId !== command.conversationId
      || conversation.newTurnAvailability !== "current_version" || !text(conversation.capabilityVersion)
      || conversation.revision !== command.expectedRevision)) {
      this.update({ feedback: "conflict" });
      throw Error("AI_CONVERSATION_VERSION_UNAVAILABLE");
    }
    const pending: Pending = { write: action, read: readers[action], input: inputForRead(action, command) };
    return this.exclusive(async generation => {
      try { retainSettingsReference(this.storage, this.storageKey, pending); }
      catch { this.blocked = true; this.update({ feedback: "reference_unavailable" }); throw Error("AI_REFERENCE_UNAVAILABLE"); }
      this.update({ pending, feedback: "idle" });
      try {
        const result = await this.read(action, command);
        if (!this.valid(generation)) return;
        if (!this.observed(pending, result)) throw Error("AI_RESULT_UNKNOWN");
        this.clear(pending);
        return text(result.conversationId) || text(pending.input.conversationId) || undefined;
      } catch (error) {
        if (this.valid(generation)) {
          const reason = feedback(error, true);
          // A final access refusal can follow a committed write. Retain its
          // locator until the same owner's original receipt is readable again.
          if (reason === "invalid" || reason === "conflict") { try { this.clear(pending); } catch { this.blocked = true; } }
          this.update({ feedback: reason });
        }
        throw Error("AI_OPERATION_NOT_CONFIRMED");
      }
    });
  }
  async recover(): Promise<string | undefined> {
    const pending = this.state.pending;
    if (!pending) throw Error("AI_ORIGINAL_REFERENCE_MISSING");
    return this.exclusive(async generation => {
      try {
        // All recovery operations are declared read-only by the original public contract.
        let value: Row;
        if (pending.read === "configurationOperation") {
          const receipt = record(await createAiModelSettingsApi(this.host, "tenant").operation(text(pending.input.operationKey)));
          if (!receipt || receipt.operationKey !== pending.input.operationKey || receipt.state !== "recorded"
            || receipt.automaticRetry !== false || receipt.execution !== "not_granted" || receipt.observation !== "original_configuration_save"
            || receipt.expectedRevision !== pending.input.expectedRevision || receipt.resultRevision !== Number(pending.input.expectedRevision) + 1)
            throw Error("AI_RESULT_UNKNOWN");
          value = { ...settingsSummary(receipt.result, this.host.getSession().tenant!.tenantId) };
        } else {
          if (AI_PUBLIC_WORK_CENTER_OPERATIONS[pending.read][4]) throw Error("AI_INVALID_RECOVERY");
          value = await this.read(pending.read, pending.input);
        }
        if (!this.valid(generation)) return;
        if (!this.observed(pending, value)) { this.update({ feedback: "unknown" }); throw Error("AI_RESULT_UNKNOWN"); }
        this.clear(pending);
        return text(value.conversationId) || text(pending.input.conversationId) || undefined;
      } catch (error) {
        if (this.valid(generation)) this.update({ feedback: feedback(error, true) });
        throw Error("AI_ORIGINAL_RESULT_NOT_CONFIRMED");
      }
    });
  }
}
