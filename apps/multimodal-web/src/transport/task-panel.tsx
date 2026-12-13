/** The signed customer order page owns the task entry and cancels stale replies. */
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientItem, type ClientView, type ClientPageData } from "@rental-os/platform-client-contracts";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { CustomerTransportTrackingFocus } from "@rental-os/multimodal-core/client-transport-task";
import { TRANSPORT_CLIENT_ROUTES } from "./index";
import { ProjectTaskResult } from "./project-task-result";
import type { CustomerTransportTaskFlow, CustomerTransportTaskState } from "./task-flow";

const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
const basis = z.object({ id: z.string().uuid(), revision: z.number().int().positive() });
const projectBasis = basis.extend({ kind: z.literal("customer_project_tracking"), offset: z.number().int().min(0).max(1000).multipleOf(5) }).strict();
const waybillStates = { planned: ["已安排", "Planned"], loaded: ["已装载", "Loaded"], departed: ["已发运", "Departed"],
  arrived: ["已到达", "Arrived"], handover: ["交接中", "In handover"], completed: ["运单已结束", "Waybill closed"],
  cancelled: ["运单已取消", "Waybill cancelled"] } as const;
const trackingKinds = { position: ["定位记录", "Position record"], station_event: ["站点事件", "Station event"],
  manual: ["人工记录", "Manual record"] } as const;
const trackingQuality = { reported: ["来源报告", "Source reported"], verified: ["已核实", "Verified"],
  suspect: ["待核", "Unconfirmed"], invalid: ["原数据无效", "Invalid record"] } as const;
type PanelStatus = CustomerTransportTaskState | { kind: "loading" | "running" | "unavailable" };
type Interaction = "read" | "advance" | "repeat";

type ExplanationSection = "summary" | "cargo" | "prices" | "plans";
export const CustomerTaskContext = createContext<CustomerTransportTaskFlow | undefined>(undefined);

function orderBasis(page:ClientPageData, id:string) {
  if (!page.items.some(item=>item.destination && local(item.destination.routeId)==="transport-exceptions"
    && item.destination.params?.id===id)) return;
  try {
    const value=basis.parse(JSON.parse(page.actionBasis ?? "null"));
    if(value.id===id) return value;
  } catch { return; }
}

/** 工作台选择只定位合同。重新读取原详情并取得修订，再使用详情的任务、结果和原号。 */
export function WorkspaceTracking({view,item}:{view:ClientView;item:ClientItem}) {
  const flow=useContext(CustomerTaskContext);
  const {generation,session}=view.getSnapshot();
  const id=item.destination?.params?.id, routeId=item.destination?.routeId;
  const [detail,setDetail]=useState<ClientPageData|null>();
  const owner=session.status==="authenticated" ? clientScopeKey(session.scope) : "";
  useEffect(()=>{
    if(!flow || !id || !routeId || !owner || local(routeId)!==TRANSPORT_CLIENT_ROUTES.order) return;
    const source=view.runtime.routes.find(r=>r.id===routeId);
    if(!source) return;
    const slot="workspace-contract:"+generation;
    const request={params:{id},search:""};
    let active=true;
    const current=()=>{
      const now=view.getSnapshot();
      return active && now.generation===generation && !now.sessionBusy && now.session.status==="authenticated"
        && now.session.scope.principal.audience==="client" && clientScopeKey(now.session.scope)===owner;
    };
    const stop=view.subscribe(()=>{if(!current()){active=false;view.runtime.cancel(slot);setDetail(null);}});
    void view.runtime.withAccess(routeId,"page",slot,(scope,life)=>source.load(request,scope,life),undefined,{request})
      .then(page=>{if(current())setDetail(page);},()=>{if(current())setDetail(null);});
    return ()=>{active=false;stop();view.runtime.cancel(slot);};
  },[flow,view,generation,owner,routeId,id]);
  if(!flow || !id || !routeId || !owner) return null;
  if(detail===undefined)return <p role="status">正在核对合同…</p>;
  const order=detail && orderBasis(detail,id);
  if(!detail || !order)return <p role="status">该合同暂时无法查询运踪，请核对合同详情。</p>;
  return <TransportTaskPanel workspace order={order} flow={flow}
    context={{view,routeId,generation,disabled:false,page:detail,locale:"zh-CN"}}/>;
}

