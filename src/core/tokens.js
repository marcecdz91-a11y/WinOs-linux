// Tokens y medidas oficiales de diseño de WinOs-linux, extraídos de docs/design-reference.md.

import PangoCairo from 'gi://PangoCairo';

export const UUID = 'winos-linux@marcecdz91-a11y.github.io';
export const SCHEMA_ID = 'org.gnome.shell.extensions.winos-linux';

export const RADII = Object.freeze({
    sm: 8,
    md: 14,
    lg: 22,
    topbarHover: 6,
    tooltip: 8,
    menu: 10,
    menuItem: 5,
    dockPill: 16,
    dockPillMin: 10,
    card: 18,
    launcher: 18,
    controlCard: 26,
    panel: 34,
});

export const SPACING = Object.freeze({
    s1: 4,
    s2: 8,
    s3: 12,
    s4: 14,
    s5: 20,
});

export const DURATIONS = Object.freeze({
    fast: 120,
    normal: 220,
    slow: 380,
    popOpenMs: 220,
    popCloseMs: 180,
    popFrom: 0.95,
});

export const SPRINGS = Object.freeze({
    dockMagnify: Object.freeze({omega: 26, zeta: 0.9}),
    dockShift: Object.freeze({omega: 30, zeta: 0.85}),
    dockHide: Object.freeze({omega: 22, zeta: 1.0}),
    islandOpen: Object.freeze({omega: 22, zeta: 1.0}),
    islandPage: Object.freeze({omega: 19, zeta: 1.0}),
    panelOpen: Object.freeze({omega: 24, zeta: 0.72}),
    panelClose: Object.freeze({omega: 30, zeta: 1.0}),
});

export const ACCENTS = Object.freeze({
    blue: Object.freeze({hex: '#0A84FF', rgb: [10, 132, 255]}),
    ice: Object.freeze({hex: '#7ACEFF', rgb: [122, 206, 255]}),
    aurora: Object.freeze({hex: '#7EE8C8', rgb: [126, 232, 200]}),
    green: Object.freeze({hex: '#30D158', rgb: [48, 209, 88]}),
    red: Object.freeze({hex: '#FF453A', rgb: [255, 69, 58]}),
    orange: Object.freeze({hex: '#FF9F0A', rgb: [255, 159, 10]}),
    yellow: Object.freeze({hex: '#FFD60A', rgb: [255, 214, 10]}),
    purple: Object.freeze({hex: '#BF5AF2', rgb: [191, 90, 242]}),
    pink: Object.freeze({hex: '#FF375F', rgb: [255, 55, 95]}),
    teal: Object.freeze({hex: '#40C8E0', rgb: [64, 200, 224]}),
    graphite: Object.freeze({hex: '#98989D', rgb: [152, 152, 157]}),
});

const PREFERRED_FONTS = [
    'Inter',
    'Inter Display',
    'Adwaita Sans',
    'Ubuntu Sans',
    'Ubuntu',
    'Noto Sans',
    'Cantarell',
    'DejaVu Sans',
];

let cachedFontFamily = null;

/**
 * Resuelve una única familia tipográfica instalada mediante PangoCairo (equivalente a fc-list),
 * evitando advertencias de libcroco/St con listas separadas por comas.
 */
export function resolveFontFamily() {
    if (cachedFontFamily !== null)
        return cachedFontFamily;

    try {
        const fontMap = PangoCairo.FontMap.get_default();
        const installed = new Set(fontMap.list_families().map(f => f.get_name()));
        for (const candidate of PREFERRED_FONTS) {
            if (installed.has(candidate)) {
                cachedFontFamily = candidate;
                return cachedFontFamily;
            }
        }
    } catch (_e) {
        // Usar respaldo genérico de Pango.
    }

    cachedFontFamily = 'Sans';
    return cachedFontFamily;
}

export function fontFamilyCss() {
    return `font-family: "${resolveFontFamily()}";`;
}

