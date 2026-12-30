// Motor de Widgets compactos de escritorio Liquid Glass de WinOs-linux (Fase 3).
// - Vive en Main.layoutManager._backgroundGroup (debajo de todas las ventanas normales,
//   sin robar foco ni bloquear apps y 100 % reversible en disable()).
// - Cuadrícula exacta de docs/design-reference.md: 1×1 (136×136), 2×1 (286×136), 2×2 (286×286),
//   Gap = 14 px, Step = 75 px, Radius = 18 px, RoundedBlurBackdrop + GlassRimOverlay.
// - Suite: Reloj Apple 60 marcas, Calendario compacto, Monitor de sistema / Batería,
//   Nota rápida local editable y Multimedia MPRIS2 compartido.
// - Modo «Editar widgets» con arrastre con snap suave a cuadrícula, cambio de tamaño,
//   eliminación (−), galería compacta Liquid Glass y cierre con Listo / Escape.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    RoundedBlurBackdrop,
    attachGlassRim,
    buildGlassSurfaceStyle,
} from '../core/glass.js';
import {
    TOPBAR,
    WIDGETS,
    clamp,
    fontFamilyCss,
} from '../core/tokens.js';
import {
    WIDGET_BY_TYPE,
    WIDGET_CATALOG,
    WIDGET_SIZES,
    buildDefaultWidgetsLayout,
    nextWidgetId,
    parseWidgetsLayout,
    serializeWidgetsLayout,
    widgetDimensions,
} from '../core/widgetsCatalog.js';
import {AppleClockCanvas} from './widgets/clockWidget.js';
import {WeatherWidgetCanvas} from './widgets/weatherWidget.js';
import {CalendarWidgetCanvas, SystemWidgetCanvas} from './widgets/widgetDrawers.js';

const UPOWER_BUS = 'org.freedesktop.UPower';
const UPOWER_DISPLAY_PATH = '/org/freedesktop/UPower/devices/DisplayDevice';
const UPOWER_DEVICE_IFACE = 'org.freedesktop.UPower.Device';

const UPOWER_STATE_CHARGING = 1;
const UPOWER_STATE_FULLY_CHARGED = 4;
const UPOWER_STATE_PENDING_CHARGE = 5;

function unpackVariant(value) {
    if (value === null || value === undefined)
        return null;
    if (typeof value.recursiveUnpack === 'function')
        return value.recursiveUnpack();
    if (typeof value.deepUnpack === 'function')
        return value.deepUnpack();
    return value;
}

function readLocalSystemStats(prevCpu) {
    let cpuPct = 0;
    let nextCpu = prevCpu;
    try {
        const [ok, bytes] = GLib.file_get_contents('/proc/stat');
        if (ok) {
            const line = new TextDecoder().decode(bytes).split('\n')[0] || '';
            const nums = line.trim().split(/\s+/).slice(1).map(Number);
            if (nums.length >= 4) {
                const idle = (nums[3] || 0) + (nums[4] || 0);
                const total = nums.reduce((acc, v) => acc + (Number.isFinite(v) ? v : 0), 0);
                if (prevCpu && total > prevCpu.total) {
                    const dTotal = total - prevCpu.total;
                    const dIdle = idle - prevCpu.idle;
                    cpuPct = clamp(Math.round(((dTotal - dIdle) / dTotal) * 100), 0, 100);
                }
                nextCpu = {idle, total};
            }
        }
    } catch (_e) {
        // Ignorar.
    }

    let ramPct = 0;
    let ramDetail = '';
    try {
        const [ok, bytes] = GLib.file_get_contents('/proc/meminfo');
        if (ok) {
            const text = new TextDecoder().decode(bytes);
            const getKb = key => {
                const m = text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
                return m ? Number(m[1]) : 0;
            };
            const totalKb = getKb('MemTotal');
            const availKb = getKb('MemAvailable') || getKb('MemFree');
            if (totalKb > 0) {
                const usedKb = Math.max(0, totalKb - availKb);
                ramPct = clamp(Math.round((usedKb / totalKb) * 100), 0, 100);
                const usedGib = (usedKb / (1024 * 1024)).toFixed(1);
                const totalGib = (totalKb / (1024 * 1024)).toFixed(1);
                ramDetail = `${usedGib} / ${totalGib} GiB`;
            }
        }
    } catch (_e) {
        // Ignorar.
    }

    let uptimeLabel = '';
    try {
        const [ok, bytes] = GLib.file_get_contents('/proc/uptime');
        if (ok) {
            const sec = Math.floor(Number(new TextDecoder().decode(bytes).trim().split(/\s+/)[0]) || 0);
            const days = Math.floor(sec / 86400);
            const hrs = Math.floor((sec % 86400) / 3600);
            const mins = Math.floor((sec % 3600) / 60);
            uptimeLabel = days > 0 ? `${days} d ${hrs} h ${mins} min` : `${hrs} h ${mins} min`;
        }
    } catch (_e) {
        // Ignorar.
    }

    return {cpuPct, ramPct, ramDetail, uptimeLabel, nextCpu};
}

export class WinOsDesktopWidgets {
    constructor(extension, settings, mpris, weatherService, callbacks, logDebug) {
        this._extension = extension;
        this._settings = settings;
        this._mpris = mpris;
        this._weather = weatherService;
        this._callbacks = callbacks ?? {};
        this._logDebug = logDebug ?? (() => {});

        this._enabled = false;
        this._editMode = false;
        this._galleryOpen = false;
        this._cancellable = null;
        this._signals = [];

        // GSettings de sistema para formato horario 'auto'
        this._interfaceSettings = null;
        this._interfaceSignalId = 0;

        // Datos locales compartidos entre widgets
        this._layoutItems = [];
        this._prevCpu = null;
        this._sysStats = {
            cpuPct: 0,
            ramPct: 0,
            ramDetail: '',
            uptimeLabel: '',
            batPresent: false,
            batPct: 100,
            batCharging: false,
        };
        this._upowerProxy = null;
        this._upowerChangedId = 0;

        this._unsubMpris = null;
        this._mediaSnap = null;
        this._unsubWeather = null;
        this._weatherSnap = null;

        // Temporizadores ligeros (pausados cuando pantalla bloqueada / ocultos)
        this._clockTimerId = 0;
        this._statsTimerId = 0;
        this._lastDayKey = '';

        // Capas y actores
        this._layer = null;
        this._layerParent = null;
        this._widgetActors = new Map(); // id -> {item, container, blurBackdrop, surface, rim, kind, canvas, mediaRefs, noteLabel, editChrome}

        // Modo edición: backdrop, barra flotante, galería y editor inline de nota
        this._editBackdrop = null;
        this._editToolbarHost = null;
        this._editToolbarBlur = null;
        this._editHideBtn = null;
        this._galleryHost = null;
        this._galleryBlur = null;
        this._noteEditorBackdrop = null;
        this._noteEditorHost = null;
        this._noteEditorBlur = null;
        this._noteEditorEntry = null;

        // Estado de arrastre en modo edición
        this._dragging = null;
        this._stageMotionId = 0;
        this._stageReleaseId = 0;
    }