function TransportTaskPanel({ context, flow, order, project = false, explanation = false, onPage, workspace=false }: {
  workspace?:boolean; context: Pick<ClientPageSupplementContext,"view"|"page"|"routeId"|"generation"|"disabled"|"locale">; flow: CustomerTransportTaskFlow; order: z.infer<typeof basis> & { offset?: number; section?: ExplanationSection }; project?: boolean; explanation?: boolean; onPage?(offset: number): void;
}) {
  const { view, page, routeId, generation, disabled, locale } = context, { session } = view.getSnapshot();
  const owner = session.status === "authenticated" && session.scope.principal.audience === "client" ? clientScopeKey(session.scope) : undefined;
  const title = useId(), slot = `${workspace?"workspace":"detail"}-transport-task:${generation}`, { id, revision, offset, section } = order;
  const attempt = useRef<symbol | undefined>(undefined);
  const [latest, setLatest] = useState<{ owner: string; page: typeof page; status: PanelStatus }>();
  const state: PanelStatus = latest && latest.owner === owner && latest.page === page ? latest.status : { kind: "loading" };
  const isCurrent = useCallback(() => {
    const now = view.getSnapshot();
    return Boolean(owner && !disabled && now.generation === generation && !now.sessionBusy && !now.busy
      && (workspace || (now.destination?.routeId === routeId && now.destination.params?.id === id
        && now.page.status === "ready" && now.page.data === page))
      && now.session.status === "authenticated" && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner);
  }, [view, page, routeId, generation, disabled, owner, id, workspace]);
  const interact = useCallback((intent: Interaction, tracking?: CustomerTransportTrackingFocus) => {
    if (!owner || attempt.current || !isCurrent()) return;
    const ownAttempt = Symbol(); attempt.current = ownAttempt;
    const setState = (status: PanelStatus) => setLatest({ owner, page, status });
    setState({ kind: intent === "read" ? "loading" : "running" });
    const current = () => attempt.current === ownAttempt && isCurrent();
    void view.runtime.withAccess<CustomerTransportTaskState>(routeId, "page", slot, (scope, life) => {
      if (!current()) throw new ClientError("stale");
      const order = { id, revision, offset, section };
      return intent === "read" ? flow.read(order, scope, life) : flow.advance(order, intent === "repeat", scope, life, tracking);
    }, undefined, { request: { params: { id }, search: "" } }).then(value => {
      if (current()) setState(value);
    }, () => { if (current()) setState({ kind: "unavailable" }); })
      .finally(() => { if (attempt.current === ownAttempt) attempt.current = undefined; });
  }, [view, routeId, slot, id, revision, offset, section, isCurrent, flow, owner, page]);
  useEffect(() => {
    if (!isCurrent()) return;
    // Stop the original HTTP lifetime on navigation or identity change. Saved locators remain available for recovery.
    const stop = view.subscribe(() => { if (!isCurrent()) { attempt.current = undefined; view.runtime.cancel(slot); } });
    interact("read");
    return () => { stop(); attempt.current = undefined; view.runtime.cancel(slot); };
  }, [interact, isCurrent, view, slot]);

  if (!owner || disabled || !isCurrent()) return null;
  const en = locale === "en-US", lang = en ? 1 : 0;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const time = (value: string) => <time dateTime={value}>{date.format(new Date(value))}</time>;
  const observation = state.kind === "finished" ? state.observation.result : null;
  const result = observation?.progress;
  const progress = result?.kind === "customer_order" ? result : undefined;
  const projectProgress = result?.kind === "customer_project_tracking" ? result : undefined;
  const tracking = progress?.tracking, focus = tracking?.focus;
  const startable = state.kind === "empty" || state.kind === "prepared" || state.kind === "queued";
  const busy = state.kind === "loading" || state.kind === "running";
  return <section aria-labelledby={title} aria-busy={busy}>
    <h2 id={title}>{explanation ? en ? "Project assistant" : "项目说明助手" : en ? "Transport assistant" : "查运助手"}</h2>
    {busy && <p role="status">{state.kind === "loading"
      ? en ? "Checking the original query…" : "正在核对原查询…"
      : explanation ? en ? "Reading this project…" : "正在读取本人项目…"
        : project ? en ? "Checking this project’s transport progress…" : "正在查询本项目运输进度…"
        : en ? "Checking this contract’s transport progress…" : "正在查询本合同运输进度…"}</p>}
    {state.kind === "empty" && <p>{explanation ? en ? "Read the selected part of your project." : "查看本人项目当前所选部分的原资料。" : project ? en ? "Check the contracts on this project page." : "查询本项目当前页各合同的运输进度和近期运踪。"
      : en ? "Ask where the shipments for this contract are." : "查询本合同的运输段和运单进度。"}</p>}
    {(state.kind === "prepared" || state.kind === "queued") && <p role="status">{en ? "Continue the original query." : "可以继续办理原查询。"}</p>}
    {state.kind === "checking" && <p role="status">{en ? "The original result is not confirmed yet. Check it again later." : "原结果尚未确认，可稍后再核对。"}</p>}
    {state.kind === "changed" && <p role="status">{en ? "The original query’s basis has changed. See the transport progress for this contract." : "原查询依据已变化，可查看下方当前运输进度。"}</p>}
    {state.kind === "unavailable" && <p role="status">{en ? "The assistant is unavailable. You can still view this contract’s transport progress." : "助手查询暂不可用，仍可查看下方当前运输进度。"}</p>}
    {observation && <>
      <p role="status">{en ? "Result recorded at " : "查询结果时间："}{time(observation.observedAt)}</p>
      {!result ? <p>{en ? "The original query ended without transport details." : "原查询已结束，未取得运输明细。"}</p> : progress ? <>
        {progress.orderRevision !== revision && <p>{en ? "This is the original query result. The contract has since changed." : "这是原查询的结果，合同此后已有更新。"}</p>}
        {progress.currentPlan && <>
          <h3>{en ? "Confirmed transport segments" : "已确认运输段"}</h3>
          <ul className="zc-items">{progress.currentPlan.segments.rows.map(row => <li key={row.id}><div>
            <strong>{row.title}</strong>
            <p>{en ? "Planned arrival by " : "计划到达不晚于："}{time(row.arrivalUntil)}</p>
          </div></li>)}</ul>
          {progress.currentPlan.segments.hasMore && <p>{en ? "See the contract for more segments." : "更多运输段请查看本合同进度。"}</p>}
        </>}
        <h3>{en ? "Waybills" : "运单进度"}</h3>
        {progress.page.rows.length ? <ul className="zc-items">{progress.page.rows.map(row => <li key={row.id}><div>
          <strong>{row.number} · {row.segmentTitle}</strong>
          {row.loadedAt && <p>{en ? "Loaded: " : "实际装载："}{time(row.loadedAt)}</p>}
          {row.departedAt && <p>{en ? "Departed: " : "实际发运："}{time(row.departedAt)}</p>}
          {row.arrivedAt && <p>{en ? "Arrived: " : "实际到达："}{time(row.arrivedAt)}</p>}
          {(focus?.kind !== "waybill" || focus.id !== row.id) && <button type="button" onClick={() => interact("repeat", { kind: "waybill", id: row.id })}>
            {en ? "Track this waybill" : "查本运单轨迹"}</button>}
        </div><span className="zc-item-status">{waybillStates[row.state][lang]}</span></li>)}</ul>
          : <p>{en ? "No visible waybills were recorded at the time of the query." : "查询时本合同暂未登记可见运单。"}</p>}
        {progress.page.hasMore && <p>{en ? "See the contract for all waybills." : "其余运单请查看本合同进度。"}</p>}
        {tracking && <>
          <h3>{focus?.kind === "waybill" ? en ? "Selected waybill tracking" : "所选运单的原轨迹"
            : focus?.kind === "container" ? en ? "Selected container tracking" : "所选集装箱的原轨迹"
            : en ? "Cargo tracking records" : "本合同的原轨迹"}</h3>
          {tracking.points.length ? <ul className="zc-items">{tracking.points.map(point => <li key={point.id}><div>
            <strong>{trackingKinds[point.kind][lang]} · {time(point.occurredAt)}</strong>
            <p>{en ? "Source: " : "来源："}{point.provider}</p>
            {point.displayCoordinates && point.quality !== "invalid" ? <p>{point.displayCoordinates.latitude}, {point.displayCoordinates.longitude} ({point.displayCoordinates.system})</p>
              : <p>{en ? "No usable coordinates" : "无可用坐标"}</p>}
            {point.target.kind === "container" && (focus?.kind !== "container" || focus.id !== point.target.id)
              && <button type="button" onClick={() => interact("repeat", { kind: "container", id: point.target.id })}>
                {en ? "Track this container" : "查本集装箱轨迹"}</button>}
          </div><span className="zc-item-status">{trackingQuality[point.quality][lang]}</span></li>)}</ul>
            : <p>{en ? "No original tracking records are available for this selection." : "所选范围暂未登记可见的定位或站点记录。"}</p>}
          {tracking.hasMore && <p>{en ? "See the contract’s cargo tracking page for more records." : "其余记录请查看本合同货物轨迹。"}</p>}
          <p>{en ? "External tracking is not connected. These records do not establish an ETA or prove delivery." : "外部定位未接入；这些记录不代表预计到达或签收。"}</p>
        </>}
      </> : projectProgress ? <>
        {projectProgress.projectRevision !== revision && <p>{en ? "The project has changed since this original query." : "这是原查询的结果，项目此后已有更新。"}</p>}
        <h3>{en ? "Contracts on this project page" : "本页项目合同"}</h3>
        {projectProgress.rows.length ? <ul className="zc-items">{projectProgress.rows.map(row => <li key={row.progress.orderId}><div>
          <strong>{row.number}</strong>
          <p>{en ? "Waybills: " : "本合同运单："}{row.progress.totalWaybills}{en ? "; original tracking records: " : "；原运踪记录："}{row.tracking.total}</p>
          {row.progress.waybills.map(bill => <p key={bill.id}>{bill.number} · {bill.segmentTitle} · {waybillStates[bill.state][lang]}
            {bill.arrivedAt ? <> · {en ? "Arrived: " : "实际到达："}{time(bill.arrivedAt)}</>
              : bill.departedAt ? <> · {en ? "Departed: " : "实际发运："}{time(bill.departedAt)}</> : null}</p>)}
          {row.tracking.points.map(point => <p key={point.id}>{trackingKinds[point.kind][lang]} · {time(point.occurredAt)} · {point.provider} · {trackingQuality[point.quality][lang]}</p>)}
        </div></li>)}</ul> : <p>{en ? "No contracts were visible on this page at query time." : "查询时本页没有可查看的合同。"}</p>}
        <p>{en ? "This result covers the current page. Use the original contract and paging links below for more. Planned times are not ETA, and tracking does not prove delivery."
          : "结果仅包含查询时本页的受权合同，更多详情沿下方合同及翻页入口查看。计划时间不是ETA，运踪不证明签收。"}</p>
      </> : result.kind === "customer_project" ? <ProjectTaskResult result={result} revision={revision} en={en} page={onPage ?? (() => {})} /> : null}
    </>}
    <div className="zc-controls">
      {startable && <button type="button" onClick={() => interact("advance")}>{state.kind === "empty"
        ? explanation ? en ? "Read project" : "读取项目说明" : en ? "Ask for progress" : "查询运输进度" : en ? "Continue original query" : "继续原查询"}</button>}
      {state.kind === "finished" && <button type="button" onClick={() => interact("repeat")}>{explanation ? en ? "Read current project" : "重新读取当前项目" : en ? "Ask for current progress" : "再查一次当前进度"}</button>}
      {!busy && state.kind !== "empty" && <button type="button" onClick={() => interact("read")}>{en ? "Check original result" : "核对原结果"}</button>}
    </div>
  </section>;
}

