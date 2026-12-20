import { ADMIN_NEUTRAL_COLORS, ADMIN_STATUS_COLORS, resolveAdminPrimaryColor } from "./designTokens";

/** The neutral/semantic values are the UIArc foundation's OKLCH values, converted
 * to sRGB for AntD's color algorithm. The original full palette lives in vendor/foundation.css. */
export function oklchToHex(lightness: number, chroma = 0, hue = 0) {
  const angle = hue * Math.PI / 180, a = chroma * Math.cos(angle), b = chroma * Math.sin(angle);
  const l = (lightness + .3963377774 * a + .2158037573 * b) ** 3;
  const m = (lightness - .1055613458 * a - .0638541728 * b) ** 3;
  const s = (lightness - .0894841775 * a - 1.291485548 * b) ** 3;
  return "#" + [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.707614701 * s].map(value => {
    const linear = Math.max(0, Math.min(1, value));
    return Math.round(255 * (linear <= .0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - .055)).toString(16).padStart(2, "0");
  }).join("").toUpperCase();
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function hexToChannels(hex: string): [number, number, number] {
  const normalized = hex.replace(/^#/, "");
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
}

function toLinear(channel: number) {
  const normalized = channel / 255;
  return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4;
}

/** sRGB HEX 转感知均匀 OKLCH，供浅/深双模式分别校准明度与文字对比度。 */
function hexToOklch(hex: string) {
  const [r, g, b] = hexToChannels(hex);
  const lr = toLinear(r), lg = toLinear(g), lb = toLinear(b);
  const l = Math.cbrt(.4122214708 * lr + .5363325363 * lg + .0514459929 * lb);
  const m = Math.cbrt(.2119034982 * lr + .6806995451 * lg + .1073969566 * lb);
  const s = Math.cbrt(.0883024619 * lr + .2817188376 * lg + .6299787005 * lb);
  const L = .2104542553 * l + .793617785 * m - .0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const B = .0259040371 * l + .7827717662 * m - .808675766 * s;
  const C = Math.hypot(A, B);
  let H = Math.atan2(B, A) * 180 / Math.PI;
  if (H < 0) H += 360;
  return { l: L, c: C, h: C < .0005 ? 0 : H };
}

function relativeLuminance(hex: string) {
  const [r, g, b] = hexToChannels(hex);
  return toLinear(r) * .2126 + toLinear(g) * .7152 + toLinear(b) * .0722;
}

/** Compare rendered sRGB, including clipped custom colors. Near the crossover
 * even the usual dark grey can miss 4.5:1, so keep pure black as a last resort. */
function contrastInk(hex: string) {
  const luminance = relativeLuminance(hex) + .05;
  if (1.05 / luminance >= 4.5) return "#FFFFFF";
  const dark = ADMIN_NEUTRAL_COLORS.light.foreground;
  return luminance / (relativeLuminance(dark) + .05) >= 4.5 ? dark : "#000000";
}

/** Keep the label readable across the entire gradient and while pressing.
 * Change lightness only when a stop would require the opposite foreground. */
function readableStop(lightness: number, chroma: number, hue: number, ink: string) {
  const white = ink === "#FFFFFF", inkY = relativeLuminance(ink) + .05;
  const readable = (color: string) => {
    const y = relativeLuminance(color) + .05;
    return (white ? inkY / y : y / inkY) >= 4.5;
  };
  const target = oklchToHex(lightness, chroma, hue);
  if (readable(target)) return target;
  let good = white ? 0 : 1, bad = lightness;
  for (let i = 0; i < 10; i++) {
    const mid = (good + bad) / 2;
    if (readable(oklchToHex(mid, chroma, hue))) good = mid;
    else bad = mid;
  }
  return oklchToHex(good, chroma, hue);
}

/** 从默认品牌色或账户自定义色派生浅/深双模式色阶，避免一套 HEX 硬套两种底色。 */
function deriveAccentScale(baseHex: string, dark: boolean) {
  const { l, c, h } = hexToOklch(baseHex);
  const achromatic = c < .025;
  if (achromatic) {
    if (dark) {
      const accent = oklchToHex(.82, c, h);
      const solid = oklchToHex(.88, c, h);
      return {
        accent,
        hover: oklchToHex(.9, c, h),
        strong: oklchToHex(.92, c, h),
        solid,
        solidHover: oklchToHex(.95, c, h),
        controlOn: solid,
        foreground: ADMIN_NEUTRAL_COLORS.light.foreground,
        solidForeground: ADMIN_NEUTRAL_COLORS.light.foreground,
        controlGlyph: ADMIN_NEUTRAL_COLORS.light.foreground,
        controlThumbOn: ADMIN_NEUTRAL_COLORS.light.foreground,
      };
    }
    const accent = oklchToHex(clamp(l, .22, .42), c, h);
    return {
      accent,
      hover: oklchToHex(Math.max(.16, clamp(l, .22, .42) - .06), c, h),
      strong: oklchToHex(Math.min(l, .26), c, h),
      solid: accent,
      solidHover: oklchToHex(Math.max(.16, clamp(l, .22, .42) - .06), c, h),
      controlOn: accent,
      foreground: "#FFFFFF",
      solidForeground: "#FFFFFF",
      controlGlyph: "#FFFFFF",
      controlThumbOn: "#FFFFFF",
    };
  }

  if (dark) {
    const accentL = clamp(Math.max(l + .14, .69), .68, .77);
    const accentC = Math.min(c, .175);
    const accent = oklchToHex(accentL, accentC, h);
    const strong = oklchToHex(clamp(Math.max(l + .22, .8), .79, .86), Math.min(c, .135), h);
    const brightYellow = h >= 62 && h <= 118 && l >= .68;
    // 深色模式下亮黄/琥珀保留通透金色（配深字），其余饱和色保持饱满中深明度（配白字不漂白）。
    const solidL = brightYellow ? clamp(l - .02, .72, .80) : clamp(l < .50 ? l + .04 : l, .50, .57);
    const solid = oklchToHex(solidL, Math.min(c, .22), h);
    const solidInk = contrastInk(solid);
    const solidHover = readableStop(brightYellow ? Math.min(.84, solidL + .04) : Math.min(.62, solidL + .045), Math.min(c, .21), h, solidInk);
    return {
      accent,
      hover: oklchToHex(Math.min(.84, accentL + .05), Math.min(c, .165), h),
      strong,
      solid,
      solidHover,
      controlOn: solid,
      foreground: contrastInk(accent),
      solidForeground: solidInk,
      controlGlyph: solidInk,
      controlThumbOn: "#FFFFFF",
    };
  }

  const warmBrightHue = h >= 65 && h <= 155;
  const brightYellow = h >= 62 && h <= 118 && l >= .68;
  const accent = l > .78 ? oklchToHex(brightYellow ? .76 : .70, c, h) : baseHex;
  const accentL = hexToOklch(accent).l;
  const strongMaxL = warmBrightHue ? .45 : .48;
  const strong = accentL > strongMaxL ? oklchToHex(strongMaxL, Math.min(c, .22), h) : accent;
  const hover = readableStop(Math.max(.28, accentL - .055), Math.min(.28, c * 1.04), h, contrastInk(accent));
  const controlOn = accentL > .72 ? oklchToHex(.64, c, h) : accent;
  const ink = contrastInk(accent);
  const controlInk = contrastInk(controlOn);
  return {
    accent,
    hover,
    strong,
    solid: accent,
    solidHover: hover,
    controlOn,
    foreground: ink,
    solidForeground: ink,
    controlGlyph: controlInk,
    controlThumbOn: "#FFFFFF",
  };
}

const ACCENT_OVERRIDE_VARS = [
  "--accent",
  "--accent-hover",
  "--accent-strong",
  "--accent-solid",
  "--accent-solid-hover",
  "--accent-solid-foreground",
  "--accent-solid-hover-foreground",
  "--accent-subtle",
  "--accent-subtle-strong",
  "--accent-border",
  "--accent-foreground",
  "--control-on",
  "--control-glyph",
  "--control-thumb-on",
  "--control-fill",
] as const;

export function getArcPalette(dark: boolean, tenantColor?: string | null) {
  const custom = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(tenantColor?.trim() ?? "");
  const base = {
    ...ADMIN_NEUTRAL_COLORS[dark ? "dark" : "light"],
    success: oklchToHex(dark ? .78 : .49, dark ? .18 : .19, 150),
    warning: oklchToHex(dark ? .83 : .58, dark ? .17 : .18, dark ? 80 : 75),
    danger: oklchToHex(dark ? .76 : .54, dark ? .2 : .21, 25),
  };
  const resolved = resolveAdminPrimaryColor(tenantColor);
  const scale = deriveAccentScale(resolved, dark);
  return {
    custom,
    primary: scale.solid,
    primaryInk: scale.solidForeground,
    primaryHover: scale.solidHover,
    link: scale.strong,
    accent: scale.accent,
    ...base,
  };
}

/** 基于逐像素采样校准的 OKLCH 通透渐变派生：
 * - 彩色主题：90deg 纯水平四段曲线（0-28% 稳住饱满原色，28-100% 平滑拉升明度并收敛饱和度），配半饱和通透描边与轻盈内高光，不叠发雾白斑。
 * - 中性主题：中心深邃、边缘微光的磨砂玻璃径向质感（深色模式翻转为珠光白微光）。 */
function deriveGradientTokens(solidHex: string, dark: boolean) {
  const { l, c, h } = hexToOklch(solidHex);
  const achromatic = c < .025;
  const foreground = contrastInk(solidHex);
  const whiteInk = foreground === "#FFFFFF";

  if (achromatic) {
    const core = oklchToHex(dark ? .97 : .15, 0, 0);
    const mid = oklchToHex(dark ? .91 : .22, 0, 0);
    const rim = oklchToHex(dark ? .82 : .35, 0, 0);
    const hoverCore = oklchToHex(dark ? 1 : .19, 0, 0);
    const hoverMid = oklchToHex(dark ? .94 : .27, 0, 0);
    const hoverRim = oklchToHex(dark ? .86 : .40, 0, 0);
    const activeCore = oklchToHex(dark ? .90 : .12, 0, 0);
    const activeRim = oklchToHex(dark ? .80 : .28, 0, 0);
    const border = oklchToHex(dark ? .78 : .26, 0, 0);
    const topRim = whiteInk ? "rgb(255 255 255 / .28)" : "rgb(255 255 255 / .56)";
    const innerRim = whiteInk ? "rgb(255 255 255 / .15)" : "rgb(255 255 255 / .34)";
    const shadowTint = dark ? "rgb(0 0 0 / .34)" : "rgb(0 0 0 / .14)";
    return {
      "--accent-gradient-surface": `radial-gradient(84% 92% at 50% 50%, ${core} 0%, ${mid} 62%, ${rim} 100%)`,
      "--accent-gradient-hover": `radial-gradient(84% 92% at 50% 50%, ${hoverCore} 0%, ${hoverMid} 62%, ${hoverRim} 100%)`,
      "--accent-gradient-active": `radial-gradient(84% 92% at 50% 50%, ${activeCore} 0%, ${activeRim} 100%)`,
      "--accent-gradient-border": border,
      "--accent-gradient-foreground": foreground,
      "--accent-gradient-hover-foreground": foreground,
      "--accent-gradient-shadow": `inset 0 1px 0.5px ${topRim}, inset 0 0 0 1px ${innerRim}, 0 1px 2px ${shadowTint}`,
      "--accent-gradient-hover-shadow": `inset 0 1px 0.5px ${topRim}, inset 0 0 0 1px ${innerRim}, 0 2px 6px -1px ${shadowTint}`,
      "--accent-gradient-control": `linear-gradient(90deg, ${core} 0%, ${mid} 55%, ${rim} 100%)`,
      "--accent-gradient-progress": `linear-gradient(90deg, ${core} 0%, ${mid} 55%, ${rim} 100%)`,
    };
  }

  // 四段非线性横扫曲线：0–28% 保持纯正饱和基色，50% +0.036L / 0.94C，75% +0.078L / 0.84C，100% +0.118L / 0.74C。
  const baseL = clamp(l, .42, .74);
  const stop = (value: number, saturation: number) => readableStop(value, saturation, h, foreground);
  const s0 = stop(baseL, c);
  const s50 = stop(clamp(baseL + .036, .45, .84), c * .94);
  const s75 = stop(clamp(baseL + .078, .49, .88), c * .84);
  const s100 = stop(clamp(baseL + .118, .53, .92), c * .74);

  const hoverBaseL = clamp(baseL + .024, .44, .77);
  const h0 = stop(hoverBaseL, Math.min(.27, c * 1.01));
  const h50 = stop(clamp(hoverBaseL + .036, .48, .86), c * .93);
  const h75 = stop(clamp(hoverBaseL + .078, .52, .90), c * .83);
  const h100 = stop(clamp(hoverBaseL + .118, .56, .94), c * .72);

  const a0 = stop(clamp(baseL - .025, .36, .70), Math.min(.27, c * 1.03));
  const a100 = stop(clamp(baseL + .085, .48, .86), c * .78);

  // 半饱和通透描边（复刻原图 y0 边线：饱和度约 0.54×，明度贴近基色，清晰而不压暗）。
  const border = oklchToHex(clamp(baseL + (dark ? .06 : .02), .34, .82), c * .54, h);
  const hoverForeground = foreground;
  const topRim = whiteInk ? "rgb(255 255 255 / .28)" : "rgb(255 255 255 / .52)";
  const hoverTopRim = whiteInk ? "rgb(255 255 255 / .36)" : "rgb(255 255 255 / .60)";
  const innerRim = whiteInk ? "rgb(255 255 255 / .15)" : "rgb(255 255 255 / .30)";
  const hoverInnerRim = whiteInk ? "rgb(255 255 255 / .22)" : "rgb(255 255 255 / .38)";

  return {
    "--accent-gradient-surface": `linear-gradient(90deg, ${s0} 0%, ${s0} 28%, ${s50} 52%, ${s75} 76%, ${s100} 100%)`,
    "--accent-gradient-hover": `linear-gradient(90deg, ${h0} 0%, ${h0} 26%, ${h50} 50%, ${h75} 75%, ${h100} 100%)`,
    "--accent-gradient-active": `linear-gradient(90deg, ${a0} 0%, ${a0} 30%, ${a100} 100%)`,
    "--accent-gradient-border": border,
    "--accent-gradient-foreground": foreground,
    "--accent-gradient-hover-foreground": hoverForeground,
    "--accent-gradient-shadow": `inset 0 1px 0.5px ${topRim}, inset 0 0 0 1px ${innerRim}, 0 1px 3px rgb(0 0 0 / ${dark ? ".30" : ".12"})`,
    "--accent-gradient-hover-shadow": `inset 0 1px 0.5px ${hoverTopRim}, inset 0 0 0 1px ${hoverInnerRim}, 0 2px 6px -1px rgb(0 0 0 / ${dark ? ".36" : ".16"})`,
    "--accent-gradient-control": `linear-gradient(90deg, ${s0} 0%, ${s0} 24%, ${s50} 52%, ${s75} 78%, ${s100} 100%)`,
    "--accent-gradient-progress": `linear-gradient(90deg, ${s0} 0%, ${s0} 22%, ${s50} 52%, ${s75} 78%, ${s100} 100%)`,
  };
}

export function applyArcThemeTokens(root: HTMLElement, dark: boolean, tenantColor?: string | null) {
  const custom = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(tenantColor?.trim() ?? "");
  root.dataset.theme = dark ? "dark" : "light";
  const statusColors = ADMIN_STATUS_COLORS[dark ? "dark" : "light"];
  for (const [tone, [ink, surface]] of Object.entries(statusColors)) {
    root.style.setProperty(`--rental-status-${tone}-ink`, ink);
    root.style.setProperty(`--rental-status-${tone}-surface`, surface);
  }
  // 兼容旧样式中的 danger 别名，统一映射到权威 error 状态色对。
  root.style.setProperty("--rental-status-danger-ink", statusColors.error[0]);
  root.style.setProperty("--rental-status-danger-surface", statusColors.error[1]);
  // Keep CSS variables, primary controls, previews and portal surfaces on the same scale.
  ACCENT_OVERRIDE_VARS.forEach(name => root.style.removeProperty(name));
  const palette = getArcPalette(dark, tenantColor);
  for (const [name, color] of Object.entries({
    "--background": palette.background, "--surface": palette.surface, "--surface-raised": palette.raised,
    "--surface-muted": palette.muted, "--foreground": palette.foreground, "--text-secondary": palette.secondary,
    "--text-muted": palette.subdued, "--border": palette.border,
    "--border-subtle": palette.subtleBorder, "--border-strong": palette.strongBorder,
    "--ux-body": palette.body, "--ux-sidebar": palette.sidebar,
    "--ux-hover": palette.hover, "--ux-selected": palette.selected, "--ux-head": palette.head,
    "--ux-blue": dark ? "#88B4FF" : "#2563EB", "--ux-blue-soft": dark ? "#233C65" : "#E7EFFF",
    "--ux-jade": dark ? "#64DFBE" : "#087762", "--ux-violet": dark ? "#BFAAFF" : "#7049CD",
    "--ux-violet-soft": dark ? "#302A4C" : "#F1EDFF", "--ux-amber": dark ? "#FFC478" : "#9B5508",
    "--ux-jade-soft": dark ? "#163F3B" : "#E2F8F0", "--ux-orange": dark ? "#FFB56F" : "#AA4A08",
    "--ux-orange-soft": dark ? "#473021" : "#FFEFDF",
  })) root.style.setProperty(name, color);
  const resolved = resolveAdminPrimaryColor(tenantColor);
  const scale = deriveAccentScale(resolved, dark);
  root.dataset.tenantAccent = custom ? "account" : "system";
  const values: Record<string, string> = {
    "--accent": scale.accent,
    "--accent-hover": scale.hover,
    "--accent-strong": scale.strong,
    "--accent-solid": scale.solid,
    "--accent-solid-hover": scale.solidHover,
    "--accent-solid-foreground": scale.solidForeground,
    "--accent-solid-hover-foreground": scale.solidForeground,
    // UIArc uses these aliases for whole options, rows and menus. Keep only the control itself colored.
    "--accent-subtle": palette.hover,
    "--accent-subtle-strong": palette.selected,
    "--accent-border": palette.strongBorder,
    "--accent-foreground": scale.foreground,
    "--control-on": scale.controlOn,
    "--control-glyph": scale.controlGlyph,
    "--control-thumb-on": scale.controlThumbOn,
    "--control-fill": scale.controlOn,
    ...deriveGradientTokens(scale.solid, dark),
  };
  Object.entries(values).forEach(([key, value]) => root.style.setProperty(key, value));
}