    get isEditing() {
        return this._editMode;
    }

    get isHidden() {
        return this._settings?.get_boolean('widgets-hidden') ?? false;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;
        this._cancellable = new Gio.Cancellable();

        this._buildDesktopLayer();
        this._initInterfaceClockFormat();
        this._initUPower();
        this._initMpris();
        this._initWeather();
        this._connectShellSignals();

        this.applySettings();
        this._logDebug('Motor de Widgets de escritorio WinOs habilitado.');
    }

    _buildDesktopLayer() {
        this._layer = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            can_focus: false,
            clip_to_allocation: false,
            style_class: 'winos-widgets-layer',
        });
        this._signals.push({
            obj: this._layer,
            id: this._layer.connect('destroy', () => {
                this._enabled = false;
                this._layer = null;
                this._layerParent = null;
                this._widgetActors.clear();
            }),
        });

        this._attachLayerToDesktop();
    }

    _attachLayerToDesktop() {
        if (!this._layer)
            return;
        const targetParent = Main.layoutManager?._backgroundGroup ?? global.window_group;
        if (!targetParent)
            return;
        const curParent = this._layer.get_parent();
        if (curParent === targetParent)
            return;
        if (curParent)
            curParent.remove_child(this._layer);
        targetParent.add_child(this._layer);
        this._layerParent = targetParent;
    }

    _resolveWallpaperActor() {
        try {
            const primaryIdx = Main.layoutManager?.primaryIndex ?? 0;
            const bgMgr = Main.layoutManager?._bgManagers?.[primaryIdx];
            if (bgMgr?.backgroundActor)
                return bgMgr.backgroundActor;
            const bgGroup = Main.layoutManager?._backgroundGroup;
            if (bgGroup) {
                for (const child of bgGroup.get_children()) {
                    if (child !== this._layer)
                        return child;
                }
            }
        } catch (_e) {
            // Caer sin blur si no se puede resolver el actor del fondo.
        }
        return null;
    }

    _initInterfaceClockFormat() {
        try {
            const src = Gio.SettingsSchemaSource.get_default();
            if (!src || !src.lookup('org.gnome.desktop.interface', true))
                return;
            this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
            this._interfaceSignalId = this._interfaceSettings.connect('changed::clock-format', () => {
                this._refreshClockCanvases();
            });
        } catch (_e) {
            this._interfaceSettings = null;
        }
    }

    _use24HourFormat() {
        const pref = this._settings?.get_string('widget-clock-24h') || 'auto';
        if (pref === '24h')
            return true;
        if (pref === '12h')
            return false;
        try {
            if (this._interfaceSettings)
                return this._interfaceSettings.get_string('clock-format') !== '12h';
        } catch (_e) {
            // Por defecto 24 h.
        }
        return true;
    }

    _initUPower() {
        Gio.DBusProxy.new(
            Gio.DBus.system,
            Gio.DBusProxyFlags.NONE,
            null,
            UPOWER_BUS,
            UPOWER_DISPLAY_PATH,
            UPOWER_DEVICE_IFACE,
            this._cancellable,
            (_src, res) => {
                if (!this._enabled)
                    return;
                try {
                    this._upowerProxy = Gio.DBusProxy.new_finish(res);
                    this._upowerChangedId = this._upowerProxy.connect('g-properties-changed', () => {
                        this._readBattery();
                    });
                    this._readBattery();
                } catch (_e) {
                    this._upowerProxy = null;
                }
            }
        );
    }

    _readBattery() {
        if (!this._upowerProxy || !this._enabled)
            return;
        const present = Boolean(unpackVariant(this._upowerProxy.get_cached_property('IsPresent')));
        const rawPct = unpackVariant(this._upowerProxy.get_cached_property('Percentage'));
        const state = Number(unpackVariant(this._upowerProxy.get_cached_property('State')) ?? 0);
        const pct = typeof rawPct === 'number' && Number.isFinite(rawPct) ? Math.round(rawPct) : 100;
        const charging = state === UPOWER_STATE_CHARGING ||
            state === UPOWER_STATE_FULLY_CHARGED ||
            state === UPOWER_STATE_PENDING_CHARGE;
        this._sysStats = {
            ...this._sysStats,
            batPresent: present,
            batPct: pct,
            batCharging: charging,
        };
        this._refreshSystemCanvases();
    }

    _initMpris() {
        if (!this._mpris)
            return;
        this._unsubMpris = this._mpris.subscribe(snap => {
            this._mediaSnap = snap;
            this._refreshMediaWidgets();
        });
        this._mediaSnap = this._mpris.getActivePlayer();
    }

    _initWeather() {
        if (!this._weather)
            return;
        this._unsubWeather = this._weather.subscribe(snap => {
            this._weatherSnap = snap;
            this._refreshWeatherCanvases();
        });
        this._weatherSnap = this._weather.getSnapshot();
    }

    _connectShellSignals() {
        this._signals.push({
            obj: Main.layoutManager,
            id: Main.layoutManager.connect('monitors-changed', () => {
                this._syncAllGeometry();
            }),
        });
        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('showing', () => {
                if (this._editMode)
                    this.exitEditMode();
                this._closeNoteEditor();
                this._syncTimers();
            }),
        });
        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('hiding', () => {
                this._syncTimers();
            }),
        });
        if (Main.screenShield) {
            this._signals.push({
                obj: Main.screenShield,
                id: Main.screenShield.connect('locked-changed', () => {
                    this._syncTimers();
                }),
            });
        }
    }

    // ---------- Persistencia y helpers de cuadrícula ----------

    _loadLayout() {
        if (!this._settings)
            return buildDefaultWidgetsLayout();
        const raw = this._settings.get_string('widgets-layout');
        const list = parseWidgetsLayout(raw);
        if (!raw || raw.trim().length === 0)
            this._settings.set_string('widgets-layout', serializeWidgetsLayout(list));
        return list;
    }

    _saveLayout(list) {
        this._layoutItems = list;
        if (this._settings)
            this._settings.set_string('widgets-layout', serializeWidgetsLayout(list));
    }

    _getWorkBounds() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return {minX: 20, minY: 44, maxX: 1200, maxY: 640, monX: 0, monY: 0, monW: 1280, monH: 720};
        const topbarEnabled = this._settings?.get_boolean('topbar-enabled') ?? true;
        const topbarH = topbarEnabled
            ? clamp(this._settings.get_int('topbar-height'), TOPBAR.minHeight, TOPBAR.maxHeight)
            : TOPBAR.baseHeight;
        const dockReserve = this._settings?.get_boolean('dock-enabled') ? 82 : 16;
        return {
            minX: WIDGETS.marginSide,
            minY: topbarH + WIDGETS.marginTop,
            maxX: monitor.width - WIDGETS.marginSide,
            maxY: monitor.height - dockReserve,
            monX: monitor.x,
            monY: monitor.y,
            monW: monitor.width,
            monH: monitor.height,
        };
    }

    _snapPosition(x, y, width, height, ignoreId = null) {
        const b = this._getWorkBounds();
        const maxLeft = Math.max(b.minX, b.maxX - width);
        const maxTop = Math.max(b.minY, b.maxY - height);

        const step = WIDGETS.step;
        let gx = b.minX + Math.round((x - b.minX) / step) * step;
        let gy = b.minY + Math.round((y - b.minY) / step) * step;
        gx = clamp(gx, b.minX, maxLeft);
        gy = clamp(gy, b.minY, maxTop);

        const overlaps = (cx, cy) => {
            const pad = Math.floor(WIDGETS.gap * 0.5) - 1;
            for (const other of this._layoutItems) {
                if (other.id === ignoreId)
                    continue;
                const d = widgetDimensions(other.size);
                const ox1 = other.x - pad;
                const oy1 = other.y - pad;
                const ox2 = other.x + d.width + pad;
                const oy2 = other.y + d.height + pad;
                if (cx < ox2 && cx + width > ox1 && cy < oy2 && cy + height > oy1)
                    return true;
            }
            return false;
        };

        if (!overlaps(gx, gy))
            return {x: gx, y: gy};

        for (let ring = 1; ring <= 12; ring++) {
            let best = null;
            let bestDist = Infinity;
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring)
                        continue;
                    const cx = gx + dx * step;
                    const cy = gy + dy * step;
                    if (cx < b.minX || cy < b.minY || cx > maxLeft || cy > maxTop)
                        continue;
                    if (overlaps(cx, cy))
                        continue;
                    const dist = (cx - x) * (cx - x) + (cy - y) * (cy - y);
                    if (dist < bestDist) {
                        bestDist = dist;
                        best = {x: cx, y: cy};
                    }
                }
            }
            if (best)
                return best;
        }
        return {x: gx, y: gy};
    }

    _findFirstFreeSpot(sizeCode) {
        const {width, height} = widgetDimensions(sizeCode);
        const b = this._getWorkBounds();
        const step = WIDGETS.step;
        for (let x = b.minX; x + width <= b.maxX; x += step) {
            for (let y = b.minY; y + height <= b.maxY; y += step) {
                const candidate = this._snapPosition(x, y, width, height, null);
                if (candidate.x === x && candidate.y === y)
                    return candidate;
            }
        }
        return {x: b.minX, y: b.minY};
    }

    // ---------- Construcción de widgets individuales ----------

    _clearWidgetActors() {
        for (const [, entry] of this._widgetActors.entries()) {
            try {
                entry.blurBackdrop?.destroy();
            } catch (_e) {
                // Ignorar.
            }
            if (entry.container) {
                try {
                    if (entry.container.get_parent() === this._layer)
                        this._layer.remove_child(entry.container);
                    entry.container.destroy();
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._widgetActors.clear();
    }

    _rebuildWidgets() {
        if (!this._enabled || !this._layer || !this._settings)
            return;

        this._clearWidgetActors();

        const enabled = this._settings.get_boolean('widgets-enabled');
        const hidden = this._settings.get_boolean('widgets-hidden');
        this._layoutItems = this._loadLayout();

        const shouldShow = enabled && (!hidden || this._editMode);
        this._layer.visible = shouldShow;
        if (!shouldShow) {
            this._syncTimers();
            return;
        }

        const b = this._getWorkBounds();
        this._layer.set_position(b.monX, b.monY);
        this._layer.set_size(b.monW, b.monH);

        for (const item of this._layoutItems) {
            // Respetar interruptores globales rápidos de Reloj y Sistema si el usuario los desactiva
            if (item.type === 'clock' && !this._settings.get_boolean('widget-clock-enabled'))
                continue;
            if (item.type === 'system' && !this._settings.get_boolean('widget-system-enabled'))
                continue;
            this._createWidgetActor(item);
        }

        this._pollSystemStats();
        this._syncAllGeometry();
        this._refreshClockCanvases();
        this._refreshCalendarCanvases();
        this._refreshSystemCanvases();
        this._refreshWeatherCanvases();
        this._refreshNoteWidgets();
        this._refreshMediaWidgets();
        this._syncTimers();
    }

    _createWidgetActor(item) {
        const {width, height} = widgetDimensions(item.size);

        const container = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            clip_to_allocation: false,
            style_class: 'winos-widget-host',
        });

        const blurBackdrop = new RoundedBlurBackdrop();
        container.add_child(blurBackdrop.actor);

        const surface = new St.Bin({
            reactive: true,
            clip_to_allocation: true,
            style_class: 'winos-widget-card',
            x_expand: true,
            y_expand: true,
        });
        surface.set_position(0, 0);
        surface.set_size(width, height);
        container.add_child(surface);

        const rim = attachGlassRim(container, surface, {
            radius: WIDGETS.radius,
            opacity: WIDGETS.rimSoft,
            enabled: true,
        });

        let canvas = null;
        let noteLabel = null;
        let mediaRefs = null;

        if (item.type === 'clock') {
            canvas = new AppleClockCanvas({
                sizeCode: item.size,
                use24h: this._use24HourFormat(),
                clearMode: (this._settings?.get_string('glass-style-mode') || 'clear') !== 'default',
            });
            surface.set_child(canvas);
        } else if (item.type === 'calendar') {
            canvas = new CalendarWidgetCanvas({sizeCode: item.size});
            surface.set_child(canvas);
        } else if (item.type === 'system') {
            canvas = new SystemWidgetCanvas({sizeCode: item.size});
            surface.set_child(canvas);
        } else if (item.type === 'weather') {
            canvas = new WeatherWidgetCanvas({
                sizeCode: item.size,
                snapshot: this._weatherSnap ?? this._weather?.getSnapshot() ?? null,
            });
            surface.set_child(canvas);
        } else if (item.type === 'note') {
            const box = new St.BoxLayout({
                vertical: true,
                style_class: 'winos-widget-note-box',
                x_expand: true,
                y_expand: true,
            });
            const hdrRow = new St.BoxLayout({
                style_class: 'winos-widget-note-header',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            hdrRow.add_child(new St.Label({
                text: 'NOTA RÁPIDA',
                style_class: 'winos-widget-note-title',
                x_expand: true,
            }));
            const editMini = new St.Button({
                style_class: 'winos-widget-note-edit-btn',
                can_focus: false,
            });
            editMini.set_child(new St.Icon({
                icon_name: 'document-edit-symbolic',
                icon_size: 12,
                style_class: 'winos-widget-note-edit-icon',
            }));
            editMini.connect('clicked', () => this._openNoteEditor());
            hdrRow.add_child(editMini);

            noteLabel = new St.Label({
                text: '',
                style_class: 'winos-widget-note-body',
                x_expand: true,
                y_expand: true,
            });
            noteLabel.clutter_text.line_wrap = true;
            noteLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            noteLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

            box.add_child(hdrRow);
            box.add_child(noteLabel);
            surface.set_child(box);
        } else if (item.type === 'media') {
            const res = this._buildMediaWidgetContent(item.size);
            mediaRefs = res.refs;
            surface.set_child(res.root);
        }

        // Controles de edición superpuestos (visibles solo en modo «Editar widgets»)
        const editChrome = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            visible: this._editMode,
            width,
            height,
        });

        const removeBtn = new St.Button({
            label: '−',
            style_class: 'winos-widget-edit-remove',
            can_focus: false,
        });
        removeBtn.set_position(6, 6);
        removeBtn.connect('clicked', () => this._removeWidget(item.id));
        editChrome.add_child(removeBtn);

        const sizeBtn = new St.Button({
            label: WIDGET_SIZES[item.size]?.label ?? '1×1',
            style_class: 'winos-widget-edit-size',
            can_focus: false,
        });
        sizeBtn.set_position(width - 42, 6);
        sizeBtn.connect('clicked', () => this._cycleWidgetSize(item.id));
        editChrome.add_child(sizeBtn);

        container.add_child(editChrome);

        // Interacción: arrastre en modo edición; clic en Nota abre editor
        surface.connect('button-press-event', (_actor, event) => {
            const btn = event.get_button();
            if (this._editMode && btn === Clutter.BUTTON_PRIMARY) {
                const [gx, gy] = event.get_coords();
                this._beginDrag(item.id, gx, gy);
                return Clutter.EVENT_STOP;
            }
            if (!this._editMode && btn === Clutter.BUTTON_PRIMARY && item.type === 'note') {
                this._openNoteEditor();
                return Clutter.EVENT_STOP;
            }
            if (!this._editMode && btn === Clutter.BUTTON_PRIMARY && item.type === 'weather') {
                this._weather?.ensureFresh(true);
                return Clutter.EVENT_STOP;
            }
            if (btn === Clutter.BUTTON_SECONDARY) {
                if (!this._editMode)
                    this.enterEditMode();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._layer.add_child(container);
        this._widgetActors.set(item.id, {
            item,
            container,
            blurBackdrop,
            surface,
            rim,
            canvas,
            noteLabel,
            mediaRefs,
            editChrome,
            sizeBtn,
        });
    }

    _buildMediaWidgetContent(sizeCode) {
        const isSmall = sizeCode === 0;
        const isLarge = sizeCode === 2;
        const root = new St.BoxLayout({
            vertical: isSmall || isLarge,
            style_class: 'winos-widget-media-box',
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const artSize = isLarge ? 120 : (isSmall ? 46 : 84);
        const artBin = new St.Bin({
            style_class: 'winos-island-media-art',
            width: artSize,
            height: artSize,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const artIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: isLarge ? 42 : (isSmall ? 22 : 30),
            style_class: 'winos-island-media-art-icon',
        });
        artBin.set_child(artIcon);

        const infoCol = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'winos-widget-media-col',
        });

        const titleLabel = new St.Label({
            text: 'Sin reproducción',
            style_class: 'winos-widget-media-title',
        });
        titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const artistLabel = new St.Label({
            text: 'Listo para MPRIS2',
            style_class: 'winos-widget-media-artist',
        });
        artistLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const btns = new St.BoxLayout({
            style_class: 'winos-widget-media-btns',
            x_align: isSmall || isLarge ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.START,
        });

        const prevBtn = new St.Button({style_class: 'winos-cc-media-btn', can_focus: false});
        prevBtn.set_child(new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 13, style_class: 'winos-cc-slider-icon'}));
        prevBtn.connect('clicked', () => this._mpris?.previous());

        const playBtn = new St.Button({style_class: 'winos-cc-media-play-btn', can_focus: false});
        const playIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 14, style_class: 'winos-cc-slider-icon'});
        playBtn.set_child(playIcon);
        playBtn.connect('clicked', () => this._mpris?.playPause());

        const nextBtn = new St.Button({style_class: 'winos-cc-media-btn', can_focus: false});
        nextBtn.set_child(new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 13, style_class: 'winos-cc-slider-icon'}));
        nextBtn.connect('clicked', () => this._mpris?.next());

        btns.add_child(prevBtn);
        btns.add_child(playBtn);
        btns.add_child(nextBtn);

        infoCol.add_child(titleLabel);
        infoCol.add_child(artistLabel);
        infoCol.add_child(btns);

        root.add_child(artBin);
        root.add_child(infoCol);

        return {
            root,
            refs: {artIcon, artSize, titleLabel, artistLabel, prevBtn, playBtn, playIcon, nextBtn},
        };
    }

    _syncAllGeometry() {
        if (!this._enabled || !this._layer || !this._settings)
            return;

        const b = this._getWorkBounds();
        this._layer.set_position(b.monX, b.monY);
        this._layer.set_size(b.monW, b.monH);

        const styleMode = this._settings.get_string('glass-style-mode') || 'clear';
        const opacityPct = this._settings.get_int('glass-opacity');
        const liveBlurWanted = this._settings.get_boolean('glass-live-blur');
        const blurStrength = this._settings.get_int('glass-blur-strength');
        const rimEnabled = this._settings.get_boolean('glass-rim-enabled');
        const wallpaperSource = this._resolveWallpaperActor();

        for (const [, entry] of this._widgetActors.entries()) {
            const {item, container, blurBackdrop, surface, rim, editChrome, sizeBtn} = entry;
            const {width, height} = widgetDimensions(item.size);
            const x = clamp(item.x, b.minX, Math.max(b.minX, b.maxX - width));
            const y = clamp(item.y, b.minY, Math.max(b.minY, b.maxY - height));

            container.set_position(x, y);
            container.set_size(width, height);
            surface.set_size(width, height);

            // Clonar solo el actor del fondo de pantalla evita cualquier recursión al estar en _backgroundGroup.
            const blurActive = wallpaperSource
                ? blurBackdrop.configure({
                    enabled: liveBlurWanted,
                    blurRadius: Math.min(blurStrength, 22),
                    brightness: styleMode === 'default' ? 0.94 : 1.0,
                    cornerRadius: WIDGETS.radius,
                    sourceActor: wallpaperSource,
                })
                : false;

            const css = buildGlassSurfaceStyle({
                variant: 'widget',
                styleMode,
                opacityPct,
                radius: WIDGETS.radius,
                liveBlurActive: blurActive,
                rimEnabled,
            });
            const editRing = this._editMode ? ' border: 1.5px solid rgba(10, 132, 255, 0.72);' : '';
            surface.set_style(`${css}${editRing} ${fontFamilyCss()}`);

            blurBackdrop.syncBounds(0, 0, width, height, b.monX + x, b.monY + y, WIDGETS.radius);
            rim.configure({
                radius: WIDGETS.radius,
                opacity: WIDGETS.rimSoft,
                enabled: rimEnabled,
            });
            rim.queue_repaint();

            if (editChrome) {
                editChrome.visible = this._editMode;
                editChrome.set_size(width, height);
            }
            if (sizeBtn) {
                sizeBtn.label = WIDGET_SIZES[item.size]?.label ?? '1×1';
                sizeBtn.set_position(width - 42, 6);
            }
        }
    }

    // ---------- Actualizaciones ligeras de datos (Reloj, Calendario, Sistema, Nota, Media) ----------

    _syncTimers() {
        const shouldTick = this._enabled &&
            this._settings?.get_boolean('widgets-enabled') &&
            (!this.isHidden || this._editMode) &&
            !Main.overview.visible &&
            !(Main.screenShield?.locked ?? false) &&
            this._widgetActors.size > 0;

        let hasClockOrCal = false;
        let hasSystem = false;
        let hasWeather = false;
        for (const [, entry] of this._widgetActors.entries()) {
            if (entry.item.type === 'clock' || entry.item.type === 'calendar')
                hasClockOrCal = true;
            if (entry.item.type === 'system')
                hasSystem = true;
            if (entry.item.type === 'weather')
                hasWeather = true;
        }

        const weatherActive = this._enabled &&
            this._settings?.get_boolean('widgets-enabled') &&
            (!this.isHidden || this._editMode) &&
            hasWeather;
        this._weather?.setConsumerActive('widget', weatherActive);

        if (shouldTick && hasClockOrCal && !this._clockTimerId) {
            this._clockTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                if (!this._enabled) {
                    this._clockTimerId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._refreshClockCanvases();
                const now = GLib.DateTime.new_now_local();
                const dayKey = now ? now.format('%Y-%m-%d') : '';
                if (dayKey && dayKey !== this._lastDayKey) {
                    this._lastDayKey = dayKey;
                    this._refreshCalendarCanvases();
                }
                return GLib.SOURCE_CONTINUE;
            });
        } else if ((!shouldTick || !hasClockOrCal) && this._clockTimerId) {
            GLib.source_remove(this._clockTimerId);
            this._clockTimerId = 0;
        }

        if (shouldTick && hasSystem && !this._statsTimerId) {
            this._pollSystemStats();
            this._statsTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => {
                if (!this._enabled) {
                    this._statsTimerId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._pollSystemStats();
                return GLib.SOURCE_CONTINUE;
            });
        } else if ((!shouldTick || !hasSystem) && this._statsTimerId) {
            GLib.source_remove(this._statsTimerId);
            this._statsTimerId = 0;
        }
    }

    _pollSystemStats() {
        const snap = readLocalSystemStats(this._prevCpu);
        this._prevCpu = snap.nextCpu;
        this._sysStats = {
            ...this._sysStats,
            cpuPct: snap.cpuPct,
            ramPct: snap.ramPct,
            ramDetail: snap.ramDetail,
            uptimeLabel: snap.uptimeLabel,
        };
        this._refreshSystemCanvases();
    }

    _refreshClockCanvases() {
        const use24h = this._use24HourFormat();
        const clearMode = (this._settings?.get_string('glass-style-mode') || 'clear') !== 'default';
        for (const [, entry] of this._widgetActors.entries()) {
            if (entry.item.type === 'clock' && entry.canvas)
                entry.canvas.configure({sizeCode: entry.item.size, use24h, clearMode});
        }
    }

    _refreshCalendarCanvases() {
        for (const [, entry] of this._widgetActors.entries()) {
            if (entry.item.type === 'calendar' && entry.canvas)
                entry.canvas.configure({sizeCode: entry.item.size});
        }
    }

    _refreshSystemCanvases() {
        for (const [, entry] of this._widgetActors.entries()) {
            if (entry.item.type === 'system' && entry.canvas)
                entry.canvas.configure({sizeCode: entry.item.size, stats: this._sysStats});
        }
    }

    _refreshWeatherCanvases() {
        const snap = this._weatherSnap ?? this._weather?.getSnapshot() ?? null;
        for (const [, entry] of this._widgetActors.entries()) {
            if (entry.item.type === 'weather' && entry.canvas)
                entry.canvas.configure({sizeCode: entry.item.size, snapshot: snap});
        }
    }

    _refreshNoteWidgets() {
        const text = this._settings?.get_string('widget-quick-note-text') ?? '';
        const display = text.trim().length > 0 ? text : 'Haz clic para escribir una nota rápida local…';
        for (const [, entry] of this._widgetActors.entries()) {
            if (entry.item.type === 'note' && entry.noteLabel)
                entry.noteLabel.text = display;
        }
    }

    _refreshMediaWidgets() {
        const snap = this._mediaSnap;
        for (const [, entry] of this._widgetActors.entries()) {
            if (entry.item.type !== 'media' || !entry.mediaRefs)
                continue;
            const m = entry.mediaRefs;
            if (!snap) {
                m.artIcon.gicon = null;
                m.artIcon.icon_name = 'audio-x-generic-symbolic';
                m.artIcon.icon_size = entry.item.size === 2 ? 42 : (entry.item.size === 0 ? 22 : 30);
                m.titleLabel.text = 'Sin reproducción';
                m.artistLabel.text = 'Listo para MPRIS2';
                m.playIcon.icon_name = 'media-playback-start-symbolic';
                m.prevBtn.reactive = false;
                m.playBtn.reactive = false;
                m.nextBtn.reactive = false;
                m.prevBtn.opacity = 110;
                m.playBtn.opacity = 130;
                m.nextBtn.opacity = 110;
                continue;
            }
            if (snap.artFile) {
                m.artIcon.gicon = new Gio.FileIcon({file: snap.artFile});
                m.artIcon.icon_size = Math.max(36, m.artSize - 4);
            } else {
                m.artIcon.gicon = null;
                m.artIcon.icon_name = 'audio-x-generic-symbolic';
                m.artIcon.icon_size = 26;
            }
            m.titleLabel.text = snap.title || snap.identity;
            m.artistLabel.text = snap.artist || snap.identity;
            m.playIcon.icon_name = snap.isPlaying ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
            m.prevBtn.reactive = snap.canGoPrevious;
            m.playBtn.reactive = snap.canPlay || snap.canPause;
            m.nextBtn.reactive = snap.canGoNext;
            m.prevBtn.opacity = snap.canGoPrevious ? 255 : 110;
            m.playBtn.opacity = 255;
            m.nextBtn.opacity = snap.canGoNext ? 255 : 110;
        }
    }

    // ---------- Editor inline de Nota rápida (100 % local, guardado en GSettings) ----------

    _openNoteEditor() {
        if (!this._enabled || !this._settings)
            return;
        this._closeNoteEditor();

        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        this._noteEditorBackdrop = new St.Widget({
            reactive: true,
            style_class: 'winos-cc-backdrop',
        });
        this._noteEditorBackdrop.set_position(monitor.x, monitor.y);
        this._noteEditorBackdrop.set_size(monitor.width, monitor.height);
        this._noteEditorBackdrop.connect('button-press-event', () => {
            this._closeNoteEditor();
            return Clutter.EVENT_STOP;
        });
        Main.uiGroup.add_child(this._noteEditorBackdrop);

        const panelW = Math.min(340, monitor.width - 32);
        const panelH = 210;
        const x = monitor.x + Math.round((monitor.width - panelW) * 0.5);
        const y = monitor.y + Math.round((monitor.height - panelH) * 0.36);

        this._noteEditorHost = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            clip_to_allocation: false,
        });
        this._noteEditorBlur = new RoundedBlurBackdrop();
        this._noteEditorHost.add_child(this._noteEditorBlur.actor);

        const box = new St.BoxLayout({
            vertical: true,
            reactive: true,
            style_class: 'winos-widget-note-editor',
        });
        box.set_size(panelW, panelH);

        box.add_child(new St.Label({
            text: 'Editar nota rápida (guardado local)',
            style_class: 'winos-widget-gallery-title',
        }));

        this._noteEditorEntry = new St.Entry({
            text: this._settings.get_string('widget-quick-note-text') ?? '',
            hint_text: 'Escribe tu nota aquí…',
            can_focus: true,
            style_class: 'winos-launcher-search',
            x_expand: true,
            y_expand: true,
        });
        this._noteEditorEntry.clutter_text.single_line_mode = false;
        this._noteEditorEntry.clutter_text.line_wrap = true;
        this._noteEditorEntry.clutter_text.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._closeNoteEditor();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        box.add_child(this._noteEditorEntry);

        const foot = new St.BoxLayout({
            style_class: 'winos-widget-toolbar-row',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
        });
        const cancelBtn = new St.Button({label: 'Cancelar', style_class: 'winos-widget-toolbar-btn', can_focus: false});
        cancelBtn.connect('clicked', () => this._closeNoteEditor());
        const saveBtn = new St.Button({label: 'Guardar', style_class: 'winos-widget-toolbar-done', can_focus: false});
        saveBtn.connect('clicked', () => {
            this._settings?.set_string('widget-quick-note-text', this._noteEditorEntry?.get_text() ?? '');
            this._closeNoteEditor();
        });
        foot.add_child(cancelBtn);
        foot.add_child(saveBtn);
        box.add_child(foot);

        this._noteEditorHost.add_child(box);
        const rim = attachGlassRim(this._noteEditorHost, box, {
            radius: 22,
            opacity: 0.42,
            enabled: this._settings.get_boolean('glass-rim-enabled'),
        });

        const styleMode = this._settings.get_string('glass-style-mode') || 'clear';
        const blurActive = this._noteEditorBlur.configure({
            enabled: this._settings.get_boolean('glass-live-blur'),
            blurRadius: this._settings.get_int('glass-blur-strength'),
            brightness: styleMode === 'default' ? 0.94 : 1.0,
            cornerRadius: 22,
        });
        box.set_style(`${buildGlassSurfaceStyle({
            variant: 'menu',
            styleMode,
            opacityPct: this._settings.get_int('glass-opacity'),
            radius: 22,
            liveBlurActive: blurActive,
            rimEnabled: this._settings.get_boolean('glass-rim-enabled'),
        })} ${fontFamilyCss()}`);

        this._noteEditorHost.set_position(x, y);
        this._noteEditorHost.set_size(panelW, panelH);
        this._noteEditorBlur.syncBounds(0, 0, panelW, panelH, x, y, 22);
        rim.queue_repaint();

        Main.uiGroup.add_child(this._noteEditorHost);
        this._noteEditorEntry.grab_key_focus();
    }

    _closeNoteEditor() {
        if (this._noteEditorBlur) {
            this._noteEditorBlur.destroy();
            this._noteEditorBlur = null;
        }
        if (this._noteEditorHost) {
            if (this._noteEditorHost.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._noteEditorHost);
            this._noteEditorHost.destroy();
            this._noteEditorHost = null;
        }
        if (this._noteEditorBackdrop) {
            if (this._noteEditorBackdrop.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._noteEditorBackdrop);
            this._noteEditorBackdrop.destroy();
            this._noteEditorBackdrop = null;
        }
        this._noteEditorEntry = null;
    }

    // ---------- Modo «Editar widgets» (arrastre con snap, tamaño, quitar y galería Liquid Glass) ----------

    toggleEditMode() {
        if (this._editMode)
            this.exitEditMode();
        else
            this.enterEditMode();
    }

    toggleHidden() {
        if (!this._settings)
            return;
        const next = !this._settings.get_boolean('widgets-hidden');
        this._settings.set_boolean('widgets-hidden', next);
    }

    enterEditMode() {
        if (!this._enabled || !this._settings || this._editMode || Main.overview.visible)
            return;

        this._callbacks.closeControlCenter?.();
        this._callbacks.closeIsland?.();
        this._callbacks.closeCalendar?.();

        if (!this._settings.get_boolean('widgets-enabled'))
            this._settings.set_boolean('widgets-enabled', true);

        this._editMode = true;
        this._galleryOpen = false;

        const monitor = Main.layoutManager.primaryMonitor;
        if (monitor) {
            this._editBackdrop = new St.Widget({
                reactive: true,
                can_focus: true,
                style_class: 'winos-widget-edit-backdrop',
            });
            this._editBackdrop.set_position(monitor.x, monitor.y);
            this._editBackdrop.set_size(monitor.width, monitor.height);
            this._editBackdrop.connect('button-press-event', () => {
                if (this._galleryOpen)
                    this._closeGallery();
                return Clutter.EVENT_STOP;
            });
            this._editBackdrop.connect('key-press-event', (_a, event) => {
                if (event.get_key_symbol() === Clutter.KEY_Escape) {
                    if (this._galleryOpen)
                        this._closeGallery();
                    else
                        this.exitEditMode();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });
            Main.uiGroup.add_child(this._editBackdrop);
            Main.uiGroup.set_child_above_sibling(this._editBackdrop, null);
        }

        // Elevar la capa de widgets a Main.uiGroup durante la edición para arrastrar/editar sin interferencias
        if (this._layer) {
            const p = this._layer.get_parent();
            if (p)
                p.remove_child(this._layer);
            Main.uiGroup.add_child(this._layer);
            this._layerParent = Main.uiGroup;
            if (this._editBackdrop)
                Main.uiGroup.set_child_above_sibling(this._layer, this._editBackdrop);
        }

        this._rebuildWidgets();
        this._buildEditToolbar();
        this._editBackdrop?.grab_key_focus();
    }

    exitEditMode() {
        if (!this._editMode)
            return;
        this._editMode = false;
        this._endDrag(false);
        this._closeGallery();
        this._destroyEditToolbar();

        if (this._editBackdrop) {
            if (this._editBackdrop.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._editBackdrop);
            this._editBackdrop.destroy();
            this._editBackdrop = null;
        }

        this._attachLayerToDesktop();
        this._rebuildWidgets();
    }

    _buildEditToolbar() {
        this._destroyEditToolbar();
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._settings)
            return;

        const barW = Math.min(460, monitor.width - 32);
        const barH = 44;
        const dockReserve = this._settings.get_boolean('dock-enabled') ? 86 : 20;
        const x = monitor.x + Math.round((monitor.width - barW) * 0.5);
        const y = monitor.y + monitor.height - dockReserve - barH;
        const radius = 22;

        this._editToolbarHost = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            clip_to_allocation: false,
        });
        this._editToolbarBlur = new RoundedBlurBackdrop();
        this._editToolbarHost.add_child(this._editToolbarBlur.actor);

        const row = new St.BoxLayout({
            style_class: 'winos-widget-toolbar',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        row.set_size(barW, barH);

        const addBtn = new St.Button({
            label: '+ Añadir widget',
            style_class: 'winos-widget-toolbar-btn',
            can_focus: false,
        });
        addBtn.connect('clicked', () => {
            if (this._galleryOpen)
                this._closeGallery();
            else
                this._openGallery();
        });

        this._editHideBtn = new St.Button({
            label: this.isHidden ? 'Mostrar' : 'Ocultar',
            style_class: 'winos-widget-toolbar-btn',
            can_focus: false,
        });
        this._editHideBtn.connect('clicked', () => {
            this.toggleHidden();
            if (this._editHideBtn)
                this._editHideBtn.label = this.isHidden ? 'Mostrar' : 'Ocultar';
        });

        const resetBtn = new St.Button({
            label: 'Restaurar',
            style_class: 'winos-widget-toolbar-btn',
            can_focus: false,
        });
        resetBtn.connect('clicked', () => {
            this._saveLayout(buildDefaultWidgetsLayout());
        });

        const spacer = new St.Widget({x_expand: true});

        const doneBtn = new St.Button({
            label: 'Listo',
            style_class: 'winos-widget-toolbar-done',
            can_focus: false,
        });
        doneBtn.connect('clicked', () => this.exitEditMode());

        row.add_child(addBtn);
        row.add_child(this._editHideBtn);
        row.add_child(resetBtn);
        row.add_child(spacer);
        row.add_child(doneBtn);

        this._editToolbarHost.add_child(row);
        const rim = attachGlassRim(this._editToolbarHost, row, {
            radius,
            opacity: 0.44,
            enabled: this._settings.get_boolean('glass-rim-enabled'),
        });

        const styleMode = this._settings.get_string('glass-style-mode') || 'clear';
        const blurActive = this._editToolbarBlur.configure({
            enabled: this._settings.get_boolean('glass-live-blur'),
            blurRadius: this._settings.get_int('glass-blur-strength'),
            brightness: styleMode === 'default' ? 0.94 : 1.0,
            cornerRadius: radius,
        });
        row.set_style(`${buildGlassSurfaceStyle({
            variant: 'menu',
            styleMode,
            opacityPct: this._settings.get_int('glass-opacity'),
            radius,
            liveBlurActive: blurActive,
            rimEnabled: this._settings.get_boolean('glass-rim-enabled'),
        })} ${fontFamilyCss()}`);

        this._editToolbarHost.set_position(x, y);
        this._editToolbarHost.set_size(barW, barH);
        this._editToolbarBlur.syncBounds(0, 0, barW, barH, x, y, radius);
        rim.queue_repaint();

        Main.uiGroup.add_child(this._editToolbarHost);
        Main.uiGroup.set_child_above_sibling(this._editToolbarHost, this._layer);
    }

    _destroyEditToolbar() {
        if (this._editToolbarBlur) {
            this._editToolbarBlur.destroy();
            this._editToolbarBlur = null;
        }
        if (this._editToolbarHost) {
            if (this._editToolbarHost.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._editToolbarHost);
            this._editToolbarHost.destroy();
            this._editToolbarHost = null;
        }
        this._editHideBtn = null;
    }

    _openGallery() {
        this._closeGallery();
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._settings)
            return;

        this._galleryOpen = true;
        const galW = Math.min(440, monitor.width - 36);
        const galH = Math.min(390, monitor.height - 170);
        const x = monitor.x + Math.round((monitor.width - galW) * 0.5);
        const y = monitor.y + Math.round((monitor.height - galH) * 0.44);
        const radius = WIDGETS.panelRadius;

        this._galleryHost = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            clip_to_allocation: false,
        });
        this._galleryBlur = new RoundedBlurBackdrop();
        this._galleryHost.add_child(this._galleryBlur.actor);

        const panel = new St.BoxLayout({
            vertical: true,
            reactive: true,
            style_class: 'winos-widget-gallery',
        });
        panel.set_size(galW, galH);

        const hdr = new St.BoxLayout({
            style_class: 'winos-widget-gallery-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        hdr.add_child(new St.Label({
            text: 'Añadir widget al escritorio',
            style_class: 'winos-widget-gallery-title',
            x_expand: true,
        }));
        const closeBtn = new St.Button({
            label: 'Cerrar',
            style_class: 'winos-widget-toolbar-btn',
            can_focus: false,
        });
        closeBtn.connect('clicked', () => this._closeGallery());
        hdr.add_child(closeBtn);
        panel.add_child(hdr);

        const scroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            y_expand: true,
        });
        const list = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-widget-gallery-list',
            x_expand: true,
        });
        scroll.set_child(list);

        for (const spec of WIDGET_CATALOG) {
            const card = new St.BoxLayout({
                style_class: 'winos-widget-gallery-item',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            card.add_child(new St.Icon({
                icon_name: spec.icon,
                icon_size: 20,
                style_class: 'winos-cc-slider-icon',
            }));

            const meta = new St.BoxLayout({
                vertical: true,
                x_expand: true,
                style_class: 'winos-widget-gallery-meta',
            });
            meta.add_child(new St.Label({
                text: spec.title,
                style_class: 'winos-cc-tile-title',
            }));
            const desc = new St.Label({
                text: spec.description,
                style_class: 'winos-cc-tile-sub',
            });
            desc.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            meta.add_child(desc);
            card.add_child(meta);

            const sizesBox = new St.BoxLayout({
                style_class: 'winos-widget-gallery-sizes',
                y_align: Clutter.ActorAlign.CENTER,
            });
            for (const sz of spec.sizes) {
                const szBtn = new St.Button({
                    label: `+ ${WIDGET_SIZES[sz].label}`,
                    style_class: 'winos-widget-gallery-add-btn',
                    can_focus: false,
                });
                szBtn.connect('clicked', () => {
                    this.addWidget(spec.type, sz);
                });
                sizesBox.add_child(szBtn);
            }
            card.add_child(sizesBox);
            list.add_child(card);
        }

        panel.add_child(scroll);
        this._galleryHost.add_child(panel);

        const rim = attachGlassRim(this._galleryHost, panel, {
            radius,
            opacity: 0.44,
            enabled: this._settings.get_boolean('glass-rim-enabled'),
        });

        const styleMode = this._settings.get_string('glass-style-mode') || 'clear';
        const blurActive = this._galleryBlur.configure({
            enabled: this._settings.get_boolean('glass-live-blur'),
            blurRadius: this._settings.get_int('glass-blur-strength'),
            brightness: styleMode === 'default' ? 0.94 : 1.0,
            cornerRadius: radius,
        });
        panel.set_style(`${buildGlassSurfaceStyle({
            variant: 'menu',
            styleMode,
            opacityPct: this._settings.get_int('glass-opacity'),
            radius,
            liveBlurActive: blurActive,
            rimEnabled: this._settings.get_boolean('glass-rim-enabled'),
        })} ${fontFamilyCss()}`);

        this._galleryHost.set_position(x, y);
        this._galleryHost.set_size(galW, galH);
        this._galleryBlur.syncBounds(0, 0, galW, galH, x, y, radius);
        rim.queue_repaint();

        Main.uiGroup.add_child(this._galleryHost);
        Main.uiGroup.set_child_above_sibling(this._galleryHost, this._editToolbarHost ?? this._layer);
    }

    _closeGallery() {
        this._galleryOpen = false;
        if (this._galleryBlur) {
            this._galleryBlur.destroy();
            this._galleryBlur = null;
        }
        if (this._galleryHost) {
            if (this._galleryHost.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._galleryHost);
            this._galleryHost.destroy();
            this._galleryHost = null;
        }
    }

    addWidget(type, sizeCode = null) {
        if (!this._settings || !WIDGET_BY_TYPE[type])
            return;
        const spec = WIDGET_BY_TYPE[type];
        const sz = typeof sizeCode === 'number' && spec.sizes.includes(sizeCode) ? sizeCode : spec.defaultSize;
        if (this._settings.get_boolean('widgets-hidden'))
            this._settings.set_boolean('widgets-hidden', false);
        if (type === 'clock' && !this._settings.get_boolean('widget-clock-enabled'))
            this._settings.set_boolean('widget-clock-enabled', true);
        if (type === 'system' && !this._settings.get_boolean('widget-system-enabled'))
            this._settings.set_boolean('widget-system-enabled', true);

        const list = this._loadLayout();
        const spot = this._findFirstFreeSpot(sz);
        list.push({
            id: nextWidgetId(type, list),
            type,
            size: sz,
            x: spot.x,
            y: spot.y,
        });
        this._saveLayout(list);
    }

    _removeWidget(id) {
        const list = this._loadLayout().filter(w => w.id !== id);
        this._saveLayout(list);
    }

    _cycleWidgetSize(id) {
        const list = this._loadLayout();
        const target = list.find(w => w.id === id);
        if (!target)
            return;
        const allowed = WIDGET_BY_TYPE[target.type]?.sizes ?? [0, 1, 2];
        const nextIdx = (allowed.indexOf(target.size) + 1) % allowed.length;
        target.size = allowed[nextIdx];
        const {width, height} = widgetDimensions(target.size);
        const snapped = this._snapPosition(target.x, target.y, width, height, target.id);
        target.x = snapped.x;
        target.y = snapped.y;
        this._saveLayout(list);
    }

    // ---------- Arrastre con snap suave a cuadrícula ----------

    _beginDrag(id, startX, startY) {
        this._endDrag(false);
        const entry = this._widgetActors.get(id);
        if (!entry)
            return;
        this._dragging = {
            id,
            startMouseX: startX,
            startMouseY: startY,
            origX: entry.item.x,
            origY: entry.item.y,
            curX: entry.item.x,
            curY: entry.item.y,
        };

        this._stageMotionId = global.stage.connect('motion-event', (_stage, event) => {
            if (!this._dragging)
                return Clutter.EVENT_PROPAGATE;
            const [mx, my] = event.get_coords();
            this._updateDrag(mx, my);
            return Clutter.EVENT_STOP;
        });
        this._stageReleaseId = global.stage.connect('button-release-event', () => {
            this._endDrag(true);
            return Clutter.EVENT_STOP;
        });
    }

    _updateDrag(mouseX, mouseY) {
        if (!this._dragging)
            return;
        const entry = this._widgetActors.get(this._dragging.id);
        if (!entry)
            return;
        const {width, height} = widgetDimensions(entry.item.size);
        const b = this._getWorkBounds();
        const nx = clamp(
            Math.round(this._dragging.origX + (mouseX - this._dragging.startMouseX)),
            b.minX,
            Math.max(b.minX, b.maxX - width)
        );
        const ny = clamp(
            Math.round(this._dragging.origY + (mouseY - this._dragging.startMouseY)),
            b.minY,
            Math.max(b.minY, b.maxY - height)
        );
        this._dragging.curX = nx;
        this._dragging.curY = ny;
        entry.container.set_position(nx, ny);
        entry.blurBackdrop?.syncBounds(0, 0, width, height, b.monX + nx, b.monY + ny, WIDGETS.radius);
    }

    _endDrag(commit) {
        if (this._stageMotionId) {
            try {
                global.stage.disconnect(this._stageMotionId);
            } catch (_e) {
                // Ignorar.
            }
            this._stageMotionId = 0;
        }
        if (this._stageReleaseId) {
            try {
                global.stage.disconnect(this._stageReleaseId);
            } catch (_e) {
                // Ignorar.
            }
            this._stageReleaseId = 0;
        }

        const drag = this._dragging;
        this._dragging = null;
        if (!commit || !drag)
            return;

        const list = this._loadLayout();
        const item = list.find(w => w.id === drag.id);
        if (!item)
            return;
        const {width, height} = widgetDimensions(item.size);
        const snapped = this._snapPosition(drag.curX, drag.curY, width, height, item.id);
        item.x = snapped.x;
        item.y = snapped.y;
        this._saveLayout(list);
    }

    // ---------- Aplicación en vivo y destrucción limpia ----------

    applySettings(changedKey = null) {
        if (!this._enabled || !this._settings)
            return;
        if (!this._settings.get_boolean('widgets-enabled') && this._editMode)
            this.exitEditMode();
        if (changedKey === 'widget-quick-note-text') {
            this._refreshNoteWidgets();
            return;
        }
        if (changedKey === 'widget-clock-24h') {
            this._refreshClockCanvases();
            return;
        }
        this._rebuildWidgets();
    }

    destroy() {
        this._enabled = false;
        this._endDrag(false);
        this._closeNoteEditor();
        if (this._editMode) {
            this._editMode = false;
            this._closeGallery();
            this._destroyEditToolbar();
            if (this._editBackdrop) {
                if (this._editBackdrop.get_parent() === Main.uiGroup)
                    Main.uiGroup.remove_child(this._editBackdrop);
                this._editBackdrop.destroy();
                this._editBackdrop = null;
            }
        }

        if (this._clockTimerId) {
            GLib.source_remove(this._clockTimerId);
            this._clockTimerId = 0;
        }
        if (this._statsTimerId) {
            GLib.source_remove(this._statsTimerId);
            this._statsTimerId = 0;
        }

        if (this._unsubMpris) {
            this._unsubMpris();
            this._unsubMpris = null;
        }

        this._weather?.setConsumerActive('widget', false);
        if (this._unsubWeather) {
            this._unsubWeather();
            this._unsubWeather = null;
        }
        this._weather = null;

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        if (this._upowerProxy && this._upowerChangedId) {
            this._upowerProxy.disconnect(this._upowerChangedId);
            this._upowerChangedId = 0;
        }
        this._upowerProxy = null;

        if (this._interfaceSettings && this._interfaceSignalId) {
            this._interfaceSettings.disconnect(this._interfaceSignalId);
            this._interfaceSignalId = 0;
        }
        this._interfaceSettings = null;

        for (const {obj, id} of this._signals) {
            if (obj && id) {
                try {
                    obj.disconnect(id);
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._signals = [];

        this._clearWidgetActors();

        if (this._layer) {
            const p = this._layer.get_parent();
            if (p)
                p.remove_child(this._layer);
            this._layer.destroy();
            this._layer = null;
            this._layerParent = null;
        }

        this._mpris = null;
        this._callbacks = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
