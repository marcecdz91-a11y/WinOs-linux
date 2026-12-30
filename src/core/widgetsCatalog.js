// Catálogo compartido y persistencia pura de Widgets de escritorio WinOs-linux (Fase 3).
// Sin dependencias de St/Clutter/Shell para importarse tanto desde widgets.js como desde prefs.js.

export const WIDGET_SIZES = Object.freeze({
    0: Object.freeze({code: 0, label: '1×1', name: 'Pequeño', width: 136, height: 136}),
    1: Object.freeze({code: 1, label: '2×1', name: 'Mediano', width: 286, height: 136}),
    2: Object.freeze({code: 2, label: '2×2', name: 'Grande', width: 286, height: 286}),
});

export const WIDGET_CATALOG = Object.freeze([
    Object.freeze({
        type: 'clock',
        title: 'Reloj 60 marcas',
        description: 'Reloj digital estilo Apple con 60 marcas perimetrales de segundos.',
        icon: 'preferences-system-time-symbolic',
        sizes: Object.freeze([0, 1, 2]),
        defaultSize: 0,
    }),
    Object.freeze({
        type: 'calendar',
        title: 'Calendario',
        description: 'Vista compacta del mes actual en español con el día resaltado.',
        icon: 'x-office-calendar-symbolic',
        sizes: Object.freeze([0, 1, 2]),
        defaultSize: 0,
    }),
    Object.freeze({
        type: 'weather',
        title: 'Tiempo',
        description: 'Temperatura actual, lluvia y pronóstico horario y diario (Open-Meteo).',
        icon: 'weather-clear-symbolic',
        sizes: Object.freeze([0, 1, 2]),
        defaultSize: 1,
    }),
    Object.freeze({
        type: 'system',
        title: 'Sistema y batería',
        description: 'Anillos en vivo de CPU, memoria RAM y nivel de batería local.',
        icon: 'utilities-system-monitor-symbolic',
        sizes: Object.freeze([0, 1, 2]),
        defaultSize: 1,
    }),
    Object.freeze({
        type: 'note',
        title: 'Nota rápida',
        description: 'Anotación editable guardada en local en GSettings, sin telemetría.',
        icon: 'document-edit-symbolic',
        sizes: Object.freeze([0, 1, 2]),
        defaultSize: 1,
    }),
    Object.freeze({
        type: 'media',
        title: 'Multimedia',
        description: 'Pista en reproducción y controles MPRIS2 con carátula local.',
        icon: 'audio-x-generic-symbolic',
        sizes: Object.freeze([0, 1, 2]),
        defaultSize: 1,
    }),
]);

export const WIDGET_BY_TYPE = Object.freeze(
    Object.fromEntries(WIDGET_CATALOG.map(w => [w.type, w]))
);

export function widgetDimensions(sizeCode) {
    const spec = WIDGET_SIZES[sizeCode] ?? WIDGET_SIZES[0];
    return {width: spec.width, height: spec.height};
}

/**
 * Conjunto inicial por defecto: alineación exacta 136 + 14 + 136 = 286 en la esquina superior izquierda
 * (Calendario 1×1 + Reloj 60 marcas 1×1 arriba, Monitor de sistema/batería 2×1 debajo).
 */
export function buildDefaultWidgetsLayout() {
    return [
        {id: 'w-cal-1', type: 'calendar', size: 0, x: 20, y: 44},
        {id: 'w-clk-1', type: 'clock', size: 0, x: 170, y: 44},
        {id: 'w-sys-1', type: 'system', size: 1, x: 20, y: 194},
    ];
}

export function parseWidgetsLayout(jsonStr) {
    if (typeof jsonStr !== 'string' || jsonStr.trim().length === 0)
        return buildDefaultWidgetsLayout();

    try {
        const parsed = JSON.parse(jsonStr);
        if (!Array.isArray(parsed))
            return buildDefaultWidgetsLayout();

        const clean = [];
        const seenIds = new Set();
        for (const item of parsed) {
            if (!item || typeof item !== 'object')
                continue;
            const type = typeof item.type === 'string' ? item.type : '';
            if (!Object.prototype.hasOwnProperty.call(WIDGET_BY_TYPE, type))
                continue;
            let id = typeof item.id === 'string' && item.id.trim().length > 0
                ? item.id.trim()
                : `w-${type}-${clean.length + 1}`;
            while (seenIds.has(id))
                id = `${id}x`;
            seenIds.add(id);

            const allowedSizes = WIDGET_BY_TYPE[type].sizes;
            const rawSize = Number.isFinite(item.size) ? Math.round(item.size) : WIDGET_BY_TYPE[type].defaultSize;
            const size = allowedSizes.includes(rawSize) ? rawSize : WIDGET_BY_TYPE[type].defaultSize;
            const x = Number.isFinite(item.x) ? Math.round(item.x) : 20;
            const y = Number.isFinite(item.y) ? Math.round(item.y) : 44;

            clean.push({id, type, size, x, y});
        }
        return clean;
    } catch (_e) {
        return buildDefaultWidgetsLayout();
    }
}

export function serializeWidgetsLayout(list) {
    const safe = Array.isArray(list)
        ? list.map(w => ({
            id: String(w.id),
            type: String(w.type),
            size: Number(w.size) || 0,
            x: Math.round(Number(w.x) || 20),
            y: Math.round(Number(w.y) || 44),
        }))
        : [];
    return JSON.stringify(safe);
}

export function nextWidgetId(type, existing) {
    const used = new Set((existing ?? []).map(w => w.id));
    for (let i = 1; i < 999; i++) {
        const candidate = `w-${type}-${i}`;
        if (!used.has(candidate))
            return candidate;
    }
    return `w-${type}-${Date.now()}`;
}