function ProjectExplanationPanel({ context, flow, order }: {
  context: ClientPageSupplementContext; flow: CustomerTransportTaskFlow; order: z.infer<typeof basis>;
}) {
  const [section, setSection] = useState<ExplanationSection>("summary"), [offset, setOffset] = useState(0);
  const label = useId(), en = context.locale === "en-US";
  return <>
    <label htmlFor={label}>{en ? "Project information" : "项目说明内容"}</label>
    <select id={label} disabled={context.disabled} value={section} onChange={event => {
      const value = z.enum(["summary", "cargo", "prices", "plans"]).parse(event.currentTarget.value);
      setSection(value); setOffset(0);
    }}>
      <option value="summary">{en ? "Overview" : "项目概况"}</option>
      <option value="cargo">{en ? "Cargo balances" : "原货物余额"}</option>
      <option value="prices">{en ? "Contract amounts" : "各合同金额"}</option>
      <option value="plans">{en ? "Contract plans" : "各合同计划"}</option>
    </select>
    <TransportTaskPanel key={section + ":" + offset} context={context} flow={flow}
      order={{ ...order, section, offset }} explanation onPage={setOffset} />
  </>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerTransportTaskPanel(flow: CustomerTransportTaskFlow, previous: Supplement, projectFlow?: CustomerTransportTaskFlow, explanationFlow?: CustomerTransportTaskFlow): Supplement {
  return context => {
    const child = previous(context), id = context.request.params.id;
    if (explanationFlow && local(context.routeId) === "transport-project") {
      let value: unknown;
      try { value = JSON.parse(context.page.actionBasis ?? "null"); } catch { return child; }
      const project = basis.extend({ kind: z.literal("customer_project"), projectId: z.string().uuid() }).strict().safeParse(value);
      if (!project.success || project.data.id !== id) return child;
      return <><ProjectExplanationPanel key={context.generation + ":" + id + ":" + project.data.revision} context={context}
        flow={explanationFlow} order={project.data} />{child}</>;
    }
    if (projectFlow && local(context.routeId) === "transport-project-tracking") {
      let value: unknown;
      try { value = JSON.parse(context.page.actionBasis ?? "null"); } catch { return child; }
      const project = projectBasis.safeParse(value);
      if (!project.success || project.data.id !== id || project.data.offset !== Number(context.request.params.offset ?? 0)) return child;
      return <><TransportTaskPanel key={`${context.generation}:${id}:${project.data.revision}:${project.data.offset}`} context={context}
        flow={projectFlow} order={project.data} project />{child}</>;
    }
    if (!id || local(context.routeId) !== TRANSPORT_CLIENT_ROUTES.order) return child;
    const order = orderBasis(context.page,id);
    if (!order) return child;
    return <><TransportTaskPanel key={`${context.generation}:${id}:${order.revision}`} context={context} flow={flow} order={order} />{child}</>;
  };
}
