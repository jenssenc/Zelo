/** §6.4 响应式移动 H5 快捷交接与回单签收页：免安装 App，通过交接短码 + 收货手机号 OTP 核验后录入实收、上传纸质回单并电子签名。 */
import { useState, type FormEvent } from "react";
import { CheckCircle2, ClipboardCheck, Smartphone } from "lucide-react";
import { MoveRightIcon, PortalEnterIcon } from "./animated-icons";
import { Alert } from "@/registry/components/alert/alert";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { CopyButton } from "@/registry/components/copy-button/copy-button";
import { FileDropzone } from "@/registry/components/file-dropzone/file-dropzone";
import { Input } from "@/registry/components/input/input";
import { NumberField } from "@/registry/components/number-field/number-field";
import { OtpInput } from "@/registry/components/otp-input/otp-input";
import { SignaturePad, type InkStroke } from "@/registry/components/signature-pad/signature-pad";
import { Stepper, type StepperStep } from "@/registry/components/stepper/stepper";
import { Textarea } from "@/registry/components/textarea/textarea";
import { PortalBreadcrumb as Breadcrumb } from "./breadcrumb";
import {
  requestQuickSignOtp,
  submitQuickSignConfirmation,
  verifyQuickSignBatch,
  type QuickSignBatch,
} from "./reserved-api";

export interface PortalQuickSignPageProps {
  initialDeliveryCode?: string;
  onBackHome?: () => void;
  onEnterClient: () => void;
}

const SIGN_STEPS: StepperStep[] = [
  { id: "verify", label: "短信身份核验", description: "校验交接码与约定收货手机号" },
  { id: "inspect", label: "清点与上传回单", description: "逐行核对实收数量并附纸质单证" },
  { id: "done", label: "电子签名确认", description: "生成经核验的到货签收凭证" },
];

const PREVIEW_BATCH: QuickSignBatch = {
  deliveryCode: "DLV-2026-0182",
  orderNo: "MM-2026-0048",
  carrierName: "示范联运承运企业（界面结构预览）",
  origin: "内陆铁路集装箱中心站",
  destination: "沿海枢纽港作业区",
  consigneeMasked: "收货联系人（示例） · 138****6210",
  lines: [
    { lineId: "L-01", cargoName: "工业特种钢卷", specification: "标准卷装 · 防潮加固", unit: "吨", expectedQty: 60 },
    { lineId: "L-02", cargoName: "配套紧固组件箱", specification: "木托标准件", unit: "件", expectedQty: 24 },
  ],
};

interface LineDraft {
  receivedQty: number;
  rejectedQty: number;
  damagedQty: number;
}