export const TOPBAR = Object.freeze({
    baseHeight: 30,
    minHeight: 24,
    maxHeight: 48,
    leftMargin: 10,
    rightMargin: 14,
    hoverRadius: 6,
    rgb: Object.freeze([40, 48, 62]),
    topAlpha: 100 / 255,
    bottomAlpha: 80 / 255,
    bottomLineAlpha: 24 / 255,
    hoverAlpha: 46 / 255,
    textPrimaryAlpha: 240 / 255,
    textSecondaryAlpha: 190 / 255,
});

export const MENU = Object.freeze({
    minWidth: 210,
    itemHeight: 24,
    sepHeight: 9,
    padX: 14,
    padY: 6,
    radius: 10,
    itemHoverRadius: 5,
    rimSoft: 0.35,
});

export const DOCK = Object.freeze({
    baseSize: 48,
    minSize: 28,
    maxSize: 88,
    maxScale: 1.75,
    minScale: 1.0,
    maxScaleLimit: 2.2,
    influenceRadiusFactor: 2.2,
    smoothTau: 0.014,
    padX: SPACING.s3,
    padY: SPACING.s2,
    gap: SPACING.s2,
    groupGap: SPACING.s4,
    bottomMargin: SPACING.s2,
    sepInsetY: 14,
    dotSize: 4,
    dotBottomOffset: 6,
    tooltipHeight: 24,
    tooltipPadX: 10,
    tooltipGapY: 12,
    autoHideEdgePx: 3,
    autoHideDelayMs: 150,
    autoHideLeaveGraceMs: 400,
    hideExtraPx: 14,
    rgb: Object.freeze([40, 48, 62]),
    blurAlpha: 56 / 255,
    solidAlpha: 70 / 255,
    sheenTopAlpha: 38 / 255,
    sheenBottomAlpha: 8 / 255,
    rimTopAlpha: 96 / 255,
    rimBottomAlpha: 28 / 255,
    sepAlpha: 90 / 255,
    dotAlpha: 220 / 255,
    tooltipRgb: Object.freeze([28, 28, 32]),
    tooltipAlpha: 190 / 255,
});

export const ISLAND = Object.freeze({
    idleHeight: 20,
    idleDotWidth: 20,
    idleCompactMinWidth: 132,
    idleCompactMaxWidth: 210,
    expandedWidth: 420,
    notifWidth: 440,
    powerWidth: 280,
    powerHeight: 48,
    copyWidth: 340,
    copyHeight: 48,
    volumeWidth: 290,
    volumeHeight: 48,
    panelRadius: 34,
    cardInset: 16,
    cardRadius: 18,
    popInset: 16,
    popWell: 32,
    popGap: 10,
    rimSoft: 0.35,
    powerTimeoutMs: 3000,
    lowBatteryTimeoutMs: 4000,
    critBatteryTimeoutMs: 6000,
    volumeTimeoutMs: 2200,
    copyTimeoutMs: 2200,
    notifTimeoutMs: 5500,
});

export const CONTROL_CENTER = Object.freeze({
    cols: 2,
    unit: 64,
    gap: 12,
    width: 304,
    tileHeight: 58,
    tileRadius: 29,
    cardRadius: 28,
    sliderHeight: 68,
    mediaHeight: 74,
    editChipWidth: 164,
    editChipHeight: 32,
    marginTop: 10,
    marginRight: 14,
    rimSoft: 0.44,
});

export const WIDGETS = Object.freeze({
    small: 136,
    wide: 286,
    gap: 14,
    step: 75,
    radius: 18,
    panelRadius: 28,
    pad: 14,
    marginTop: 14,
    marginSide: 20,
    rimSoft: 0.42,
});

export const CALENDAR = Object.freeze({
    width: 280,
    radius: 22,
    marginTop: 8,
    marginRight: 12,
    rimSoft: 0.42,
});

