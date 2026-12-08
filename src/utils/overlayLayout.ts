import type {
  OverlayConfig,
  OverlayLayoutMode,
  OverlaySizeConstraints,
  OverlaySkinMod,
} from '../types';

export const GLOBAL_OVERLAY_DEFAULTS: Record<OverlayLayoutMode, { width: number; height: number }> = {
  vertical: { width: 480, height: 320 },
  horizontal: { width: 600, height: 240 },
};

export const GLOBAL_OVERLAY_LIMITS: Record<OverlayLayoutMode, OverlaySizeConstraints> = {
  vertical: {
    minWidth: 340,
    maxWidth: 760,
    minHeight: 220,
    maxHeight: 640,
  },
  horizontal: {
    minWidth: 460,
    maxWidth: 960,
    minHeight: 160,
    maxHeight: 420,
  },
};

export const OVERLAY_PADDING_LIMITS = { min: 12, max: 32, defaultPx: 20 };
export const OVERLAY_QUEUE_RATIO_LIMITS = { min: 0.25, max: 0.55, defaultRatio: 0.4 };

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function clampFloat(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Number(value.toFixed(2))));
}

export function getEffectiveOverlayLimits(
  mode: OverlayLayoutMode,
  activeMod?: OverlaySkinMod,
): OverlaySizeConstraints {
  const globalLimits = GLOBAL_OVERLAY_LIMITS[mode];
  const modLimits = activeMod?.layout?.limits?.[mode];
  if (!modLimits) return { ...globalLimits };

  const minWidth = clampInt(
    typeof modLimits.minWidth === 'number' ? modLimits.minWidth : globalLimits.minWidth,
    globalLimits.minWidth,
    globalLimits.maxWidth,
  );
  const maxWidth = clampInt(
    typeof modLimits.maxWidth === 'number' ? modLimits.maxWidth : globalLimits.maxWidth,
    minWidth,
    globalLimits.maxWidth,
  );
  const minHeight = clampInt(
    typeof modLimits.minHeight === 'number' ? modLimits.minHeight : globalLimits.minHeight,
    globalLimits.minHeight,
    globalLimits.maxHeight,
  );
  const maxHeight = clampInt(
    typeof modLimits.maxHeight === 'number' ? modLimits.maxHeight : globalLimits.maxHeight,
    minHeight,
    globalLimits.maxHeight,
  );

  return { minWidth, maxWidth, minHeight, maxHeight };
}

export function getPresetOverlayDimensions(
  mode: OverlayLayoutMode,
  activeMod?: OverlaySkinMod,
): { width: number; height: number } {
  const limits = getEffectiveOverlayLimits(mode, activeMod);
  const fallback = GLOBAL_OVERLAY_DEFAULTS[mode];
  const modPreset = activeMod?.layout?.[mode];

  return {
    width: clampInt(
      typeof modPreset?.width === 'number' ? modPreset.width : fallback.width,
      limits.minWidth,
      limits.maxWidth,
    ),
    height: clampInt(
      typeof modPreset?.height === 'number' ? modPreset.height : fallback.height,
      limits.minHeight,
      limits.maxHeight,
    ),
  };
}

export interface ResolvedOverlayLayout {
  mode: OverlayLayoutMode;
  width: number;
  height: number;
  presetWidth: number;
  presetHeight: number;
  limits: OverlaySizeConstraints;
  allowCustomSize: boolean;
  isCustomSize: boolean;
  paddingPx: number;
  queueRatio: number;
}

export function resolveOverlayLayout(
  overlay: Partial<OverlayConfig> | undefined,
  activeMod?: OverlaySkinMod,
  overrides?: {
    layoutMode?: OverlayLayoutMode;
    width?: number;
    height?: number;
  },
): ResolvedOverlayLayout {
  const rawMode =
    overrides?.layoutMode ||
    overlay?.layoutMode ||
    activeMod?.layout?.defaultMode ||
    'vertical';
  const mode: OverlayLayoutMode = rawMode === 'horizontal' ? 'horizontal' : 'vertical';
  const limits = getEffectiveOverlayLimits(mode, activeMod);
  const preset = getPresetOverlayDimensions(mode, activeMod);
  const allowCustomSize = activeMod?.layout?.allowCustomSize !== false;

  const hasUrlSize =
    allowCustomSize &&
    (typeof overrides?.width === 'number' || typeof overrides?.height === 'number');
  const useCustom = allowCustomSize && (hasUrlSize || Boolean(overlay?.customSizeEnabled));

  const targetWidth = hasUrlSize && typeof overrides?.width === 'number'
    ? overrides.width
    : useCustom && typeof overlay?.customWidth === 'number'
      ? overlay.customWidth
      : preset.width;

  const targetHeight = hasUrlSize && typeof overrides?.height === 'number'
    ? overrides.height
    : useCustom && typeof overlay?.customHeight === 'number'
      ? overlay.customHeight
      : preset.height;

  const width = clampInt(targetWidth, limits.minWidth, limits.maxWidth);
  const height = clampInt(targetHeight, limits.minHeight, limits.maxHeight);

  const paddingPx = clampInt(
    typeof activeMod?.layout?.paddingPx === 'number'
      ? activeMod.layout.paddingPx
      : OVERLAY_PADDING_LIMITS.defaultPx,
    OVERLAY_PADDING_LIMITS.min,
    OVERLAY_PADDING_LIMITS.max,
  );

  const queueRatio = clampFloat(
    typeof activeMod?.layout?.queueRatio === 'number'
      ? activeMod.layout.queueRatio
      : OVERLAY_QUEUE_RATIO_LIMITS.defaultRatio,
    OVERLAY_QUEUE_RATIO_LIMITS.min,
    OVERLAY_QUEUE_RATIO_LIMITS.max,
  );

  return {
    mode,
    width,
    height,
    presetWidth: preset.width,
    presetHeight: preset.height,
    limits,
    allowCustomSize,
    isCustomSize: useCustom && (width !== preset.width || height !== preset.height),
    paddingPx,
    queueRatio,
  };
}
