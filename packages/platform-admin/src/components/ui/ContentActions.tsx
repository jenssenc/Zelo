/** 专业图层与可选内容使用原生按钮语义。外观、焦点和只读态由底座控制，普通命令走 Button/ActionButton。 */
import { forwardRef, type ComponentPropsWithoutRef, type CSSProperties } from "react";
import { ConfigProvider } from "antd";
import styles from "./ContentActions.module.css";

type ContentActionProps = Omit<ComponentPropsWithoutRef<"button">, "style" | "type" | "color" | "className"> & {
  surface: "choice" | "row" | "plot" | "handle" | "calendar" | "date" | "summary" | "kpi";
  tone?: "success" | "warning" | "error" | "info" | "muted" | "pending";
  style?: Pick<CSSProperties, "left" | "top" | "width">;
};
export const ContentAction = forwardRef<HTMLButtonElement, ContentActionProps>(function ContentAction(
  { surface, tone, style, disabled, ...attributes }, ref,
) {
  const { componentDisabled } = ConfigProvider.useConfig();
  const geometry = (surface === "plot" || surface === "handle") && style ? {
    left: style.left, top: style.top, width: style.width,
  } : undefined;
  return <button {...attributes} ref={ref} type="button" disabled={disabled || componentDisabled}
    style={geometry} data-surface-action={surface} data-tone={tone} className={styles.action} />;
});

/** 行内命令表单保留原生回车提交和焦点；字段验证/存储表单仍用 Form。 */
export function InlineForm({ onSubmit, ...props }: Pick<ComponentPropsWithoutRef<"form">, "onSubmit" | "className" | "children" | "aria-label">) {
  return <form {...props} onSubmit={event => { event.preventDefault(); onSubmit?.(event); }} />;
}

/** 时间轴表头与时间刻度保持同一原生表格，无数据列表或分页能力。 */
export function TimelineGrid({ minWidth, children, className }: { minWidth: string; children: React.ReactNode; className?: string }) {
  return <table className={className} style={{ minWidth }}>{children}</table>;
}

/** 非焦点遮罩；键盘关闭与焦点归还由所在面板负责。 */
export function DismissLayer({ onDismiss }: { onDismiss?: () => void }) {
  return <div aria-hidden="true" className="asp-scrim" onClick={onDismiss} />;
}

/** 卡片内的真实按钮由调用方提供；只在按钮触发时通知容器收起。 */
export function CardActionGroup({ children, onAction }: { children: React.ReactNode; onAction(): void }) {
  return <div onClick={event => {
    if (event.target instanceof Element && event.target.closest("button,a[href]")) onAction();
  }}>{children}</div>;
}
