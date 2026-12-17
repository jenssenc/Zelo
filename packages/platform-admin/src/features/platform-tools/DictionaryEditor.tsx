/** 字典项跟随原版本。冲突时保留手填，结果未知时只允许读取本次操作。 */
import type { PlatformDictionaryGroup as Group, SavePlatformDictionaryGroupRequest } from "@rental-os/platform-contracts";
import { Col, InputNumber, Row } from "antd";
import { ArrowLeft, BookOpen, Columns2, History, Layers, LockKeyhole, Pencil, RefreshCw } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocale } from "../../app/locale";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { Alert, Button, Form, Input, Modal, SaveButton, Switch } from "../../components/ui";
import { usePlatformToolsApi } from "./client";
import type { DictionaryOperation } from "./dictionaryOperations";
import styles from "./Dictionary.module.css";

type Draft = Pick<SavePlatformDictionaryGroupRequest, "code" | "name" | "module" | "items" | "description">;
const fieldsToCompare = ["name", "module", "description"] as const;
type Props = {
  original?: Group; operator: string; current(): boolean; refresh(): Promise<Group[]>;
  begin(code: string): DictionaryOperation; forget(operation: DictionaryOperation): void;
  onSaved(operation: DictionaryOperation): Promise<void>; onDenied(): void; onClose(): void;
  onUncertain(operation: DictionaryOperation): void; unresolved: DictionaryOperation[];
  checkButton(operation: DictionaryOperation): ReactNode;
};

