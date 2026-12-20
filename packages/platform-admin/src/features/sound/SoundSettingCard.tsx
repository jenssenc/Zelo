import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BellRing, Headphones, Info, MousePointerClick, Play, Volume1, Volume2 } from "lucide-react";
import { App, Select, Slider, Switch } from "../../components/ui";
import { useLocale } from "../../app/locale";
import { INTERACTION_SOUNDS, NOTIFICATION_SOUNDS, SOUND_LABELS, SOUND_PACKS, type SoundName } from "./soundPacks";
import { soundPreferences } from "./soundPreferences";
import { previewSound } from "./soundService";
import styles from "../appearance/AppearancePage.module.css";

const WAVEFORM_BARS = [
  18, 28, 22, 42, 30, 56, 36, 26, 68, 48, 86, 60, 44, 76, 92, 54,
  38, 62, 74, 46, 34, 82, 96, 52, 36, 48, 64, 42, 28, 34, 24, 18,
];

/** 浏览器本地设置，与品牌/圆角后端表单独立；整卡静音自动点击，试听不叠音。 */
export function SoundSettingCard() {
  const { t, locale } = useLocale(), en = locale === "en-US";
  const { message } = App.useApp();
  const preferences = useSyncExternalStore(soundPreferences.subscribe, soundPreferences.getSnapshot);
  const [selected, setSelected] = useState<SoundName>("notification");
  const [activeWave, setActiveWave] = useState(14);
  const timerRef = useRef<number>(0);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const preview = async (name: SoundName) => {
    setSelected(name);
    if (preferences.volume === 0) { message.info(t("当前音量为 0，请先调高音量再试听。")); return; }
    setActiveWave(WAVEFORM_BARS.length);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setActiveWave(14), 520);
    if (!await previewSound(name)) message.warning(t("无法播放音效，请检查浏览器音频权限与输出设备后重试。"));
  };

  const volumePercent = Math.round(preferences.volume * 100);
  const isNotification = (NOTIFICATION_SOUNDS as readonly string[]).includes(selected);

  const renderSamples = (names: readonly SoundName[]) => (
    <div className={styles.soundSampleGrid}>
      {names.map(name => <button key={name} type="button" className={styles.soundSampleBtn}
        data-sound-preview={name} data-selected={selected === name || undefined}
        onClick={() => void preview(name)}>
        <Play size={13} aria-hidden="true" />
        <span>{t(SOUND_LABELS[name])}</span>
      </button>)}
    </div>
  );

  return (
    <div className={styles.splitLayout} data-sound-silent>
      <div className={styles.splitLeft}>
        <h2 className={styles.sectionTitle}>{t("界面音效")}</h2>
        <p className={styles.sectionDesc}>{en ? "All adjustments take effect immediately in this browser." : "所有调整在此浏览器立即生效。"}</p>

        <div className={styles.soundSubHead}>
          <Volume2 size={16} aria-hidden="true" />
          <span>{en ? "Playback settings" : "播放设置"}</span>
        </div>

        <div className={styles.soundFieldRow}>
          <span className={styles.soundFieldLabel}>{t("音效方案")}</span>
          <Select aria-label={t("音效方案")} value={preferences.pack} style={{ width: "min(240px, 60%)" }}
            options={SOUND_PACKS.map(pack => ({ value: pack.id, label: t(pack.label) }))}
            onChange={pack => soundPreferences.update({ pack })} />
        </div>

        <div className={styles.soundFieldRow}>
          <span className={styles.soundFieldLabel}>{t("音量")}</span>
          <div className={styles.soundVolumeWrap}>
            <Volume1 size={16} aria-hidden="true" />
            <div className={styles.soundVolumeSlider}>
              <Slider className={styles.bareSlider} label={t("音量")} showValue={false} min={0} max={100} value={volumePercent} format={value => `${value}%`}
                onValueChange={value => soundPreferences.update({ volume: value / 100 })} />
            </div>
            <span className={styles.valueBadge} style={{ minWidth: 56 }}>{volumePercent}%</span>
          </div>
        </div>

        <div className={styles.soundToggleList}>
          <div className={styles.soundToggleRow}>
            <span className="uxd-symbol" aria-hidden="true"><MousePointerClick size={18} /></span>
            <div className={styles.soundToggleCopy}>
              <strong>{t("交互音效")}</strong>
              <p>{t("按钮、勾选、开关与页面跳转的轻微反馈。")}</p>
            </div>
            <Switch aria-label={t("交互音效")} checked={preferences.interactionEnabled}
              onChange={interactionEnabled => soundPreferences.update({ interactionEnabled })} />
          </div>
          <div className={styles.soundToggleRow}>
            <span className="uxd-symbol" data-tone="orange" aria-hidden="true"><BellRing size={18} /></span>
            <div className={styles.soundToggleCopy}>
              <strong>{t("通知与结果音")}</strong>
              <p>{en ? "Play when notifications or real action results arrive." : "收到通知或操作结果后播放。"}</p>
            </div>
            <Switch aria-label={t("通知与结果音")} checked={preferences.notificationEnabled}
              onChange={notificationEnabled => soundPreferences.update({ notificationEnabled })} />
          </div>
        </div>

        <p className={styles.infoFoot}>
          <Info size={14} aria-hidden="true" />
          <span>{en ? "Muted when volume is 0." : "音量为 0 时静音。"}</span>
        </p>
      </div>

      <aside className={styles.splitRight} aria-label={en ? "Sound preview" : "试听"}>
        <div className={styles.previewHeader}>
          <h3 className={styles.previewTitle}><Headphones size={16} aria-hidden="true" />{en ? "Preview" : "试听"}</h3>
          <span className="text-meta">{en ? "Does not change toggles" : "不会改变开关"}</span>
        </div>

        <div className={styles.soundPlayer}>
          <button type="button" className={styles.soundPlayBtn}
            aria-label={`${en ? "Play" : "试听"} ${t(SOUND_LABELS[selected])}`}
            onClick={() => void preview(selected)}>
            <Play size={18} fill="currentColor" aria-hidden="true" />
          </button>
          <div className={styles.soundNowCopy}>
            <strong>{t(SOUND_LABELS[selected])}</strong>
            <span>{isNotification ? t("通知与结果音") : (en ? "Interaction sound" : "交互音")}</span>
          </div>
          <div className={styles.waveform} aria-hidden="true">
            {WAVEFORM_BARS.map((height, index) => (
              <span key={index} className={styles.waveBar}
                data-active={index < activeWave || undefined}
                style={{ height: `${Math.round(height * 0.42)}px` }} />
            ))}
          </div>
        </div>

        <h4 className={styles.soundGroupTitle}>{en ? "Interaction sounds" : "交互音"}</h4>
        {renderSamples(INTERACTION_SOUNDS)}

        <div className={styles.sectionDivider} />

        <h4 className={styles.soundGroupTitle}>{t("通知与结果音")}</h4>
        {renderSamples(NOTIFICATION_SOUNDS)}

        <p className={styles.infoFoot}>
          <Info size={14} aria-hidden="true" />
          <span>{en ? "Only one sound plays at a time." : "每次只播放一种声音。"}</span>
        </p>
      </aside>
    </div>
  );
}
