import type { FormInstance } from "antd";
import { useEffect, useRef, useState } from "react";
import { Form } from "../components/ui/Form";
import { formSnapshotFingerprint, ServerFormSnapshot, subscribeFormSave } from "./serverFormSnapshot";

/** Adopt fresh settings only while the local draft is unchanged. Keep its
 * original expectedRevision on conflict; polling is never approval to overwrite. */
export function useServerFormSync<Values>(form: FormInstance<Values>, source: unknown, apply: () => void, resetKey?: string, active = true) {
  const enabled = active && source != null;
  const values = Form.useWatch([], { form, preserve: true });
  const state = useRef(new ServerFormSnapshot());
  const key = useRef(resetKey);
  if (key.current !== resetKey) { key.current = resetKey; state.current = new ServerFormSnapshot(); }
  const latestApply = useRef(apply);
  latestApply.current = apply;
  const [saved, setSaved] = useState(0);
  useEffect(() => subscribeFormSave(form, fingerprint => {
    state.current.savedValues(fingerprint);
    setSaved(value => value + 1);
  }), [form]);
  useEffect(() => {
    if (!enabled) return;
    state.current.sync(source, formSnapshotFingerprint(form.getFieldsValue(true)), () => {
      latestApply.current();
      return formSnapshotFingerprint(form.getFieldsValue(true));
    });
  }, [enabled, form, source, values, saved, resetKey]);
  return () => state.current.isCurrent(source);
}