export const GLASS_SURFACES = Object.freeze({
    dock: Object.freeze({
        clearBlurRgb: [52, 62, 78],
        clearBlurAlpha: 0.16,
        clearFallbackAlpha: 0.36,
        defaultBlurRgb: [30, 34, 44],
        defaultBlurAlpha: 0.48,
        defaultFallbackAlpha: 0.72,
    }),
    menu: Object.freeze({
        clearBlurRgb: [28, 34, 46],
        clearBlurAlpha: 0.34,
        clearFallbackAlpha: 0.78,
        defaultBlurRgb: [28, 30, 36],
        defaultBlurAlpha: 0.72,
        defaultFallbackAlpha: 0.90,
    }),
    launcher: Object.freeze({
        clearBlurRgb: [32, 38, 50],
        clearBlurAlpha: 0.22,
        clearFallbackAlpha: 0.74,
        defaultBlurRgb: [28, 30, 38],
        defaultBlurAlpha: 0.68,
        defaultFallbackAlpha: 0.90,
    }),
    island: Object.freeze({
        clearBlurRgb: [22, 26, 36],
        clearBlurAlpha: 0.20,
        clearFallbackAlpha: 0.80,
        defaultBlurRgb: [14, 16, 22],
        defaultBlurAlpha: 0.66,
        defaultFallbackAlpha: 0.92,
    }),
    controlCenter: Object.freeze({
        clearBlurRgb: [28, 34, 46],
        clearBlurAlpha: 0.14,
        clearFallbackAlpha: 0.78,
        defaultBlurRgb: [26, 28, 34],
        defaultBlurAlpha: 0.54,
        defaultFallbackAlpha: 0.90,
    }),
    calendar: Object.freeze({
        clearBlurRgb: [28, 34, 46],
        clearBlurAlpha: 0.16,
        clearFallbackAlpha: 0.78,
        defaultBlurRgb: [26, 28, 34],
        defaultBlurAlpha: 0.56,
        defaultFallbackAlpha: 0.90,
    }),
    widget: Object.freeze({
        clearBlurRgb: [16, 20, 28],
        clearBlurAlpha: 0.18,
        clearFallbackAlpha: 0.66,
        defaultBlurRgb: [18, 20, 26],
        defaultBlurAlpha: 0.66,
        defaultFallbackAlpha: 0.88,
    }),
});

export const GLASS_RIM = Object.freeze({
    soft: 0.35,
    angle: Object.freeze([0, 30, 60, 90]),
    darkTurn: Object.freeze([1.0, 0.40, 0.16, 0.0]),
    lightTurn: Object.freeze([1.0, 0.50, 0.17, 0.04]),
    lightLine: Object.freeze([0.19, 0.13, 0.50, 0.66]),
    darkDepth: Object.freeze([0.5, 1.5, 2.5, 3.5, 5.5, 7.5, 9.5, 12, 18]),
    darkWhite: Object.freeze([0.65, 0.47, 0.32, 0.12, 0.085, 0.048, 0.035, 0.02, 0]),
    darkPer: 3.42,
    lightDepth: Object.freeze([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 7.5, 9.5, 13.5, 20, 30]),
    lightWhite: Object.freeze([0.97, 0.78, 0.36, 0.19, 0.18, 0.145, 0.11, 0.075, 0.035, 0.015, 0]),
    lightPer: 3.14,
});

export function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function rgba(rgb, alpha) {
    const a = clamp(alpha, 0, 1).toFixed(3);
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

export function computeDockPillHeight(iconSize) {
    return Math.round(iconSize + 2 * DOCK.padY);
}

export function computeDockPillRadius(pillHeight, preferredRadius = null) {
    if (typeof preferredRadius === 'number' && preferredRadius >= 0)
        return Math.min(preferredRadius, Math.floor(pillHeight / 2));
    return Math.max(RADII.dockPillMin, Math.round(pillHeight / 4));
}

export function resolveAccentRgb(styleName) {
    switch (styleName) {
    case 'aurora':
        return ACCENTS.aurora.rgb;
    case 'graphite':
        return ACCENTS.graphite.rgb;
    case 'auto':
        return ACCENTS.blue.rgb;
    case 'ice':
    default:
        return ACCENTS.ice.rgb;
    }
}
