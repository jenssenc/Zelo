/** 页面提交围栏与一次凭据呈现。密钥只驻留当前组件，不保存到缓存或浏览器存储。 */
import { useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import { useLocale } from "../../app/locale";
import { useAdminRuntime } from "../../runtime";
import { Alert, Button, ConfirmAction, CopyButton, DatePicker, Form, Input } from "../../components/ui";
import { canManageExternalIntegrations } from "./client";
import styles from "./ExternalIntegrations.module.css";

export function useExternalText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }
export function useExternalCommand(management = true) {
  const runtime = useAdminRuntime(), text = useExternalText(), epoch = runtime.currentSessionEpoch();
  const inFlight = useRef<Promise<unknown> | null>(null), alive = useRef(true), uncertainNow = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [uncertain, setUncertain] = useState(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const current = () => alive.current && runtime.currentSessionEpoch() === epoch
    && (!management || runtime.getSession().sessionVerified && canManageExternalIntegrations(runtime.getSession().user));
  const run = <T,>(work: () => Promise<T>, accept?: (value: T) => void | Promise<void>): Promise<unknown> => {
    if (!current() || uncertainNow.current) return Promise.reject(new Error("external_operation_requires_original_read"));
    if (inFlight.current) return inFlight.current;
    setBusy(true); setError(undefined);
    const promise = Promise.resolve().then(() => {
      // 表单校验和按钮Promise会让出执行；真正派发时仍须核原页面和当前会话。
      if (!current() || uncertainNow.current) throw new DOMException("external_operation_requires_original_read", "AbortError");
      return work();
    })
      .catch(caught => { if (current()) {
        const status = caught?.response?.status;
        const unknown = caught?.name !== "ZodError" && ![400, 401, 403, 404, 409, 422, 429].includes(status);
        // 同步阻止旧回调再提交；不能等待React重渲染才锁住unknown。
        uncertainNow.current = unknown;
        setUncertain(unknown);
        setError(unknown ? text("操作结果待核。请关闭编辑并刷新原记录，勿重复提交。", "Outcome unconfirmed. Close the editor and refresh the original record before another change.")
          : status === 409 ? text("配置或可用额度已变化，请刷新记录后核对。", "The configuration or available allowance changed. Refresh the record.")
          : status === 429 ? text("操作过于频繁，请稍后再试。", "Too many requests. Try again later.")
          : status === 401 || status === 403 ? text("当前身份无权完成操作，请重新核对授权。", "Your current identity is not authorized for this operation.")
          : text("请求未被接受，请检查字段和当前配置。", "The request was rejected. Check the fields and current configuration."));
      } throw caught; }).then(async value => {
        // 原写入已有成功回执，随后列表读取失败不能改称unknown或暗示重派。
        if (current()) try { await accept?.(value); } catch { if (current()) setError(text(
          "操作已确认，但列表刷新失败。请刷新原记录查看结果。", "Operation confirmed, but the list refresh failed. Refresh the original record.")); }
        return value;
      }).finally(() => { inFlight.current = null; if (current()) setBusy(false); });
    inFlight.current = promise; return promise;
  };
  return { run, busy, error, uncertain, locked: busy || uncertain };
}
export function CommandError({ value }: { value?: string }) { return value ? <Alert type="warning" showIcon title={value} /> : null; }
export function EditorBack({ dirty, busy, onClose }: { dirty: boolean; busy: boolean; onClose(): void }) {
  const text = useExternalText();
  return dirty ? <ConfirmAction tone="neutral" disabled={busy} label={text("放弃编辑，返回列表", "Discard edits and return")}
    onConfirm={onClose} /> : <Button disabled={busy} onClick={onClose}>{text("返回列表", "Back to list")}</Button>;
}
export function OnceSecret({ id, value, onClose }: { id: string; value: string; onClose(): void }) {
  const text = useExternalText();
  return <section className={styles.secret} aria-label={text("新凭据", "New credential")}>
    <Alert type="warning" showIcon title={text("凭据仅显示一次", "This credential is shown once")}
      description={text("保存到使用方的安全配置后关闭；列表和日志不再返回该值。", "Save it in the recipient's secure configuration, then close this panel.")} />
    <p className={styles.value}>{id}</p><Input.Password aria-label={text("一次性显示的凭据", "One-time credential display")} readOnly value={value} autoComplete="off" />
    <div className={styles.actions}><CopyButton value={value} label={text("复制新凭据", "Copy new credential")} iconOnly={false} />
      <Button onClick={onClose}>{text("已保存，关闭显示", "Saved, close display")}</Button></div>
  </section>;
}
export function ExpiryField({ name, label, maxDays, maxDate, maxDateMessage, optional = false }: {
  name: string;
  label: string;
  maxDays: number;
  maxDate?: string;
  maxDateMessage?: string;
  optional?: boolean;
}) {
  const text = useExternalText();
  const maxByDays = dayjs().add(maxDays, "day");
  const parsedMaxDate = maxDate ? dayjs(maxDate) : undefined;
  const effectiveMax = parsedMaxDate && parsedMaxDate.isValid() && parsedMaxDate.isBefore(maxByDays) ? parsedMaxDate : maxByDays;
  return <Form.Item name={name} label={label} rules={[
    ...(optional ? [] : [{ required: true, message: text("请选择有效期", "Choose an expiry") }]),
    {
      validator: async (_, value) => {
        if (!value) return;
        const selected = dayjs(value);
        if (selected.isValid() && selected.isAfter(effectiveMax)) {
          throw new Error(maxDateMessage ?? text("有效期不能晚于允许上限", "Expiry cannot exceed the allowed limit"));
        }
      },
    },
  ]}
    getValueProps={value => ({ value: value ? dayjs(value) : null })} normalize={value => value?.toISOString() ?? null}>
    <DatePicker showTime allowClear={optional} minDate={dayjs()} maxDate={effectiveMax} /></Form.Item>;
}
export function NumericField({ name, label, min, max }: { name: string; label: string; min: number; max: number }) {
  return <Form.Item name={name} label={label} rules={[{ required: true, type: "integer", min, max }]}
    getValueFromEvent={event => event.target.value === "" ? undefined : Number(event.target.value)}><Input type="number" step={1} min={min} max={max} /></Form.Item>;
}
export function Pager({ next, previous, onNext, onPrevious }: { next?: string | null; previous: boolean; onNext(): void; onPrevious(): void }) {
  const text = useExternalText(); return <div className={styles.actions}><Button disabled={!previous} onClick={onPrevious}>{text("上一页", "Previous")}</Button>
    <Button disabled={!next} onClick={onNext}>{text("下一页", "Next")}</Button></div>;
}
