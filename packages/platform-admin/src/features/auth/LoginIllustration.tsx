import { useState, type ReactNode } from "react";
import { ChevronRight, ChevronLeft, KeyRound, ShieldCheck } from "lucide-react";
import { useLocale } from "../../app/locale";
import { useAppearance } from "../../app/theme";
import { Button } from "../../components/ui";
import styles from "./LoginIllustration.module.css";

/** 登录前只展示岗位示例，原演示仍可进入。品牌内容沿当前租户的公开配置展示。 */
export function LoginIllustration({ name, children, custom, firstLogin }: { name: string; children?: ReactNode; custom?: boolean; firstLogin?: boolean }) {
  const { locale } = useLocale();
  const { mode } = useAppearance();
  const [demo, setDemo] = useState(false);
  const en = locale === "en-US";
  const hour = new Date().getHours();
  const greeting = hour < 6 || hour >= 18 ? (en ? "Good evening," : "晚上好，")
    : hour < 12 ? (en ? "Good morning," : "早上好，") : (en ? "Good afternoon," : "下午好，");
  if (custom) return children;
  if (demo) return <div className={styles.demo}>
    <Button type="text" icon={<ChevronLeft size={16}/>} onClick={() => setDemo(false)}>{en ? "Back" : "返回欢迎页"}</Button>
    {children}
  </div>;
  return <aside className={styles.scene}>
    <div className={styles.art}>
      {!firstLogin && <strong className={styles.company} title={name}>{name}</strong>}
      <div className={styles.welcome}>{firstLogin ? en ? "Set a password" : "先换一个" : greeting}<br/>
        {firstLogin ? en ? "only you know" : "只有你知道的密码" : en ? "Welcome back" : "欢迎回到工作台"}</div>
      <svg className={styles.route} viewBox="0 0 728 854" aria-hidden="true">
        <path d="M70 532 C-8 417 232 370 344 404 C452 436 440 484 392 470 C309 437 444 319 542 208"
          fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="6 8" strokeLinecap="round"/>
        <path fill="var(--accent-solid)" d="M496 158 626 112 578 215 541 181 528 202 526 173Z"/>
        <path fill="color-mix(in srgb, var(--accent) 55%, white)" d="M496 158 626 112 526 173Z"/>
        <path fill="color-mix(in srgb, var(--accent-solid) 68%, black)" d="M526 173 626 112 541 181 528 202Z"/>
        <path fill="var(--accent)" d="M528 202 541 181 548 188Z"/>
        <g fill="currentColor"><circle cx="653" cy="119" r="3"/><circle cx="616" cy="313" r="4"/></g>
        <circle cx="472" cy="139" r="3" fill="var(--ux-amber)"/>
        <circle cx="407" cy="264" r="3" fill="var(--ux-violet)"/>
        <circle cx="586" cy="266" r="3" fill="var(--ux-jade)"/>
        <path fill="none" stroke="var(--text-muted)" strokeWidth="1.5" d="M450 181q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8ZM657 255q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8Z"/>
      </svg>
      {firstLogin ? <>
        <div className={styles.stepCard} data-step="first">
          <span className="uxd-symbol" aria-hidden="true"><KeyRound size={18} /></span>
          <div><b>{en ? "Verify temporary password" : "验证临时密码"}</b><small>{en ? "First sign-in only" : "仅限首次登录使用"}</small></div>
        </div>
        <div className={styles.stepCard} data-step="second">
          <span className="uxd-symbol" data-tone="jade" aria-hidden="true"><ShieldCheck size={18} /></span>
          <div><b>{en ? "Set new password" : "设置新密码"}</b><small>{en ? "Older sessions will end" : "更新后旧会话将失效"}</small></div>
        </div>
      </> : [
        ["blue", en ? "Customer follow-up" : "客户回访", en ? "Sales · Prepare a call outline" : "销售助手 · 准备回访提纲"],
        ["violet", en ? "Compare shipping plans" : "运输方案比选", en ? "Transport · Check time and cost" : "运输助手 · 核对时效与费用"],
        ["jade", en ? "Weekly business report" : "本周经营简报", en ? "Finance · Review performance" : "财务助手 · 汇总经营数据"],
      ].map(([color, title, text]) => <div className={styles.example} data-role={color} key={color}>
        <img src={`/brand/assistant-${color}.svg`} alt=""/>
        <div><b>{title}</b><small>{text}</small></div>
      </div>)}
      <img className={styles.harbor} src={mode === "dark" ? "/brand/harbor-night.svg" : "/brand/harbor.svg"} alt=""/>
    </div>
    {firstLogin ? <span className={styles.caption}>{en ? `${name} Workspace` : `${name} 工作台`}</span>
      : children && <button type="button" className={styles.more} onClick={() => setDemo(true)}>
      {en ? "See the assistants at work" : "岗位助手工作示例"}<ChevronRight size={13} aria-hidden="true"/>
    </button>}
  </aside>;
}
