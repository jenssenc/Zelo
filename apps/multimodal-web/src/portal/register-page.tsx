/** 仅保存原提交定位。核准、账号开通与档案绑定分别展示，不把材料名称当作已上传凭证。 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Building2, CheckCircle2, Package, UserPlus } from "lucide-react";
import { PortalEnterIcon } from "./animated-icons";
import { Alert } from "@/registry/components/alert/alert";
import { Button } from "@/registry/components/button/button";
import { CopyButton } from "@/registry/components/copy-button/copy-button";
import { Input } from "@/registry/components/input/input";
import { RadioCards, type RadioCardOption } from "@/registry/components/radio-cards/radio-cards";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";
import { Stepper, type StepperStep } from "@/registry/components/stepper/stepper";
import { Textarea } from "@/registry/components/textarea/textarea";
import { PortalBreadcrumb as Breadcrumb } from "./breadcrumb";
import {
  ApplicantAccessFailure, ShipperAccountApplicationSchema, myApplications,readApplicationAccess,readApplicationVersion,type ApplicationVersion,
  submitShipperAccountApplication, readShipperAccountApplication, type ApplicationProgress,
  type ShipperAccountApplicationInput, type ShipperApplicationResult,
} from "./reserved-api";
import { ChannelContact } from "./channel";
import {lostApplicant,type ApplicantSession} from "./applicant-session";

export interface PortalRegisterPageProps {
  applicant?:ApplicantSession;
  onBackHome?: () => void;
  onEnterLogin: () => void;
}

type ApplicantType = ApplicationProgress["applicantType"];
const labels = { enterprise: "企业货主", individual: "个人货主", carrier: "物流企业" };
const roles: RadioCardOption[] = [
  { value: "shipper", label: "货主", description: "发货、查运、对账与开票", icon: <Package size={20} /> },
  { value: "carrier", label: "物流企业", description: "报价、承运、仓储与结算", icon: <Building2 size={20} /> },
];
const shipperOptions = [{ value: "enterprise", label: labels.enterprise }, { value: "individual", label: labels.individual }];
function ApplicantChoice({ value, change }: { value: ApplicantType; change(next: ApplicantType): void }) {
  const shipper = useRef<"enterprise" | "individual">("enterprise");
  if (value !== "carrier") shipper.current = value;
  return <div className="mm-apply-choice">
    <RadioCards layout="grid" minColumnWidth={210} aria-label="开户身份" options={roles}
      value={value === "carrier" ? "carrier" : "shipper"}
      onValueChange={next => change(next === "carrier" ? "carrier" : shipper.current)} />
    {value !== "carrier" && <div className="mm-apply-subtype">
      <span>货主类型</span>
      <SegmentedControl label="货主类型" options={shipperOptions} value={value}
        onValueChange={next => change(next === "individual" ? "individual" : "enterprise")} />
    </div>}
  </div>;
}

const ONBOARDING_STEPS: StepperStep[] = [
  { id: "submit", label: "提交主体资料", description: "填写主体信息、联系人及业务说明" },
  { id: "review", label: "审核主体资料", description: "核实身份、经营资料及联系人，退回时可补充" },
  { id: "ready", label: "开通账号并绑定主体", description: "货主登录货主中心，物流企业人员登录管理后台" },
];

const progressLabel = { submitted:"申请已提交，等待审核", returned:"请补充申请资料", rejected:"本次申请已驳回", approved:"资料已核准，账号与绑定待核实", bound:"已核实原开通记录" };
const customerRoles={administrator:"客户管理员",business:"业务经办",finance:"财务",viewer:"查看人员"};
const rejectionReason = {identity:"主体信息未通过核验",contact:"无法核实联系人身份",business:"申请业务不符合入驻条件"};
function ApplicationDetails({ fields }: { fields: ShipperAccountApplicationInput }) {
  return <div style={{ overflowWrap:"anywhere", whiteSpace:"pre-wrap" }}>
    <p>{labels[fields.applicantType]}　{fields.entityName} {fields.registrationCode}</p>
    <p>联系人　{fields.contactName} · {fields.phone} {fields.email}</p>
    <p>{fields.applicantType === "carrier" ? "经营范围与服务能力" : "主要运输需求"}　{fields.businessSummary}</p>
    {fields.authorizationBasis && <p>经办人授权　{fields.authorizationBasis}</p>}
    {fields.qualificationBasis && <p>经营资质　{fields.qualificationBasis}</p>}
    {fields.serviceCode && <p>指定建档企业信用代码　{fields.serviceCode}</p>}
  </div>;
}

const reasonLabel = {identity:"主体信息",contact:"联系方式",business:"业务说明"};
const qualifications={valid_record:"有有效资质记录，具体业务另核许可范围",pending:"待核验",no_valid_record:"暂无有效资质记录",unavailable:"当前不可查"};
const publication={visible:"当前可见",not_visible:"当前未展示",unavailable:"当前不可查"};

function ApplicationHeader({ onBackHome }: Pick<PortalRegisterPageProps, "onBackHome">) {
  return (
    <section className="mm-page-banner" data-section="register">
      <div className="mm-container">
        {onBackHome && <div className="mm-breadcrumb-row"><Breadcrumb ariaLabel="当前位置"
          items={[{label:"首页",onClick:onBackHome},{label:"申请开户"}]}/></div>}
        <h1>申请开户</h1>
        <p>货主与物流企业分别审核。请按开户身份填写资料。</p>
      </div>
    </section>
  );
}

export function PortalRegisterPage({ onBackHome, onEnterLogin,applicant }: PortalRegisterPageProps) {
  const [progressMode, setProgressMode]=useState(false);
  const [type, setType]=useState<ApplicantType>("enterprise");
  const [attempt,retry]=useState(0);
  const [access,setAccess]=useState<"checking"|"unavailable"|"not_installed"|"identity"|Awaited<ReturnType<typeof readApplicationAccess>>>("checking");
  useEffect(()=>{
    const controller=new AbortController();
    setAccess("checking");
    void readApplicationAccess(controller.signal,applicant).then(v=>{
      if(!controller.signal.aborted)setAccess(v);
    }).catch(error=>{if(!controller.signal.aborted)setAccess(error instanceof ApplicantAccessFailure ? error.reason : "unavailable");});
    return ()=>controller.abort();
  },[attempt,applicant]);
  if(typeof access==="object")return <ApplicationForm key={access.partition} applicant={applicant}
    savedKey={"multimodal:portal:account-application:"+access.partition} onBackHome={onBackHome}
    onEnterLogin={onEnterLogin} initialType={type} canSubmit={access.submit} stop={()=>setAccess("identity")}/>;
  return <>
    <ApplicationHeader onBackHome={onBackHome} />
    <section className="mm-section"><div className="mm-container mm-apply-entry">
    <div className="mm-apply-options">
      <Button type="button" variant={progressMode?"ghost":"primary"} onClick={()=>setProgressMode(false)}>新申请</Button>
      <Button type="button" variant={progressMode?"primary":"ghost"} onClick={()=>setProgressMode(true)}>查询开户进度</Button>
    </div>
    <div className="mm-surface-card mm-form-stack">
      {progressMode ? <>
        <h2>查询本人申请</h2>
        <p>请用提交时的身份查询。找不到提交编号时，可从「我的申请」查看。需要补件时请打开原申请，无需重新开户。</p>
      </> : <>
        <h2>选择开户类型</h2>
        <ApplicantChoice value={type} change={setType} />
        <p>{type==="individual"?"请准备姓名、联系电话和运输需求。":type==="carrier"?
          "请准备统一社会信用代码、经办人授权、经营范围和资质依据。开通后由企业管理员登录管理后台。":
          "请准备统一社会信用代码、经办人授权、联系人和运输需求。开通后从货主中心登录。"}</p>
      </>}
      {access==="checking" ? <p role="status">正在检查开户服务…</p> :
        <Alert tone="info" title={access==="not_installed"?"本站暂未开放在线开户和进度查询":access==="identity"?"请使用原申请身份验证":"暂时无法连接开户服务"}>
          {access==="identity"?"已有货主账号可登录后办理。新用户请联系平台核验身份。":"已提交的申请请保留原提交编号，暂勿重复提交。"}
        </Alert>}
      {access !== "checking" && <ChannelContact />}
      <div className="mm-apply-options">
        {access!=="checking" && <Button type="button" variant="secondary" onClick={()=>retry(n=>n+1)}>重新连接</Button>}
        <Button type="button" variant="ghost" onClick={onEnterLogin}>{applicant?"返回货主中心":"已有货主账号，登录办理"}</Button>
        {onBackHome && <Button type="button" variant="ghost" onClick={onBackHome}>返回首页</Button>}
      </div>
    </div>
  </div></section></>;
}

function ApplicationForm({ onBackHome, onEnterLogin,canSubmit,stop,applicant,savedKey,initialType }: PortalRegisterPageProps & {
  initialType:ApplicantType;canSubmit:boolean;stop:()=>void;savedKey:string;
}) {
  const active=useRef(true);
  const life=useRef(new AbortController());
  useEffect(()=>{
    active.current=true;
    if(life.current.signal.aborted)life.current=new AbortController();
    return ()=>{active.current=false;life.current.abort();};
  },[]);
  const [list,setList]=useState<Awaited<ReturnType<typeof myApplications>>>();
  const [cursor,setCursor]=useState<string>();
  async function history(after?:string) {
    if(pending.current || previous || editing || operationId)return;
    pending.current=true;setSubmitting(true);setError(undefined);
    try {
      const page=await myApplications(applicant,life.current.signal,after);
      if(!active.current)return;
      setList(page);setCursor(after);
    } catch(e) {
      if(!active.current)return;
      if(lostApplicant(e) || e instanceof ApplicantAccessFailure){stop();return;}
      setError("暂时无法读取本人申请，请稍后重新查询。");
    } finally {pending.current=false;if(active.current)setSubmitting(false);}
  }
  const [applicantType, setApplicantType] = useState<ApplicantType>(initialType);
  const [entityName, setEntityName] = useState("");
  const [registrationCode, setRegistrationCode] = useState("");
  const [serviceCode, setServiceCode] = useState("");
  const [authorizationBasis,setAuthorizationBasis]=useState("");
  const [qualificationBasis,setQualificationBasis]=useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [businessSummary, setBusinessSummary] = useState("");
  const [operationId,setOperationId] = useState(() => {
    try { return sessionStorage.getItem(savedKey) ?? ""; } catch { return ""; }
  });
  const [previous, setPrevious] = useState<Pick<ApplicationProgress,"applicationNo"|"revision">>();
  const [lookup, setLookup] = useState("");
  const pending = useRef(false);
  const [error, setError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ShipperApplicationResult | null>(null);
  const [version,showVersion]=useState<ApplicationVersion>();
  const [review, setReview] = useState<ShipperAccountApplicationInput>();
  const [fieldError, setFieldError] = useState<{ name:string; message:string }>();
  const invalid = (name:string) => fieldError?.name === name ? fieldError.message : undefined;
  const editing = !operationId && [entityName,applicantType==="individual"?"":registrationCode,serviceCode,authorizationBasis,qualificationBasis,contactName,phone,email,businessSummary].some(Boolean);
  const clearFields = () => {
    setReview(undefined); setFieldError(undefined);
    setAuthorizationBasis(""); setQualificationBasis("");
    setEntityName(""); setRegistrationCode(""); setServiceCode(""); setContactName(""); setPhone(""); setEmail(""); setBusinessSummary("");
  };

  const clearFeedback = () => {
    if (error) setError(undefined);
    if (fieldError) setFieldError(undefined);
    if (result?.status === "rejected") setResult(null);
  };

  const refresh = async (key: string, selected?: NonNullable<typeof list>["rows"][number]) => {
    if (!key || pending.current || previous || editing || (operationId && key !== operationId)) return;
    showVersion(undefined);
    pending.current = true;
    setError(undefined);
    setSubmitting(true);
    try {
      const res = await readShipperAccountApplication(key,life.current.signal,applicant);
      if(!active.current)return;
      if(res.status==="unverified"){stop();return;}
      if (res.status !== "recorded" && key !== operationId) {
        setError("未核实该提交。请使用原申请的访问身份，并核对原提交编号。");
        return;
      }
      if (res.status === "recorded") {
        if (selected && (selected.operationId !== key || selected.applicationNo !== res.value.applicationNo
          || selected.applicantType !== res.value.applicantType || selected.revision > res.value.revision)) {
          setError("清单与申请进度不一致，请刷新我的申请后再查看。");
          return;
        }
        if (key === operationId && result?.status === "recorded" &&
          (result.value.applicationNo !== res.value.applicationNo || result.value.applicantType !== res.value.applicantType
            || res.value.revision < result.value.revision)) throw new Error("申请进度不一致");
        if(key!==operationId) {
          sessionStorage.setItem(savedKey,key);
          setOperationId(key);setLookup("");setList(undefined);setCursor(undefined);
          clearFields();
        }
        setApplicantType(res.value.applicantType);
      }
      if (res.status === "recorded" || result?.status !== "recorded") setResult(res);
      else setError("未取得最新进度，页面保留上次核实的结果。请稍后再查。");
    } catch { if (active.current) setError("请核对原提交编号和申请身份，暂勿重复提交。"); }
    finally { pending.current = false; if (active.current) setSubmitting(false); }
  };
  const recorded = result?.status === "recorded" ? result.value : undefined;
  const readVersion=async(revision:number,amend=false)=>{
    if(!recorded || pending.current || !operationId || previous)return;
    pending.current=true;setSubmitting(true);setError(undefined);showVersion(undefined);
    try {
      const v=await readApplicationVersion(operationId,recorded,revision,life.current.signal,applicant);
      if(!active.current)return;
      if(!v){stop();return;}
      if(!amend){showVersion(v);return;}
      if(!canSubmit || v.state!=="returned" || v.revision!==v.currentRevision)throw new Error("请核对最新退补版本");
      const fields=v.submitted;
      setApplicantType(fields.applicantType);setEntityName(fields.entityName);setRegistrationCode(fields.registrationCode??"");
      setContactName(fields.contactName);setPhone(fields.phone);setEmail(fields.email??"");setBusinessSummary(fields.businessSummary);
      setServiceCode(fields.serviceCode??"");setAuthorizationBasis(fields.authorizationBasis??"");setQualificationBasis(fields.qualificationBasis??"");
      setPrevious({applicationNo:v.applicationNo,revision:v.revision});setResult(null);
    } catch { if(active.current)setError("原件未核实或版本已变化，请重新查询最新进度。"); }
    finally {pending.current=false;if(active.current)setSubmitting(false);}
  };
  const previewApplication = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit || review || pending.current || operationId && !previous) return;
    const parsed = ShipperAccountApplicationSchema.safeParse({
      applicantType,
      entityName,
      registrationCode: applicantType !== "individual" && registrationCode.trim() ? registrationCode.trim().toUpperCase() : undefined,
      serviceCode: applicantType !== "carrier" && serviceCode.trim() ? serviceCode.trim().toUpperCase() : undefined,
      authorizationBasis:applicantType==="individual"?undefined:authorizationBasis,
      qualificationBasis:applicantType==="carrier"?qualificationBasis:undefined,
      contactName,
      phone,
      email: email.trim() || undefined,
      businessSummary,
    });
    clearFeedback();
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const name = String(issue?.path[0] ?? "");
      const field = event.currentTarget.elements.namedItem(name);
      if (field instanceof HTMLElement) {
        setFieldError({name, message: issue.message});
        field.focus();
      } else setError(issue?.message ?? "请完整填写开户申请信息");
      return;
    }
    setReview(parsed.data);
  };
  const submitReviewed = async () => {
    if (!canSubmit || !review || pending.current || operationId && !previous) return;
    pending.current = true;
    setError(undefined);
    setSubmitting(true);
    let submitted: string | undefined;
    try {
      // 先持久化提交定位。补件一经发出即离开可写表单，只有明确拒绝才可改回原申请继续填写。
      const op = crypto.randomUUID();
      sessionStorage.setItem(savedKey,op);
      submitted = op;
      setReview(undefined);
      setOperationId(op);
      setPrevious(undefined);
      setResult(null);
      const res = await submitShipperAccountApplication(review,op,previous,life.current.signal,applicant);
      if(!active.current)return;
      if(res.status==="unverified"){stop();return;}
      if (res.status==="recorded" && res.existingOperation) {
        sessionStorage.setItem(savedKey,res.existingOperation);
        setOperationId(res.existingOperation);
        setList(undefined);
      }
      if (res.status === "rejected") {
        if (previous) sessionStorage.setItem(savedKey,operationId);
        else sessionStorage.removeItem(savedKey);
        setOperationId(operationId);
        setPrevious(previous);
      } else clearFields();
      setResult(res);
    } catch {
      if (!active.current) return;
      if (submitted) {
        clearFields();
        setResult({ status: "unknown", message: "未核实提交结果，请保留本次提交编号并查询进度，暂勿重复提交。" });
      }
      else setError("无法保存本次提交编号，未发出申请。请检查会话存储后重试。");
    } finally { pending.current = false; if (active.current) setSubmitting(false); }
  };

  return (
    <div>
      <ApplicationHeader onBackHome={onBackHome && (() => {
        if (!pending.current && (!(editing || previous) || window.confirm("离开后本次填写的资料不会保存，是否返回首页？"))) onBackHome();
      })} />
      <section className="mm-section">
        <div className="mm-container">
          <div className="mm-split-main-aside">
            <div className="mm-surface-card">
              {!operationId && !previous && !editing && <section className="mm-form-stack">
                <h2>我的申请</h2>
                <Button type="button" variant="ghost" disabled={submitting} onClick={()=>history()}>
                  {list?"刷新本人申请":"查看已提交的申请"}
                </Button>
                {list && !list.rows.length && <p>当前账号还没有提交过申请。</p>}
                {list?.rows.map(row=><Button key={row.applicationNo} type="button" variant="ghost" disabled={submitting}
                  onClick={()=>refresh(row.operationId,row)}>
                  {labels[row.applicantType]} · {progressLabel[row.state]} ·
                  {new Date(row.updatedAt).toLocaleDateString("zh-CN")} · 尾号 {row.applicationNo.slice(-6)}
                </Button>)}
                {list?.next && <Button type="button" disabled={submitting} onClick={()=>history(list.next??undefined)}>下一页</Button>}
                {cursor && <Button type="button" variant="ghost" disabled={submitting} onClick={()=>history()}>回到第一页</Button>}
              </section>}
              {operationId && !previous ? (
                <div className="mm-form-stack">
                  {result?.status==="recorded" && result.existingOperation && <Alert tone="info" title="已找到同一主体的申请">已打开原申请，本次没有重复提交。</Alert>}
                  {recorded?.state === "bound" && <CheckCircle2 size={32} />}
                  <h2>{recorded ? progressLabel[recorded.state] : "核对原申请进度"}</h2>
                  {recorded && <p>{labels[recorded.applicantType]} · 申请编号：{recorded.applicationNo} · 第 {recorded.revision} 版</p>}
                  <p style={{overflowWrap:"anywhere"}}>原提交编号：{operationId}</p>
                  <CopyButton value={operationId} label="复制提交编号" />
                  {result?.status === "unknown" && <Alert tone="info" title="申请回执待核实">{result.message}</Alert>}
                  {error && <Alert tone="danger" title="查询未完成">{error}</Alert>}
                  <Button type="button" loading={submitting} onClick={()=>refresh(operationId)}>查询最新进度</Button>
                  {recorded && !version && <Button type="button" variant="ghost" disabled={submitting}
                    onClick={()=>readVersion(recorded.revision)}>回看本人申请资料</Button>}
                  {version && <section className="mm-form-stack">
                    <h3>第 {version.revision} 版 · {progressLabel[version.state]}</h3>
                    <p>提交于 {new Date(version.submittedAt).toLocaleString("zh-CN")} · 更新于 {new Date(version.updatedAt).toLocaleString("zh-CN")}</p>
                    {version.reason && <p>{version.state==="rejected"?rejectionReason[version.reason]:"需补充"+reasonLabel[version.reason]}</p>}
                    <ApplicationDetails fields={version.submitted} />
                    {version.revision>1 && <Button type="button" variant="ghost" onClick={()=>readVersion(version.revision-1)}>上一版</Button>}
                    {version.revision<version.currentRevision && <Button type="button" variant="ghost" onClick={()=>readVersion(version.revision+1)}>下一版</Button>}
                    <Button type="button" variant="ghost" onClick={()=>showVersion(undefined)}>收起资料</Button>
                  </section>}
                  {recorded && <Button type="button" variant="ghost" disabled={submitting} onClick={()=>{
                    if (pending.current) return;
                    try { sessionStorage.removeItem(savedKey); }
                    catch { setError("无法清除当前查询记录，请检查会话存储。"); return; }
                    showVersion(undefined);setOperationId(""); setLookup(""); setResult(null); setError(undefined); clearFields(); setApplicantType("enterprise");
                  }}>已保留提交编号，返回申请首页</Button>}
                  {recorded?.applicantType==="carrier" && recorded.state==="approved" &&
                    <Alert tone="info" title="等待核实开通结果">企业登记、首位管理员及任职仍需分别核实。资料核准不等于已具备经营资格或已公开展示。</Alert>}
                  {recorded?.state === "bound" && recorded.applicantType === "carrier" && <>
                    <Alert tone="info" title="已确认首次管理员开通">员工通过企业管理员申请开户，实际登录与办理权限以当前岗位为准。</Alert>
                    {recorded.opening?<section className="mm-form-stack">
                      <p>管理员岗位　{recorded.opening.role==="original"?"原任职有效":"原任职已变化"}</p>
                      <p>经营资质　{qualifications[recorded.opening.qualification]}</p>
                      <p>企业公开展示　{publication[recorded.opening.publication]}</p>
                    </section>:<p>当前岗位、经营资质及展示进度未提供。</p>}
                  </>}
                  {recorded?.state === "rejected" && recorded.reason &&
                    <Alert tone="danger" title={rejectionReason[recorded.reason]}>本次申请已结束，不能继续补件。重新申请前请先核对驳回原因。</Alert>}
                  {recorded?.state === "returned" && !error && recorded.reason && <>
                    <p>需补充{reasonLabel[recorded.reason]}。请按原主体类型重新核对资料。</p>
                    <Button type="button" disabled={!canSubmit || submitting}
                      onClick={()=>readVersion(recorded.revision,true)}>读取原件并补充申请</Button>
                  </>}
                  {recorded?.state === "bound" && recorded.applicantType !== "carrier" && <>
                    {recorded.customerOpening?.state==="current"
                      ? <p>本人原绑定岗位仍有效 · {customerRoles[recorded.customerOpening.role]}</p>
                      : <Alert tone="info" title={recorded.customerOpening?"原客户关系或单位状态已变化":"当前客户关系尚未核实"}>
                          此处保留申请当时的开通结果。请在货主中心核对当前可用的客户关系。
                        </Alert>}
                    <Button type="button" onClick={onEnterLogin}>
                      {applicant?"进入货主中心":"前往货主中心登录"} <PortalEnterIcon size={15}/>
                    </Button>
                  </>}
                </div>
              ) : !canSubmit ? (
                <><Alert tone="info" title="目前只可查询原申请">可用原提交编号查询进度。当前不能提交新申请或补件。</Alert>
                  {error && <Alert tone="danger" title="查询未完成">{error}</Alert>}</>
              ) : review ? (
                <section className="mm-form-stack" aria-label="申请资料预览">
                  <h2 tabIndex={-1} ref={heading => { heading?.focus(); }}>核对{previous ? "补件资料" : "开户申请"}</h2>
                  {previous && <p>申请编号　{previous.applicationNo} · 按第 {previous.revision} 版补充</p>}
                  <ApplicationDetails fields={review} />
                  {review.serviceCode && <Alert tone="info" title="核对指定建档企业">
                    确认后，平台将在核准时向上述企业提供货主名称、单位代码、联系人和电话用于建档。
                  </Alert>}
                  <p>请核对资料和申请身份。提交后须经审核，账号开通和实际业务权限另行核实。</p>
                  {error && <Alert tone="danger" title="提交未发出">{error}</Alert>}
                  <div className="mm-apply-options">
                    <Button type="button" disabled={submitting} variant="secondary" onClick={() => {
                      if (!pending.current) { clearFeedback(); setReview(undefined); }
                    }}>返回修改</Button>
                    <Button type="button" loading={submitting} onClick={submitReviewed}>
                      <UserPlus size={15} />{previous ? "确认提交补件" : "确认提交开户申请"}
                    </Button>
                  </div>
                </section>
              ) : (
                <form className="mm-form-stack" onSubmit={previewApplication} inert={submitting}>
                  {previous ? <><p>正在补充原申请，请按原{labels[applicantType]}资料填写。</p>
                    <Button type="button" variant="ghost" disabled={submitting} onClick={()=>{
                      if(pending.current || !window.confirm("确定放弃本次修改并返回原申请吗？"))return;
                      clearFields();setPrevious(undefined);setError(undefined);setResult(null);
                    }}>放弃本次编辑，回到原申请</Button>
                  </> : <ApplicantChoice value={applicantType} change={next => {
                    if (next === applicantType || pending.current) return;
                    if (editing && !window.confirm("切换申请类型将清空主体资料与业务说明，保留联系人信息。是否继续？")) return;
                    setApplicantType(next);
                    setEntityName(""); setRegistrationCode(""); setServiceCode("");
                    setAuthorizationBasis(""); setQualificationBasis(""); setBusinessSummary("");
                    clearFeedback();
                  }} />}

                  <Input
                    label={applicantType !== "individual" ? "企业法定名称" : "个人姓名"}
                    placeholder={applicantType !== "individual" ? "请输入营业执照上的企业全称" : "请输入真实姓名"}
                    name="entityName" error={invalid("entityName")} value={entityName}
                    onChange={event => {
                      setEntityName(event.target.value);
                      clearFeedback();
                    }}
                  />

                  {applicantType !== "individual" && (
                    <Input
                      label="本单位统一社会信用代码"
                      placeholder="18 位统一社会信用代码"
                      name="registrationCode" error={invalid("registrationCode")} value={registrationCode}
                      onChange={event => {
                        setRegistrationCode(event.target.value);
                        clearFeedback();
                      }}
                    />
                  )}

                  {applicantType !== "carrier" && <>
                    <Input label="指定建档的物流企业信用代码（选填）" placeholder="请使用对方提供的 18 位统一社会信用代码"
                      name="serviceCode" error={invalid("serviceCode")} value={serviceCode} onChange={event=>{setServiceCode(event.target.value);clearFeedback();}}/>
                    <p>填写即同意在核准后将本次货主名称、单位代码、联系人及电话提供给该企业建档。留空不向企业分享这些资料。建档后仍需另行核实账号与岗位。</p>
                  </>}
                  <div className="mm-grid-2">
                    <Input
                      label="业务联系人"
                      placeholder="联系人姓名"
                      name="contactName" error={invalid("contactName")} value={contactName}
                      onChange={event => {
                        setContactName(event.target.value);
                        clearFeedback();
                      }}
                    />
                    <Input
                      label="联系电话"
                      type="tel"
                      inputMode="tel"
                      placeholder="用于接收审核通知"
                      name="phone" error={invalid("phone")} value={phone}
                      onChange={event => {
                        setPhone(event.target.value);
                        clearFeedback();
                      }}
                    />
                  </div>

                  <Input
                    label="业务联系邮箱（选填）"
                    type="email"
                    placeholder="name@company.com"
                    name="email" error={invalid("email")} value={email}
                    onChange={event => {
                      setEmail(event.target.value);
                      clearFeedback();
                    }}
                  />

                  <Textarea
                    label={applicantType==="carrier"?"经营范围与服务能力":"主要运输需求说明"}
                    placeholder={applicantType==="carrier"?"请简述运输方式、服务范围及可提供的物流服务":"请简述主要起讫地、常见货类及预计发运频次"}
                    rows={3}
                    name="businessSummary" error={invalid("businessSummary")} value={businessSummary}
                    onChange={event => {
                      setBusinessSummary(event.target.value);
                      clearFeedback();
                    }}
                  />

                  {applicantType!=="individual" && <Textarea label="经办人授权依据" rows={2} name="authorizationBasis" error={invalid("authorizationBasis")} value={authorizationBasis}
                    placeholder="请填写授权单位、经办人职责及可核实的授权文件编号"
                    onChange={event=>{setAuthorizationBasis(event.target.value);clearFeedback();}}/>}
                  {applicantType==="carrier" && <Textarea label="经营资质依据" rows={2} name="qualificationBasis" error={invalid("qualificationBasis")} value={qualificationBasis}
                    placeholder="请填写与申报范围对应的资质名称、签发单位及核验依据"
                    onChange={event=>{setQualificationBasis(event.target.value);clearFeedback();}}/>}
                  <p>请勿填写个人证件号码、银行账号或密码。本页仅登记核验依据，不上传证照，也不授予经营资格。</p>
                  <p>提交前可预览并返回修改。当前未接入草稿保存，离开本页后未提交的资料不会保留。</p>

                  {error && (
                    <Alert tone="danger" title="请完善申请信息">
                      {error}
                    </Alert>
                  )}

                  {result?.status === "rejected" && (
                    <Alert tone="danger" title="提交未能完成">
                      {result.message}
                    </Alert>
                  )}

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", paddingTop: 6 }}>
                    <Button type="submit" variant="primary" size="md" loading={submitting}>
                      {previous ? "预览补件资料" : "预览申请资料"}
                    </Button>
                    {applicantType !== "carrier" && <Button type="button" variant="ghost" size="sm" onClick={() => {
                      if (!pending.current && (!(editing || previous) || window.confirm("离开后本次填写的资料不会保存，是否继续？"))) onEnterLogin();
                    }}>
                      已有货主账号？直接登录 <PortalEnterIcon size={14} />
                    </Button>}
                  </div>
                </form>
              )}
            </div>

            <aside className="mm-surface-card" style={{ display: "grid", gap: 20 }}>
              {!previous && !operationId && <div className="mm-form-stack">
                <Input label="查询已提交申请" placeholder="粘贴原提交编号" value={lookup} disabled={submitting}
                  onChange={event=>{setLookup(event.target.value.trim());clearFeedback();}}/>
                <Button type="button" disabled={!lookup || submitting || editing} onClick={()=>refresh(lookup)}>查询原申请</Button>
                <p>{editing?"当前有未提交的资料，请完成填写或清空后再查询。":"请使用提交申请时的访问身份。查询只读取进度，不会重新提交。"}</p>
              </div>}
              <div>
                <h2 style={{ margin: "0 0 6px", fontSize: 18, fontWeight: 600 }}>开户流程</h2>
                <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.6 }}>
                  {applicantType === "carrier" ? "物流企业审核通过并开通后，从管理后台登录。" : "货主审核通过并开通后，从官网货主中心登录。"}
                </p>
              </div>
              <Stepper
                orientation="vertical"
                steps={ONBOARDING_STEPS}
                current={recorded?.state === "bound" ? 2 : recorded ? 1 : 0}
                label="主体开户审核流程"
              />
            </aside>
          </div>
        </div>
      </section>
    </div>
  );
}