export function PortalQuickSignPage({
  initialDeliveryCode = "",
  onBackHome,
  onEnterClient,
}: PortalQuickSignPageProps) {
  const [deliveryCode, setDeliveryCode] = useState(initialDeliveryCode);
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpHint, setOtpHint] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [reservedNotice, setReservedNotice] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const [batch, setBatch] = useState<QuickSignBatch | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [lineDrafts, setLineDrafts] = useState<Record<string, LineDraft>>({});
  const [conditionNote, setConditionNote] = useState("");
  const [photoNames, setPhotoNames] = useState<string[]>([]);
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [confirmedReceiptNo, setConfirmedReceiptNo] = useState<string | undefined>();

  const initBatchDrafts = (target: QuickSignBatch, preview: boolean) => {
    const initial: Record<string, LineDraft> = {};
    for (const line of target.lines) {
      initial[line.lineId] = { receivedQty: line.expectedQty, rejectedQty: 0, damagedQty: 0 };
    }
    setLineDrafts(initial);
    setBatch(target);
    setIsPreviewMode(preview);
    setError(undefined);
  };

  const handleSendOtp = async () => {
    const cleanCode = deliveryCode.trim();
    const cleanPhone = phone.trim();
    if (cleanCode.length < 4) {
      setError("请输入到货通知短信或二维码中的交接批次码。");
      return;
    }
    if (!/^[0-9+\-\s]{7,20}$/.test(cleanPhone)) {
      setError("请输入订单约定的收货人手机号码。");
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      const res = await requestQuickSignOtp({ deliveryCode: cleanCode, phone: cleanPhone });
      if (res.status === "ok") {
        setOtpHint(res.message);
        setReservedNotice(undefined);
      } else if (res.status === "endpoint_reserved") {
        setReservedNotice(res.message);
      } else {
        setError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (event: FormEvent) => {
    event.preventDefault();
    const cleanCode = deliveryCode.trim();
    const cleanPhone = phone.trim();
    if (cleanCode.length < 4 || cleanPhone.length < 7) {
      setError("请完整填写交接批次码与收货人手机号。");
      return;
    }
    if (otp.trim().length < 6) {
      setError("请输入 6 位短信验证码。");
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      const res = await verifyQuickSignBatch({ deliveryCode: cleanCode, phone: cleanPhone, otp: otp.trim() });
      if (res.status === "verified") {
        initBatchDrafts(res.batch, false);
      } else if (res.status === "endpoint_reserved") {
        setReservedNotice(res.message);
      } else {
        setError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSign = async (event: FormEvent) => {
    event.preventDefault();
    if (!batch) return;
    for (const line of batch.lines) {
      const draft = lineDrafts[line.lineId] ?? { receivedQty: 0, rejectedQty: 0, damagedQty: 0 };
      if (draft.receivedQty + draft.rejectedQty > line.expectedQty) {
        setError(`「${line.cargoName}」的实收量与拒收量之和不能超过本批应交量（${line.expectedQty} ${line.unit}）。`);
        return;
      }
      if (draft.damagedQty > draft.receivedQty) {
        setError(`「${line.cargoName}」的破损登记量不能超过本次实收量。`);
        return;
      }
    }
    if (strokes.length === 0) {
      setError("请在电子签名区手写签名后再提交确认。");
      return;
    }
    setError(undefined);
    if (isPreviewMode) {
      setReservedNotice("当前处于界面结构预览模式，待后端挂载公开快捷签收接口后即可直接写入正式接收回执。");
      return;
    }
    setBusy(true);
    try {
      const res = await submitQuickSignConfirmation({
        deliveryCode: batch.deliveryCode,
        otp: otp.trim(),
        lines: batch.lines.map(l => ({
          lineId: l.lineId,
          ...(lineDrafts[l.lineId] ?? { receivedQty: l.expectedQty, rejectedQty: 0, damagedQty: 0 }),
        })),
        conditionNote: conditionNote.trim() || undefined,
        photoNames,
        strokeCount: strokes.length,
      });
      if (res.status === "confirmed") {
        setConfirmedReceiptNo(res.receiptNo);
      } else if (res.status === "endpoint_reserved") {
        setReservedNotice(res.message);
      } else {
        setError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const currentStep = confirmedReceiptNo ? 2 : batch ? 1 : 0;

  return (
    <div>
      <section className="mm-page-banner" data-section="signature">
        <div className="mm-container">
          {onBackHome && (
            <div className="mm-breadcrumb-row">
              <Breadcrumb
                ariaLabel="当前位置"
                items={[
                  { label: "首页", onClick: onBackHome },
                  { label: "现场快捷签收" },
                ]}
              />
            </div>
          )}
          <h1>收货人现场快捷交接与签收</h1>
          <p>
            无需下载安装客户端。凭到货通知中的交接批次码与约定收货手机号完成验证码核验，即可在手机或电脑端清点货量、上传纸质回单并完成电子签收。
          </p>
        </div>
      </section>

      <section className="mm-section">
        <div className="mm-container" style={{ maxWidth: 860, display: "grid", gap: 24 }}>
          <div className="mm-surface-card">
            <Stepper steps={SIGN_STEPS} current={currentStep} label="快捷交接签收步骤" />
          </div>

          {confirmedReceiptNo ? (
            <div className="mm-surface-card" style={{ display: "grid", gap: 16, textAlign: "center", padding: "32px 24px" }}>
              <div style={{ display: "inline-flex", justifyContent: "center", color: "var(--success)" }}>
                <CheckCircle2 size={40} />
              </div>
              <h2 style={{ margin: 0, fontSize: 22 }}>电子交接签收已完成</h2>
              <p style={{ margin: 0, color: "var(--text-secondary)" }}>
                签收回执编号：<strong className="mm-tabular" style={{ color: "var(--foreground)" }}>{confirmedReceiptNo}</strong>
              </p>
              <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
                <CopyButton value={confirmedReceiptNo} label="复制回执编号" />
                <Button type="button" variant="primary" size="sm" onClick={onEnterClient}>
                  前往货主中心查看订单 <MoveRightIcon size={15} />
                </Button>
              </div>
            </div>
          ) : !batch ? (
            <div className="mm-surface-card" style={{ display: "grid", gap: 18 }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <h2 style={{ margin: "0 0 6px", fontSize: 19, fontWeight: 600 }}>核验约定收货人身份</h2>
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
                    仅展示本批次应交货物明细，保护货主合同价格与往来账单隐私。
                  </p>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={() => initBatchDrafts(PREVIEW_BATCH, true)}>
                  预览签收表单
                </Button>
              </div>

              <form className="mm-form-stack" onSubmit={handleVerify}>
                <Input
                  label="到货交接批次码"
                  placeholder="例如：DLV-2026-0182（见短信通知或现场二维码）"
                  value={deliveryCode}
                  onChange={e => {
                    setDeliveryCode(e.target.value);
                    if (error) setError(undefined);
                  }}
                />

                <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
                  <div style={{ flex: "1 1 240px" }}>
                    <Input
                      label="约定收货人手机号"
                      type="tel"
                      inputMode="tel"
                      placeholder="请输入订单登记的收货手机号"
                      value={phone}
                      onChange={e => {
                        setPhone(e.target.value);
                        if (error) setError(undefined);
                      }}
                    />
                  </div>
                  <Button type="button" variant="secondary" size="md" loading={busy} onClick={() => void handleSendOtp()}>
                    <Smartphone size={15} /> 获取短信验证码
                  </Button>
                </div>

                {otpHint && (
                  <Alert tone="success" title="验证码已发送">
                    {otpHint}
                  </Alert>
                )}

                <OtpInput
                  length={6}
                  label="6 位一次性短信验证码"
                  description="输入收货手机收到的 6 位数字验证码"
                  value={otp}
                  onChange={val => {
                    setOtp(val);
                    if (error) setError(undefined);
                  }}
                />

                {error && (
                  <Alert tone="danger" title="请核对签收信息">
                    {error}
                  </Alert>
                )}

                {reservedNotice && (
                  <Alert tone="info" title="现场短信核验通道准备中">
                    <div style={{ display: "grid", gap: 10 }}>
                      <span>{reservedNotice}</span>
                      <div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => initBatchDrafts(PREVIEW_BATCH, true)}
                        >
                          预览移动端签收表单结构
                        </Button>
                      </div>
                    </div>
                  </Alert>
                )}

                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", paddingTop: 4 }}>
                  <Button type="submit" variant="primary" size="md" loading={busy}>
                    <ClipboardCheck size={15} /> 核验并查看待签收明细
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={onEnterClient}>
                    已有货主中心账号？登录签收 <PortalEnterIcon size={14} />
                  </Button>
                </div>
              </form>
            </div>
          ) : (
            <form className="mm-form-stack" onSubmit={handleConfirmSign}>
              {isPreviewMode && (
                <Alert tone="warning" title="签收表单结构预览">
                  以下为现场 H5 签收页面的交互结构示例，不会产生实际签收数据。您也可以返回上一步或登录货主中心办理真实订单签收。
                </Alert>
              )}

              <div className="mm-surface-card" style={{ display: "grid", gap: 14 }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <div>
                    <div className="mm-meta-row" style={{ marginBottom: 6 }}>
                      <Badge tone="info" size="sm">待收货清点</Badge>
                      <span className="mm-tabular">批次：{batch.deliveryCode}</span>
                      <span className="mm-tabular">关联单号：{batch.orderNo}</span>
                    </div>
                    <h2 style={{ margin: 0, fontSize: 19, fontWeight: 600 }}>
                      {batch.origin} → {batch.destination}
                    </h2>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setBatch(null);
                      setIsPreviewMode(false);
                      setReservedNotice(undefined);
                    }}
                  >
                    重新核验批次
                  </Button>
                </div>
                <div className="mm-meta-row">
                  <span>实际承运方：{batch.carrierName}</span>
                  <span>核验身份：{batch.consigneeMasked}</span>
                </div>
              </div>

              <div className="mm-surface-card" style={{ display: "grid", gap: 18 }}>
                <div>
                  <h3 style={{ margin: "0 0 4px", fontSize: 17, fontWeight: 600 }}>逐行清点实收与货损情况</h3>
                  <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
                    实收与拒收数量之和不得超过本批应交数量；如有外包装破损或短少，请如实登记并上传现场照片。
                  </p>
                </div>

                <div style={{ display: "grid", gap: 14 }}>
                  {batch.lines.map(line => {
                    const draft = lineDrafts[line.lineId] ?? {
                      receivedQty: line.expectedQty,
                      rejectedQty: 0,
                      damagedQty: 0,
                    };
                    const updateLine = (patch: Partial<LineDraft>) => {
                      setLineDrafts(prev => ({
                        ...prev,
                        [line.lineId]: { ...draft, ...patch },
                      }));
                      if (error) setError(undefined);
                    };
                    return (
                      <div key={line.lineId} className="mm-detail-kv" style={{ gap: 12 }}>
                        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
                          <div>
                            <strong style={{ fontSize: 15, color: "var(--foreground)" }}>{line.cargoName}</strong>
                            {line.specification && (
                              <span style={{ marginLeft: 8, fontSize: 13, color: "var(--text-secondary)" }}>
                                {line.specification}
                              </span>
                            )}
                          </div>
                          <span className="mm-tabular" style={{ fontSize: 13.5, fontWeight: 600 }}>
                            本批应交：{line.expectedQty} {line.unit}
                          </span>
                        </div>
                        <div className="mm-grid-3">
                          <NumberField
                            label={`本次实收（${line.unit}）`}
                            min={0}
                            max={line.expectedQty}
                            value={draft.receivedQty}
                            onValueChange={val => updateLine({ receivedQty: val })}
                          />
                          <NumberField
                            label={`现场拒收（${line.unit}）`}
                            min={0}
                            max={line.expectedQty}
                            value={draft.rejectedQty}
                            onValueChange={val => updateLine({ rejectedQty: val })}
                          />
                          <NumberField
                            label={`其中破损（${line.unit}）`}
                            min={0}
                            max={draft.receivedQty}
                            value={draft.damagedQty}
                            onValueChange={val => updateLine({ damagedQty: val })}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <Textarea
                  label="货况与交接备注（选填）"
                  placeholder="如需记录封志号、整箱未开箱说明、复磅情况或拒收原因，请在此填写"
                  rows={3}
                  value={conditionNote}
                  onChange={e => setConditionNote(e.target.value)}
                />
              </div>

              <div className="mm-surface-card" style={{ display: "grid", gap: 18 }}>
                <FileDropzone
                  label="纸质回单、封志或复磅单照片（选填）"
                  description="支持手机直接拍照或选择文件上传"
                  dropLabel="松开即可添加回单照片或文档"
                  note="支持 JPG、PNG 或 PDF 格式，单次最多 5 份"
                  accept="image/*,.pdf"
                  maxFiles={5}
                  onFilesChange={files => setPhotoNames(files.map(f => f.name))}
                />

                <div className="mm-signature-wrap">
                  <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8, color: "var(--foreground)" }}>
                    收货人手写电子签名
                  </div>
                  <SignaturePad
                    label="收货人电子签名画板"
                    hint="请在此区域手写签署收货人姓名"
                    signer={batch.consigneeMasked}
                    onChange={next => {
                      setStrokes(next);
                      if (error && next.length > 0) setError(undefined);
                    }}
                  />
                </div>

                {error && (
                  <Alert tone="danger" title="请核对签收内容">
                    {error}
                  </Alert>
                )}

                {reservedNotice && (
                  <Alert tone="info" title="预览提示">
                    {reservedNotice}
                  </Alert>
                )}

                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "space-between", alignItems: "center" }}>
                  <Button type="submit" variant="primary" size="md" loading={busy}>
                    <CheckCircle2 size={15} /> 确认提交电子签收
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={onEnterClient}>
                    登录货主中心办理
                  </Button>
                </div>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
