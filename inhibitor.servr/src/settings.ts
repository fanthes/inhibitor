/** Shared settings schema: gameplay, graphics and crosshair. */

export interface CrosshairSettings {
  /** centre dot */
  dot: boolean;
  /** middle gap in pixels (SS / "middle apart") */
  gap: number;
  /** bar thickness */
  thickness: number;
  /** bar length */
  length: number;
  /** bar colour */
  color: string;
  /** black outline behind the bars for readability */
  outline: boolean;
  /** T style: hides the top bar */
  tStyle: boolean;
  /** dynamic spread (bars open up when moving / shooting) */
  dynamic: boolean;
}

export type GraphicsPreset = "low" | "medium" | "high" | "ultra";

export interface Settings {
  // gameplay
  sensitivity: number;
  volume: number;
  difficulty: number;
  fov: number;
  invertY: boolean;
  // graphics
  graphics: GraphicsPreset;
  bloom: boolean;
  shadows: boolean;
  shadowQuality: "low" | "high";
  renderScale: number;
  brightness: number;
  // crosshair
  crosshair: CrosshairSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 1,
  volume: 0.55,
  difficulty: 0.85,
  fov: 82,
  invertY: false,
  graphics: "high",
  bloom: false,
  shadows: true,
  shadowQuality: "high",
  renderScale: 1,
  brightness: 1.1,
  crosshair: {
    dot: true,
    gap: 5,
    thickness: 2.4,
    length: 9,
    color: "#3dff6a",
    outline: true,
    tStyle: false,
    dynamic: true,
  },
};

/** quick presets: they fill the fine-grained graphics fields below */
export const GRAPHICS_PRESETS: Record<
  GraphicsPreset,
  { shadows: boolean; shadowQuality: "low" | "high"; renderScale: number; brightness: number; bloom: boolean; labelKey: string }
> = {
  low: { shadows: false, shadowQuality: "low", renderScale: 0.75, brightness: 1.0, bloom: false, labelKey: "menu.qualLow" },
  medium: { shadows: true, shadowQuality: "low", renderScale: 0.9, brightness: 1.05, bloom: false, labelKey: "menu.qualMedium" },
  high: { shadows: true, shadowQuality: "high", renderScale: 1.0, brightness: 1.1, bloom: false, labelKey: "menu.qualHigh" },
  ultra: { shadows: true, shadowQuality: "high", renderScale: 1.25, brightness: 1.15, bloom: true, labelKey: "menu.qualUltra" },
};

export function applyPreset(s: Settings, preset: GraphicsPreset): Settings {
  const p = GRAPHICS_PRESETS[preset];
  return {
    ...s,
    graphics: preset,
    shadows: p.shadows,
    shadowQuality: p.shadowQuality,
    renderScale: p.renderScale,
    brightness: p.brightness,
    bloom: p.bloom,
  };
}

export const CROSSHAIR_COLORS = ["#3dff6a", "#43d9ff", "#ffffff", "#ffd23d", "#ff4d6d", "#c77dff"];

const STORAGE_KEY = "inhibitor.settings.v1";

const num = (v: unknown, def: number, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], def: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : def;

/**
 * Every value read back from storage is validated and clamped. A stale or
 * corrupted settings blob can therefore never push the renderer into a broken
 * state (this was one of the causes of a black screen on launch).
 */
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, crosshair: { ...DEFAULT_SETTINGS.crosshair } };
    const p = JSON.parse(raw) as Partial<Settings> & { crosshair?: Partial<CrosshairSettings> };
    const c: Partial<CrosshairSettings> = p.crosshair ?? {};
    return {
      sensitivity: num(p.sensitivity, DEFAULT_SETTINGS.sensitivity, 0.05, 10),
      volume: num(p.volume, DEFAULT_SETTINGS.volume, 0, 1),
      difficulty: num(p.difficulty, DEFAULT_SETTINGS.difficulty, 0.3, 1.4),
      fov: num(p.fov, DEFAULT_SETTINGS.fov, 60, 120),
      invertY: bool(p.invertY, DEFAULT_SETTINGS.invertY),
      graphics: oneOf(p.graphics, ["low", "medium", "high", "ultra"] as const, DEFAULT_SETTINGS.graphics),
      bloom: bool(p.bloom, DEFAULT_SETTINGS.bloom),
      shadows: bool(p.shadows, DEFAULT_SETTINGS.shadows),
      shadowQuality: oneOf(p.shadowQuality, ["low", "high"] as const, DEFAULT_SETTINGS.shadowQuality),
      renderScale: num(p.renderScale, DEFAULT_SETTINGS.renderScale, 0.5, 2),
      brightness: num(p.brightness, DEFAULT_SETTINGS.brightness, 0.5, 2.2),
      crosshair: {
        dot: bool(c.dot, DEFAULT_SETTINGS.crosshair.dot),
        gap: num(c.gap, DEFAULT_SETTINGS.crosshair.gap, 0, 30),
        thickness: num(c.thickness, DEFAULT_SETTINGS.crosshair.thickness, 0.5, 8),
        length: num(c.length, DEFAULT_SETTINGS.crosshair.length, 0, 30),
        color: typeof c.color === "string" && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : DEFAULT_SETTINGS.crosshair.color,
        outline: bool(c.outline, DEFAULT_SETTINGS.crosshair.outline),
        tStyle: bool(c.tStyle, DEFAULT_SETTINGS.crosshair.tStyle),
        dynamic: bool(c.dynamic, DEFAULT_SETTINGS.crosshair.dynamic),
      },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, crosshair: { ...DEFAULT_SETTINGS.crosshair } };
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* storage disabled — ignore */
  }
}