export function DictionaryEditor(props: Props) {
  const { t, locale } = useLocale();
  const api = usePlatformToolsApi();
  const [form] = Form.useForm<Draft>();
  const formId = useId();
  const [base, setBase] = useState(props.original);
  const [conflict, setConflict] = useState<Group | "unavailable" | "removed">();
  const [comparing, setComparing] = useState(false);
  const [pending, setPending] = useState<DictionaryOperation>();
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [discard, setDiscard] = useState(false);
  const [open, setOpen] = useState(true);
  const alive = useRef(false), flight = useRef<Promise<void> | null>(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const current = () => alive.current && props.current();
  const initial = base ?? { code: "", name: "", module: "platform", description: "",
    items: [{ code: "", label: "", value: "", sortNo: 10, enabled: true, remark: "" }] };
  function close() {
    if (busy || flight.current) return;
    if (dirty && !pending) { setDiscard(true); return; }
    alive.current = false; setOpen(false);
  }
  async function compare() {
    if (!current() || !base) return;
    setComparing(false);
    setBusy(true);
    try {
      const groups = await props.refresh();
      if (!current()) return;
      const next = groups.find(group => group.code === base.code);
      setConflict(!next ? "removed" : Number.isFinite(Date.parse(next.updatedAt)) ? next : "unavailable");
    } catch { if (current()) setConflict("unavailable"); }
    finally { if (current()) setBusy(false); }
  }
  function resolve(latest: Group, keep: boolean) {
    if (!current() || !base || busy || conflict !== latest) return;
    // 未手改的字段沿最新版本，避免把同事刚更新的内容写回旧值。
    const merged = { name: latest.name, module: latest.module, description: latest.description ?? "" };
    for (const key of fieldsToCompare) {
      const input = form.getFieldValue(key) ?? "";
      if (keep && input !== (base[key] ?? "")) merged[key] = input;
    }
    form.setFieldsValue(merged);
    const changed = fieldsToCompare.some(key => merged[key] !== (latest[key] ?? ""));
    setDirty(changed); setComparing(false);
    setBase(latest); setConflict(undefined); setFeedback(changed ? "已保留你的修改，请核对后保存。" : "");
  }
  async function save(values: Draft) {
    const code = base?.code ?? values.code.trim();
    if (props.unresolved.some(item => item.code === code)) {
      form.setFields([{ name: "code", errors: [t("该编码还有待核对的保存结果。")]}]);
      throw new Error("Pending dictionary operation");
    }
    let operation: DictionaryOperation;
    try { operation = props.begin(code); }
    catch (error) { setFeedback("无法保留操作编号，请检查浏览器存储后重新打开。"); throw error; }
    setBusy(true); setFeedback("");
    // 旧服务可能忽略新版本字段。确认当前宿主可按原编号核对，再允许首次提交。
    try {
      const receipt = await api.dictionaryOperation(operation.operationId);
      if (receipt.operationId !== operation.operationId || receipt.state !== "not_observed")
        throw new Error("Unexpected operation reference");
      if (!current()) throw new DOMException("Stale session", "AbortError");
    } catch (error) {
      props.forget(operation);
      if (current()) {
        setBusy(false);
        if ((error as { response?: { status?: number } }).response?.status === 403) props.onDenied();
        else setFeedback("暂时无法核对字典版本，未提交。请稍后再试。");
      }
      throw error;
    }
    try {
      const group = await api.saveDictionary({ ...values, ...operation, operator: props.operator,
        expectedUpdatedAt: base ? base.updatedAt : null, items: base?.items ?? values.items });
      if (!current()) return;
      if (group?.code !== code || !Number.isFinite(Date.parse(group.updatedAt)) || group.updatedAt === base?.updatedAt)
        throw new Error("Unconfirmed dictionary response");
      setDirty(false); await props.onSaved(operation);
    } catch (error) {
      if (!current()) throw error;
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status === 409 && (error as { response?: { data?: { code?: string } } }).response?.data?.code === "DICTIONARY_OPERATION_RECORDED") {
        setPending(operation); props.onUncertain(operation);
      } else if (status === 400 || status === 403 || status === 409) {
        props.forget(operation);
        if (status === 403) props.onDenied();
        else if (status === 409 && base) await compare();
        else if (status === 409) form.setFields([{ name: "code", errors: [t("编码已存在或清单有变化，请核对后再创建。")]}]);
        else setFeedback("内容未通过校验，请检查必填项和编码。");
      } else {
        setPending(operation); props.onUncertain(operation);
      }
      throw error;
    } finally { if (current()) setBusy(false); }
  }
  function submit(values: Draft) {
    if (flight.current) return flight.current;
    if (!current() || busy || pending || conflict || discard || (base && !Number.isFinite(Date.parse(base.updatedAt))))
      return Promise.reject(new Error("Dictionary editor unavailable"));
    const request = save(values);
    flight.current = request;
    void request.finally(() => { if (flight.current === request) flight.current = null; }).catch(() => undefined);
    return request;
  }
  const required = [{ required: true, whitespace: true, message: t("请填写此项") }];
  const mine = form.getFieldsValue(true);
  const invalidVersion = base && !Number.isFinite(Date.parse(base.updatedAt));
  return <>
    <UnsavedChangesGuard dirty={dirty && !pending && open} busy={busy}/>
    <Modal className={styles.editor} width={comparing ? 810 : base ? 612 : 660} open={open} onCancel={() => comparing ? setComparing(false) : close()} afterClose={props.onClose} closable={!busy} keyboard={!busy} maskClosable={!busy}
      title={<span className={styles.heading}><span className="uxd-symbol" data-tone={comparing ? "violet" : undefined}>{comparing ? <Columns2 size={18}/> : <BookOpen size={18}/>}</span>
        <span>{t(comparing ? "对照修改" : base ? "编辑字典" : "新增字典")}<small>{comparing && base ? `${base.name} / ${base.code}` : t("数据字典") + (base ? ` / ${base.name}` : "")}</small></span></span>}
      footer={pending ? <><Button onClick={close}>{t("返回清单")}</Button>{props.checkButton(pending)}</>
        : comparing ? <Button icon={<ArrowLeft size={15}/>} onClick={() => setComparing(false)}>{t("返回核对")}</Button>
        : typeof conflict === "object" ? <><Button onClick={close}>{t("取消")}</Button>
          <Button type="primary" icon={<Columns2 size={16}/>} onClick={() => setComparing(true)}>{t("查看差异")}</Button></>
        : conflict || invalidVersion ? <><Button onClick={close}>{t("取消")}</Button>
          <Button icon={<RefreshCw size={16}/>} loading={busy} onClick={() => void compare()}>{t("重读原字典")}</Button></>
        : <><Button disabled={busy} onClick={close}>{t("取消")}</Button>
          <SaveButton form={form} formId={formId} focusFirstError pending={busy} label={t("保存")} onSave={submit} /></>}>
      <div className={styles.body}>
        {pending && <Alert showIcon type="warning" title={t("还无法确定是否保存成功")} description={t("请核对原操作。当前内容相同也不能证明本次保存成功。")}/>}
        {feedback && <Alert type="info" showIcon title={t(feedback)} />}
        {(typeof conflict === "string" || invalidVersion && !conflict) && <Alert type="warning" showIcon
          title={t(conflict === "removed" ? "原字典已不存在，输入仍保留。" : "暂时无法核对最新版本，输入仍保留。")}/>}
        {typeof conflict === "object" && !comparing && <Alert type="warning" showIcon title={t("其他成员已更新这份字典")}
          action={<Button size="small" type="link" onClick={() => setComparing(true)}>{t("查看差异")}</Button>}
          description={t("你的修改还在。先对照最新内容，再决定如何保存。")}/>}
        {typeof conflict === "object" && comparing && <section className={styles.compare} aria-live="polite">
          <div className={styles.compareNote}><History size={17} aria-hidden="true"/><div>
            <b>{t("字典已更新，请比较后选择")}</b>
            <small>{conflict.updatedBy} · {new Date(conflict.updatedAt).toLocaleString(locale)} · {t("关闭对照不会保存。")}</small>
          </div></div>
          <table><thead><tr><th>{t("字段")}</th><th>{t("当前版本")}</th><th>{t("我的输入")}</th></tr></thead>
            <tbody>{fieldsToCompare.map((key, i) => <tr key={key}>
              <th>{t(["字典名称", "模块", "说明"][i])}</th>
              {[conflict, mine].map((version, column) => <td key={column} data-label={t(column === 0 ? "当前版本" : "我的输入")}>{(version[key] ?? "") !== (base?.[key] ?? "")
                ? <strong>{version[key] || "—"} <Pencil size={13} aria-label={t("已修改")}/></strong> : version[key] || "—"}</td>)}
            </tr>)}</tbody></table>
          <div className={styles.actions}><small>{t("最新版本的字典项将全部保留。")}</small>
            <Button disabled={busy} onClick={() => resolve(conflict, false)}>{t("采用当前版本")}</Button>
            <Button type="primary" disabled={busy} onClick={() => resolve(conflict, true)}>{t("保留我的输入")}</Button></div>
        </section>}
        <Form id={formId} style={{ display: comparing ? "none" : undefined }} form={form} layout="vertical" initialValues={initial} disabled={!!(busy || pending || conflict)} scrollToFirstError={{ focus: true }}
          onValuesChange={() => { setDirty(true); setFeedback(""); }} onFinish={values => void submit(values).catch(() => undefined)}>
          <Row gutter={16}>
            <Col xs={24} sm={12}><Form.Item name="code" label={t("字典编码")} extra={!base ? t("创建后不能修改。") : undefined} rules={[...required,
              { pattern: /^(?!\.{1,2}$)[^/\\?#\s]+$/, message: t("请输入有效编码") }]}><Input suffix={base && <LockKeyhole size={15}/>} disabled={!!base || !!pending || busy || !!conflict} /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="name" label={t("字典名称")} rules={required}><Input /></Form.Item></Col>
          </Row>
          <Form.Item name="module" label={t("模块")} rules={required}><Input /></Form.Item>
          <Form.Item name="description" label={t("说明")}><Input.TextArea rows={3} /></Form.Item>
          {base ? <div className={styles.items}><Layers size={16}/>{t("字典项目继续保留当前")} {base.items.length} {t("项")}</div>
            : <Form.List name="items">{fields => fields.map(field => <div key={field.key}>
              <h3 className={styles.itemTitle}>{t("首个字典项")}</h3>
              <Row gutter={12}>{(["code", "label", "value"] as const).map((key, i) => <Col xs={24} sm={8} key={key}>
                <Form.Item name={[field.name, key]} label={t(["字典项编码", "显示名称", "字典项值"][i])} rules={required}><Input /></Form.Item></Col>)}</Row>
              <Row gutter={12}>
                <Col xs={24} sm={8}><Form.Item name={[field.name, "sortNo"]} label={t("排序")} rules={[{ required: true }]}><InputNumber precision={0}/></Form.Item></Col>
                <Col xs={24} sm={8}><Form.Item name={[field.name, "remark"]} label={t("备注")}><Input placeholder={t("可选")}/></Form.Item></Col>
                <Col xs={24} sm={8}><Form.Item name={[field.name, "enabled"]} label={t("启用")} valuePropName="checked"><Switch /></Form.Item></Col>
              </Row>
            </div>)}</Form.List>}
        </Form>
      </div>
    </Modal>
    <Modal className={styles.discard} open={discard} title={t("放弃这次修改？")} okText={t("放弃并离开")} okType="danger"
      zIndex={1120} cancelText={t("继续编辑")} cancelButtonProps={{type: "primary"}} okButtonProps={{type: "default"}} onCancel={() => setDiscard(false)} onOk={() => {
        alive.current = false; setDiscard(false); setDirty(false); setOpen(false);
      }}><strong>{mine.name || base?.name || t("新增字典")}</strong><p>{t("离开后未保存的输入将丢失。")}</p></Modal>
  </>;
}
