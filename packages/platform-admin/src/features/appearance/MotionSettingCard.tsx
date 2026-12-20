import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown, Clock, Feather, Info, Monitor, Orbit, PanelTop, Play, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "../../components/ui";
import { usePrefersReducedMotion } from "../../lib/usePrefersReducedMotion";
import { useLocale } from "../../app/locale";
import { getMotionPreference, setMotionPreference, subscribeMotionPreference, type MotionPreference } from "../../app/motionPreferences";
import styles from "./AppearancePage.module.css";

export function MotionSettingCard() {
  const { locale } = useLocale(), en = locale === "en-US";
  const preference = useSyncExternalStore(subscribeMotionPreference, getMotionPreference, () => "system" as const);
  const reduced = usePrefersReducedMotion();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [playing, setPlaying] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => () => { timers.current.forEach(id => window.clearTimeout(id)); }, []);

  const playDemo = () => {
    timers.current.forEach(id => window.clearTimeout(id));
    timers.current = [];
    setPlaying(true);
    setStep(1);
    const t1 = window.setTimeout(() => setStep(2), 900);
    const t2 = window.setTimeout(() => setStep(3), 1900);
    const t3 = window.setTimeout(() => setPlaying(false), 2900);
    timers.current = [t1, t2, t3];
  };

  const options: { value: MotionPreference; title: string; desc: string; tone?: "violet" | "jade"; icon: ReactNode }[] = [
    {
      value: "system",
      title: en ? "Follow system" : "跟随系统",
      desc: en ? "Follow your device's reduced-motion setting." : "沿用设备的动态效果偏好。",
      icon: <Monitor size={18} />,
    },
    {
      value: "full",
      title: en ? "Full motion" : "完整动效",
      desc: en ? "Keep expand, slide and transition choreography." : "保留展开、移动和切换过程。",
      tone: "violet",
      icon: <Orbit size={18} />,
    },
    {
      value: "reduced",
      title: en ? "Reduce motion" : "减少动效",
      desc: en ? "Minimize movement and scaling while keeping clear state changes." : "减少位移和缩放，保留状态变化。",
      tone: "jade",
      icon: <Feather size={18} />,
    },
  ];

  const tabs = [
    { key: "all", label: en ? "All tasks" : "全部任务" },
    { key: "running", label: en ? "In progress" : "进行中" },
    { key: "pending", label: en ? "Needs review" : "待确认" },
  ];
  const activeTab = step === 1 ? "running" : step === 2 ? "running" : "pending";
  const detailOpen = step >= 2;
  const progressWidth = step === 1 ? 52 : step === 2 ? 64 : 84;
  const duration = reduced ? 0 : 0.28;

  return <div className={styles.splitLayout}>
    <div className={styles.splitLeft}>
      <h2 className={styles.sectionTitle}>{en ? "Motion preference" : "动效偏好"}</h2>
      <p className={styles.sectionDesc}>{en ? "Control transition feedback when switching views, expanding menus or confirming actions." : "控制切换页面、展开菜单和确认操作时的过渡效果。"}</p>
      <div className={styles.motionOptions} role="radiogroup" aria-label={en ? "Motion preference" : "动效偏好"}>
        {options.map(option => {
          const checked = preference === option.value;
          return <button key={option.value} type="button" role="radio" aria-checked={checked}
            className={styles.motionCard} onClick={() => setMotionPreference(option.value)}>
            <span className="uxd-symbol" data-tone={option.tone} aria-hidden="true">{option.icon}</span>
            <span className={styles.motionCopy}>
              <strong>{option.title}</strong>
              <span>{option.desc}</span>
            </span>
            <span className={styles.radioDot} data-checked={checked || undefined} aria-hidden="true" />
          </button>;
        })}
      </div>
      <p className={styles.infoFoot}>
        <Info size={14} aria-hidden="true" />
        <span>{en ? "Applies in this browser immediately without saving." : "仅在当前浏览器生效，无需保存。"}</span>
      </p>
    </div>

    <aside className={styles.splitRight} aria-label={en ? "Feedback preview" : "反馈预览"}>
      <div className={styles.previewHeader}>
        <h3 className={styles.previewTitle}><PanelTop size={16} aria-hidden="true" />{en ? "Feedback preview" : "反馈预览"}</h3>
        <Button size="small" icon={<Play size={13} />} disabled={playing} onClick={playDemo}>
          {playing ? (en ? "Playing…" : "演示中…") : (en ? "Play preview" : "播放预览")}
        </Button>
      </div>
      <div className={styles.motionStage}>
        <div className={styles.motionMockCard}>
          <div className={styles.motionMockTabs}>
            {tabs.map(tab => <button key={tab.key} type="button" className={styles.motionMockTab}
              data-active={activeTab === tab.key || undefined}
              onClick={() => setStep(tab.key === "pending" ? 3 : 1)}>
              {tab.label}
              {activeTab === tab.key && <motion.span className={styles.motionMockTabBar} layoutId="motion-preview-tab" transition={{ duration }} />}
            </button>)}
          </div>
          <div className={styles.motionMockTask}>
            <div className={styles.motionMockTaskHead}>
              <span className={styles.motionMockStar} aria-hidden="true"><Sparkles size={15} /></span>
              <div className={styles.motionMockTaskCopy}>
                <strong>{en ? "Ningbo to Wuhan transport plan" : "宁波至武汉运输方案"}</strong>
                <span>{en ? "Transport assistant is comparing 2 routes" : "运输助手正在比较 2 条线路"}</span>
              </div>
              <ChevronDown size={16} className={styles.motionMockChevron} data-open={detailOpen || undefined} aria-hidden="true" />
            </div>
            <AnimatePresence initial={false}>
              {detailOpen && <motion.div className={styles.motionMockDetail}
                initial={reduced ? false : { opacity: 0, height: 0, marginTop: 0 }}
                animate={{ opacity: 1, height: "auto", marginTop: 12 }}
                exit={reduced ? undefined : { opacity: 0, height: 0, marginTop: 0 }}
                transition={{ duration }}>
                {en ? "Route A (rail + road): 38h · Route B (water + road): 44h" : "方案 A（铁公联运）：38 小时 · 方案 B（水公联运）：44 小时"}
              </motion.div>}
            </AnimatePresence>
            <div className={styles.motionProgressTrack}>
              <motion.div className={styles.motionProgressFill}
                animate={{ width: `${progressWidth}%` }}
                transition={{ duration: reduced ? 0 : 0.35 }} />
            </div>
          </div>
          <div className={styles.motionMockFoot}>
            <span className={styles.motionMockTime}><Clock size={14} aria-hidden="true" />{en ? "Just updated" : "刚刚更新"}</span>
            <Button size="small" onClick={() => setStep(prev => (prev === 3 ? 1 : ((prev + 1) as 1 | 2 | 3)))}>
              {en ? "View progress" : "查看进度"}
            </Button>
          </div>
        </div>
      </div>

      <div className={styles.motionSteps}>
        <button type="button" className={styles.motionStepBtn} data-active={step === 1 || undefined} onClick={() => setStep(1)}>
          <span className={styles.motionStepNum}>1</span><span>{en ? "Tab switch" : "页签切换"}</span>
        </button>
        <span className={styles.motionStepDash} aria-hidden="true" />
        <button type="button" className={styles.motionStepBtn} data-active={step === 2 || undefined} onClick={() => setStep(2)}>
          <span className={styles.motionStepNum}>2</span><span>{en ? "Expand details" : "展开详情"}</span>
        </button>
        <span className={styles.motionStepDash} aria-hidden="true" />
        <button type="button" className={styles.motionStepBtn} data-active={step === 3 || undefined} onClick={() => setStep(3)}>
          <span className={styles.motionStepNum}>3</span><span>{en ? "Progress update" : "进度变化"}</span>
        </button>
      </div>
      <p className={styles.motionCaption}>{en ? "Preview demonstrates interface motion only and never creates tasks." : "预览只演示界面变化，不会新建任务。"}</p>
    </aside>
  </div>;
}
