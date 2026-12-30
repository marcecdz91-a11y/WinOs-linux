// Motor nativo Wayland de Protectores de pantalla para WinOs-linux (Fase 4).
// - Cubre todos los monitores activos en Main.uiGroup con fundido suave y ocultación
//   reversible del cursor (global.backend.get_cursor_tracker().inhibit_cursor_visibility()).
// - Detección real de inactividad vía global.backend.get_core_idle_monitor() (GNOME Shell 50.1),
//   pausa automática en pantalla completa, umbral anti-vibración de 12 px al mover el ratón,
//   atajo Super+Alt+S, vista previa desde prefs.js y bloqueo opcional al salir.
// - Estilos Cairo/Clutter fieles a ..\WinOs fluidos incluso sin aceleración 3D en VirtualBox:
//   Deriva (drift), Arabesco (arabesque), Reloj (clock), En reposo (standby) y Fondo/Imagen local.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {SCREENSAVER_STYLE_IDS} from '../core/screensaverCatalog.js';
import {clamp, resolveFontFamily} from '../core/tokens.js';
import {formatTemp, weatherConditionEs} from '../core/weather.js';

const MOVE_DISMISS_THRESHOLD_PX = 12;
const ARM_GRACE_MS = 650;
const AMBIENT_BG_W = 240;
const AMBIENT_BG_H = 135;

const DAYS_LONG_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS_LONG_ES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

function hsvToRgb(hDeg, s, v) {
    const h = (((hDeg % 360) + 360) % 360) / 60;
    const c = v * s;
    const x = c * (1 - Math.abs((h % 2) - 1));
    const m = v - c;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 1) {
        r = c;
        g = x;
    } else if (h < 2) {
        r = x;
        g = c;
    } else if (h < 3) {
        g = c;
        b = x;
    } else if (h < 4) {
        g = x;
        b = c;
    } else if (h < 5) {
        r = x;
        b = c;
    } else {
        r = c;
        b = x;
    }
    return [r + m, g + m, b + m];
}

function formatDateEs(dt) {
    const dow = DAYS_LONG_ES[dt.get_day_of_week() % 7] ?? '';
    const day = dt.get_day_of_month();
    const mon = MONTHS_LONG_ES[dt.get_month() - 1] ?? '';
    const raw = `${dow}, ${day} de ${mon}`;
    return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatClockParts(dt, use24h, showSeconds) {
    const h24 = dt.get_hour();
    const min = dt.get_minute();
    const sec = dt.get_second();
    const mm = min < 10 ? `0${min}` : `${min}`;
    const ss = sec < 10 ? `0${sec}` : `${sec}`;

    let time;
    let suffix = '';
    if (use24h) {
        const hh = h24 < 10 ? `0${h24}` : `${h24}`;
        time = showSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
    } else {
        const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
        time = showSeconds ? `${h12}:${mm}:${ss}` : `${h12}:${mm}`;
        suffix = h24 < 12 ? ' AM' : ' PM';
    }
    return {time, suffix};
}

function drawPangoCentered(cr, text, px, weight, rgbaArr, cx, cy) {
    if (!text)
        return;
    const layout = PangoCairo.create_layout(cr);
    const desc = Pango.FontDescription.from_string(`${resolveFontFamily()} ${weight} ${Math.round(px)}px`);
    layout.set_font_description(desc);
    layout.set_text(text, -1);
    const [lw, lh] = layout.get_pixel_size();
    cr.save();
    cr.setSourceRGBA(rgbaArr[0], rgbaArr[1], rgbaArr[2], rgbaArr[3]);
    cr.moveTo(cx - lw * 0.5, cy - lh * 0.5);
    PangoCairo.show_layout(cr, layout);
    cr.restore();
}

function isModifierOrCaptureKey(keyval) {
    return (
        keyval === Clutter.KEY_Shift_L ||
        keyval === Clutter.KEY_Shift_R ||
        keyval === Clutter.KEY_Control_L ||
        keyval === Clutter.KEY_Control_R ||
        keyval === Clutter.KEY_Alt_L ||
        keyval === Clutter.KEY_Alt_R ||
        keyval === Clutter.KEY_Super_L ||
        keyval === Clutter.KEY_Super_R ||
        keyval === Clutter.KEY_Meta_L ||
        keyval === Clutter.KEY_Meta_R ||
        keyval === Clutter.KEY_Print
    );
}

/**
 * Superficie Cairo procedural para los protectores de pantalla (Deriva, Arabesco,
 * Reloj, En reposo StandBy y superposición de reloj para Fondo de pantalla).
 */
// Capa ambiental de baja resolución (240×135) escalada suavemente por Clutter:
// los gradientes radiales suaves son visualmente idénticos a 1080p/4K pero consumen ~64× menos CPU
// en sistemas sin aceleración 3D (como VirtualBox).
const AmbientBgCanvas = GObject.registerClass(
class AmbientBgCanvas extends St.DrawingArea {
    _init(options = {}) {
        super._init({
            reactive: false,
            can_focus: false,
        });
        this._style = options.style ?? 'drift';
        this._speed = options.speed ?? 1.0;
        this._elapsed = 0;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    setElapsed(elapsedSec) {
        this._elapsed = elapsedSec;
        this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            if (w < 8 || h < 8)
                return;

            const t = this._elapsed * this._speed;
            if (this._style === 'arabesque') {
                const cx = w * 0.5;
                const cy = h * 0.5;
                const bgRad = Math.max(w, h) * 0.72;
                const bg = new Cairo.RadialGradient(cx, cy, 0, cx, cy, bgRad);
                bg.addColorStopRGB(0, 22 / 255, 18 / 255, 52 / 255);
                bg.addColorStopRGB(1, 3 / 255, 3 / 255, 10 / 255);
                cr.setSource(bg);
                cr.rectangle(0, 0, w, h);
                cr.fill();
                return;
            }

            const strength = this._style === 'clock' ? 0.56 : 0.92;
            cr.setSourceRGB(8 / 255, 8 / 255, 24 / 255);
            cr.rectangle(0, 0, w, h);
            cr.fill();

            const rad = Math.max(w, h) * 0.56;
            for (let i = 0; i < 5; i++) {
                const cx = w * (0.5 + 0.42 * Math.sin(t * (0.14 + 0.028 * i) + i * 2.1));
                const cy = h * (0.5 + 0.42 * Math.cos(t * (0.11 + 0.024 * i) + i * 1.3));
                const hue = 205 + i * 38 + 52 * Math.sin(t * 0.09 + i);
                const [r0, g0, b0] = hsvToRgb(hue, 0.82, strength);
                const [r1, g1, b1] = hsvToRgb(hue + 14, 0.86, strength * 0.82);

                const pat = new Cairo.RadialGradient(cx, cy, 0, cx, cy, rad);
                pat.addColorStopRGBA(0.0, r0, g0, b0, 0.64);
                pat.addColorStopRGBA(0.48, r1, g1, b1, 0.28);
                pat.addColorStopRGBA(1.0, r1, g1, b1, 0.0);
                cr.newPath();
                cr.setSource(pat);
                cr.arc(cx, cy, rad, 0, Math.PI * 2);
                cr.fill();
            }
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

const ScreensaverCanvas = GObject.registerClass(
class ScreensaverCanvas extends St.DrawingArea {
    _init(options = {}) {
        super._init({
            reactive: false,
            can_focus: false,
            x_expand: true,
            y_expand: true,
        });
        this._style = options.style ?? 'drift';
        this._showClock = options.showClock ?? true;
        this._showDate = options.showDate ?? true;
        this._showSeconds = options.showSeconds ?? false;
        this._use24h = options.use24h ?? true;
        this._speed = options.speed ?? 1.0;
        this._standbyNight = options.standbyNight ?? 'auto';
        this._weatherSnap = options.weatherSnap ?? null;
        this._elapsed = 0;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    setFrame(elapsedSec, weatherSnap = null) {
        this._elapsed = elapsedSec;
        if (weatherSnap !== null)
            this._weatherSnap = weatherSnap;
        this.queue_repaint();
    }

    _isRedNight(dt) {
        if (this._standbyNight === 'on')
            return true;
        if (this._standbyNight === 'off')
            return false;
        const hr = dt.get_hour();
        return hr >= 22 || hr < 6;
    }

    _drawArabesque(cr, w, h, t) {
        const cx = w * 0.5;
        const cy = h * 0.5;
        const baseR = Math.min(w, h) * 0.46;
        const petalCounts = [12, 8, 6];
        const steps = 96;

        cr.save();
        cr.translate(cx, cy);
        cr.setLineWidth(1.35);

        for (let ring = 0; ring < 3; ring++) {
            const petals = petalCounts[ring];
            for (let k = 0; k < 5; k++) {
                const odd = k % 2;
                const angle = ((ring % 2 === 0 ? 1 : -1) * t * (0.06 + ring * 0.035)) +
                    (odd === 0 ? 1 : -1) * 0.19 * Math.sin(t * 0.35 + ring);
                const scale = 0.96 + 0.055 * Math.sin(t * 0.52 + odd * 1.6 + ring * 2.0);
                const radius = baseR * (1.06 - ring * 0.29 - k * 0.03) * scale;
                const depth = 0.09 + k * 0.022;
                const [rr, gg, bb] = hsvToRgb(190 + ring * 75 + k * 10 + t * 4, 0.64, 1.0);
                const alpha = clamp(0.74 - k * 0.09, 0.18, 0.76);

                cr.save();
                cr.rotate(angle);
                cr.setSourceRGBA(rr, gg, bb, alpha);
                cr.newSubPath();
                for (let s = 0; s <= steps; s++) {
                    const a = (s * Math.PI * 2) / steps;
                    const r = radius * (1 - depth + depth * Math.cos(petals * a));
                    const px = r * Math.cos(a);
                    const py = r * Math.sin(a);
                    if (s === 0)
                        cr.moveTo(px, py);
                    else
                        cr.lineTo(px, py);
                }
                cr.closePath();
                cr.stroke();
                cr.restore();
            }
        }
        cr.restore();
    }

    _drawClockOverlay(cr, w, h, dt, t, {prominent = true, redNight = false, withWeather = false}) {
        const {time, suffix} = formatClockParts(dt, this._use24h, this._showSeconds);
        const driftX = Math.sin(t * 0.08) * Math.min(28, w * 0.022);
        const driftY = Math.cos(t * 0.06) * Math.min(18, h * 0.022);
        const cx = w * 0.5 + driftX;
        const cy = h * 0.5 + driftY;

        const bigPx = prominent
            ? clamp(Math.min(h * 0.27, w * 0.18), 54, 210)
            : clamp(Math.min(h * 0.14, w * 0.11), 36, 110);
        const datePx = clamp(bigPx * 0.18, 15, 34);

        const ink = redNight ? [1.0, 56 / 255, 48 / 255, 0.94] : [1, 1, 1, 0.95];
        const dim = redNight ? [1.0, 56 / 255, 48 / 255, 0.66] : [1, 1, 1, 0.74];

        if (this._showDate)
            drawPangoCentered(cr, formatDateEs(dt), datePx, 'Medium', dim, cx, cy - bigPx * 0.62);

        drawPangoCentered(cr, `${time}${suffix}`, bigPx, 'Bold', ink, cx, cy);

        if (withWeather && this._weatherSnap?.data) {
            const d = this._weatherSnap.data;
            const unit = this._weatherSnap.unit ?? 'c';
            const wxLine = `${d.place}  ·  ${formatTemp(d.temp, unit)}  ·  ${weatherConditionEs(d.code)}`;
            drawPangoCentered(cr, wxLine, clamp(datePx * 0.92, 14, 26), 'Medium', dim, cx, cy + bigPx * 0.66);
        }
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            if (w < 40 || h < 40)
                return;

            const t = this._elapsed * this._speed;
            const now = GLib.DateTime.new_now_local() ?? null;

            if (this._style === 'drift') {
                if (this._showClock && now)
                    this._drawClockOverlay(cr, w, h, now, t, {prominent: false});
            } else if (this._style === 'arabesque') {
                this._drawArabesque(cr, w, h, t);
                if (this._showClock && now)
                    this._drawClockOverlay(cr, w, h, now, t, {prominent: false});
            } else if (this._style === 'clock') {
                if (now)
                    this._drawClockOverlay(cr, w, h, now, t, {prominent: true, withWeather: true});
            } else if (this._style === 'standby') {
                cr.setSourceRGB(0, 0, 0);
                cr.rectangle(0, 0, w, h);
                cr.fill();
                if (now) {
                    const redNight = this._isRedNight(now);
                    this._drawClockOverlay(cr, w, h, now, t, {
                        prominent: true,
                        redNight,
                        withWeather: true,
                    });
                }
            } else if (this._style === 'wallpaper') {
                cr.setSourceRGBA(0, 0, 0, 0.26);
                cr.rectangle(0, 0, w, h);
                cr.fill();
                if (this._showClock && now)
                    this._drawClockOverlay(cr, w, h, now, t, {prominent: true});
            }
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

export class WinOsScreensaver {
    constructor(extension, settings, weatherService, callbacks, logDebug) {
        this._extension = extension;
        this._settings = settings;
        this._weather = weatherService;
        this._callbacks = callbacks ?? {};
        this._logDebug = logDebug ?? (() => {});

        this._enabled = false;
        this._active = false;
        this._isPreview = false;
        this._cursorInhibited = false;
        this._keybindingAdded = false;

        this._idleMonitor = null;
        this._idleWatchId = 0;
        this._signals = [];
        this._overlays = [];
        this._bgCanvases = [];
        this._canvases = [];
        this._wallpaperActors = [];
        this._stageCaptureId = 0;

        this._animTimerId = 0;
        this._armTimerId = 0;
        this._armed = false;
        this._startUs = 0;
        this._lastFgRepaintMs = 0;
        this._armPointer = null;
    }

    get isActive() {
        return this._active;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        try {
            this._idleMonitor = global.backend?.get_core_idle_monitor?.() ?? null;
        } catch (_e) {
            this._idleMonitor = null;
        }

        this._registerKeybinding();
        this._connectShellSignals();
        this._syncIdleWatch();
        this._logDebug('Motor de Protectores de pantalla Wayland habilitado.');
    }

    _registerKeybinding() {
        try {
            Main.wm.addKeybinding(
                'toggle-screensaver',
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL,
                () => this.start({preview: true})
            );
            this._keybindingAdded = true;
        } catch (e) {
            this._logDebug(`No se pudo registrar el atajo del protector de pantalla: ${e.message}`);
        }
    }

    _connectShellSignals() {
        this._signals.push({
            obj: Main.layoutManager,
            id: Main.layoutManager.connect('monitors-changed', () => {
                if (this._active)
                    this.stop({lockIfConfigured: false});
            }),
        });
        if (Main.screenShield) {
            this._signals.push({
                obj: Main.screenShield,
                id: Main.screenShield.connect('locked-changed', () => {
                    if (Main.screenShield.locked && this._active)
                        this.stop({lockIfConfigured: false});
                }),
            });
        }
    }

    _clearIdleWatch() {
        if (this._idleMonitor && this._idleWatchId) {
            try {
                this._idleMonitor.remove_watch(this._idleWatchId);
            } catch (_e) {
                // Ignorar.
            }
        }
        this._idleWatchId = 0;
    }

    _syncIdleWatch() {
        this._clearIdleWatch();
        if (!this._enabled || !this._settings || !this._idleMonitor)
            return;
        if (!this._settings.get_boolean('screensaver-enabled'))
            return;

        const mins = clamp(this._settings.get_int('screensaver-idle-minutes'), 1, 120);
        const intervalMs = mins * 60 * 1000;
        try {
            this._idleWatchId = this._idleMonitor.add_idle_watch(intervalMs, () => {
                this._onIdleTriggered();
            });
        } catch (e) {
            this._logDebug(`No se pudo registrar Meta.IdleMonitor: ${e.message}`);
        }
    }

    _hasFullscreenWindow() {
        try {
            const monitors = Main.layoutManager.monitors ?? [];
            if (monitors.some(m => m.inFullscreen))
                return true;
            const focusWin = global.display?.focus_window;
            if (focusWin && typeof focusWin.is_fullscreen === 'function' && focusWin.is_fullscreen())
                return true;
        } catch (_e) {
            // Ignorar.
        }
        return false;
    }

    _onIdleTriggered() {
        if (!this._enabled || !this._settings || this._active)
            return;
        if (!this._settings.get_boolean('screensaver-enabled'))
            return;
        if (Main.screenShield?.locked)
            return;
        if (this._settings.get_boolean('screensaver-pause-fullscreen') && this._hasFullscreenWindow()) {
            this._logDebug('Protector pausado: ventana en pantalla completa activa.');
            return;
        }
        this.start({preview: false});
    }

    _resolveWallpaperUri() {
        const isExistingUri = uri => {
            if (typeof uri !== 'string' || uri.trim().length === 0)
                return false;
            try {
                const file = uri.startsWith('file://')
                    ? Gio.File.new_for_uri(uri)
                    : Gio.File.new_for_path(uri);
                return file.query_exists(null);
            } catch (_e) {
                return false;
            }
        };

        const customPath = (this._settings?.get_string('screensaver-image-path') || '').trim();
        if (customPath.length > 0 && isExistingUri(customPath)) {
            return customPath.startsWith('file://')
                ? customPath
                : Gio.File.new_for_path(customPath).get_uri();
        }
        try {
            const bg = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
            const candidates = [
                bg.get_string('picture-uri-dark'),
                bg.get_string('picture-uri'),
            ];
            for (const uri of candidates) {
                if (isExistingUri(uri))
                    return uri;
            }
        } catch (_e) {
            // Ignorar.
        }
        return null;
    }

    _use24HourFormat() {
        const pref = this._settings?.get_string('screensaver-clock-24h') || 'auto';
        if (pref === '24h')
            return true;
        if (pref === '12h')
            return false;
        try {
            const s = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
            return s.get_string('clock-format') !== '12h';
        } catch (_e) {
            return true;
        }
    }

    _setCursorHidden(hidden) {
        try {
            const tracker = global.backend?.get_cursor_tracker?.();
            if (!tracker)
                return;
            if (hidden && !this._cursorInhibited && typeof tracker.inhibit_cursor_visibility === 'function') {
                tracker.inhibit_cursor_visibility();
                this._cursorInhibited = true;
            } else if (!hidden && this._cursorInhibited && typeof tracker.uninhibit_cursor_visibility === 'function') {
                tracker.uninhibit_cursor_visibility();
                this._cursorInhibited = false;
            }
        } catch (_e) {
            this._cursorInhibited = false;
        }
    }

    start({preview = false} = {}) {
        if (!this._enabled || !this._settings || this._active)
            return;

        this._callbacks.closeControlCenter?.();
        this._callbacks.closeIsland?.();
        this._callbacks.closeCalendar?.();

        const rawStyle = this._settings.get_string('screensaver-style') || 'drift';
        const style = SCREENSAVER_STYLE_IDS.includes(rawStyle) ? rawStyle : 'drift';
        const showClock = this._settings.get_boolean('screensaver-show-clock');
        const showDate = this._settings.get_boolean('screensaver-show-date');
        const showSeconds = this._settings.get_boolean('screensaver-show-seconds');
        const use24h = this._use24HourFormat();
        const speed = clamp(this._settings.get_int('screensaver-speed') / 100.0, 0.3, 2.5);
        const standbyNight = this._settings.get_string('screensaver-standby-night') || 'auto';
        const reduceMotion = this._settings.get_boolean('reduce-motion');
        const wallpaperUri = style === 'wallpaper' ? this._resolveWallpaperUri() : null;

        const monitors = Main.layoutManager.monitors ?? [];
        if (monitors.length === 0)
            return;

        this._active = true;
        this._isPreview = Boolean(preview);
        this._armed = false;
        this._armPointer = null;
        this._startUs = GLib.get_monotonic_time();

        if (style === 'standby' || style === 'clock')
            this._weather?.setConsumerActive('screensaver', true);

        const weatherSnap = this._weather?.getSnapshot() ?? null;
        let primaryOverlay = null;

        const effectiveStyle = style === 'wallpaper' && !wallpaperUri ? 'drift' : style;
        const usesAmbientBg = effectiveStyle === 'drift' || effectiveStyle === 'clock' || effectiveStyle === 'arabesque';
        this._lastFgRepaintMs = 0;

        for (let idx = 0; idx < monitors.length; idx++) {
            const mon = monitors[idx];
            const host = new St.Widget({
                layout_manager: new Clutter.FixedLayout(),
                reactive: true,
                can_focus: true,
                clip_to_allocation: true,
                style_class: 'winos-screensaver-host',
            });
            host.set_position(mon.x, mon.y);
            host.set_size(mon.width, mon.height);

            if (effectiveStyle === 'wallpaper' && wallpaperUri) {
                const bgActor = new St.Widget({
                    reactive: false,
                    style: `background-image: url("${wallpaperUri}"); background-size: cover;`,
                });
                bgActor.set_position(0, 0);
                bgActor.set_size(mon.width, mon.height);
                bgActor.set_pivot_point(0.5, 0.5);
                host.add_child(bgActor);
                this._wallpaperActors.push(bgActor);
            } else if (usesAmbientBg) {
                const bgCanvas = new AmbientBgCanvas({
                    style: effectiveStyle,
                    speed,
                });
                bgCanvas.set_position(0, 0);
                bgCanvas.set_size(AMBIENT_BG_W, AMBIENT_BG_H);
                bgCanvas.set_pivot_point(0, 0);
                bgCanvas.set_scale(mon.width / AMBIENT_BG_W, mon.height / AMBIENT_BG_H);
                host.add_child(bgCanvas);
                this._bgCanvases.push(bgCanvas);
            }

            const canvas = new ScreensaverCanvas({
                style: effectiveStyle,
                showClock,
                showDate,
                showSeconds,
                use24h,
                speed,
                standbyNight,
                weatherSnap,
            });
            canvas.set_position(0, 0);
            canvas.set_size(mon.width, mon.height);
            host.add_child(canvas);

            Main.uiGroup.add_child(host);
            Main.uiGroup.set_child_above_sibling(host, null);

            if (reduceMotion) {
                host.opacity = 255;
            } else {
                host.opacity = 0;
                host.ease({
                    opacity: 255,
                    duration: 550,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            }

            this._overlays.push(host);
            this._canvases.push(canvas);
            if (idx === Main.layoutManager.primaryIndex || !primaryOverlay)
                primaryOverlay = host;
        }

        // Captura global en global.stage para garantizar salida inmediata por teclado, clic o ratón
        // sin depender de qué actor tenga el foco de teclado.
        this._stageCaptureId = global.stage.connect('captured-event', (_stage, event) => {
            if (!this._active)
                return Clutter.EVENT_PROPAGATE;
            const type = event.type();
            if (type === Clutter.EventType.KEY_PRESS) {
                const keyval = event.get_key_symbol();
                if (!this._armed || isModifierOrCaptureKey(keyval))
                    return Clutter.EVENT_STOP;
                this.stop({lockIfConfigured: !this._isPreview});
                return Clutter.EVENT_STOP;
            }
            if (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.SCROLL) {
                if (!this._armed)
                    return Clutter.EVENT_STOP;
                this.stop({lockIfConfigured: !this._isPreview});
                return Clutter.EVENT_STOP;
            }
            if (type === Clutter.EventType.MOTION) {
                if (!this._armed)
                    return Clutter.EVENT_PROPAGATE;
                const [mx, my] = event.get_coords();
                if (!this._armPointer) {
                    this._armPointer = {x: mx, y: my};
                    return Clutter.EVENT_PROPAGATE;
                }
                const dx = mx - this._armPointer.x;
                const dy = my - this._armPointer.y;
                if (dx * dx + dy * dy >= MOVE_DISMISS_THRESHOLD_PX * MOVE_DISMISS_THRESHOLD_PX) {
                    this.stop({lockIfConfigured: !this._isPreview});
                    return Clutter.EVENT_STOP;
                }
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._setCursorHidden(true);
        primaryOverlay?.grab_key_focus();

        this._armTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ARM_GRACE_MS, () => {
            this._armTimerId = 0;
            this._armed = true;
            try {
                const [px, py] = global.get_pointer();
                this._armPointer = {x: px, y: py};
            } catch (_e) {
                this._armPointer = null;
            }
            return GLib.SOURCE_REMOVE;
        });

        // Bucle auto-reprogramado con GLib.PRIORITY_LOW: nunca satura la CPU ni bloquea eventos de entrada.
        const stepMs = reduceMotion || effectiveStyle === 'standby' ? 900 : 80;
        const fgIntervalMs = effectiveStyle === 'arabesque' ? 80 : (showSeconds ? 450 : 1000);
        const animateBg = !reduceMotion && (effectiveStyle === 'drift' || effectiveStyle === 'clock');

        const scheduleTick = () => {
            this._animTimerId = GLib.timeout_add(GLib.PRIORITY_LOW, stepMs, () => {
                this._animTimerId = 0;
                if (!this._active)
                    return GLib.SOURCE_REMOVE;

                const nowUs = GLib.get_monotonic_time();
                const elapsed = (nowUs - this._startUs) / 1000000.0;
                const nowMs = nowUs / 1000.0;

                if (animateBg) {
                    for (const bgc of this._bgCanvases)
                        bgc.setElapsed(elapsed);
                }

                if (this._lastFgRepaintMs === 0 || (nowMs - this._lastFgRepaintMs) >= fgIntervalMs) {
                    this._lastFgRepaintMs = nowMs;
                    const snap = this._weather?.getSnapshot() ?? null;
                    for (const c of this._canvases)
                        c.setFrame(elapsed, snap);
                }

                if (!reduceMotion && this._wallpaperActors.length > 0) {
                    const z = 1.04 + 0.05 * Math.sin(elapsed * 0.12 * speed);
                    for (const bg of this._wallpaperActors)
                        bg.set_scale(z, z);
                }

                if (this._active)
                    scheduleTick();
                return GLib.SOURCE_REMOVE;
            });
        };
        scheduleTick();

        this._logDebug(`Protector de pantalla iniciado (estilo=${effectiveStyle}, preview=${preview}).`);
    }

    stop({lockIfConfigured = false} = {}) {
        if (!this._active)
            return;
        this._active = false;
        this._armed = false;
        this._armPointer = null;

        if (this._stageCaptureId) {
            try {
                global.stage.disconnect(this._stageCaptureId);
            } catch (_e) {
                // Ignorar.
            }
            this._stageCaptureId = 0;
        }

        this._weather?.setConsumerActive('screensaver', false);

        if (this._armTimerId) {
            GLib.source_remove(this._armTimerId);
            this._armTimerId = 0;
        }
        if (this._animTimerId) {
            GLib.source_remove(this._animTimerId);
            this._animTimerId = 0;
        }

        this._setCursorHidden(false);

        for (const host of this._overlays) {
            try {
                host.remove_all_transitions();
                if (host.get_parent() === Main.uiGroup)
                    Main.uiGroup.remove_child(host);
                host.destroy();
            } catch (_e) {
                // Ignorar si ya fue destruido.
            }
        }
        this._overlays = [];
        this._bgCanvases = [];
        this._canvases = [];
        this._wallpaperActors = [];

        const shouldLock = lockIfConfigured && Boolean(this._settings?.get_boolean('screensaver-lock-on-exit'));
        if (shouldLock) {
            try {
                const sysActions = SystemActions.getDefault();
                if (sysActions.canLockScreen)
                    sysActions.activateLockScreen();
            } catch (_e) {
                // Ignorar.
            }
        }
    }

    applySettings(changedKey = null) {
        if (!this._enabled || !this._settings)
            return;
        if (changedKey === 'screensaver-preview-trigger') {
            if (this._active)
                this.stop({lockIfConfigured: false});
            else
                this.start({preview: true});
            return;
        }
        this._syncIdleWatch();
    }

    destroy() {
        this._enabled = false;
        this.stop({lockIfConfigured: false});
        this._clearIdleWatch();

        if (this._keybindingAdded) {
            try {
                Main.wm.removeKeybinding('toggle-screensaver');
            } catch (_e) {
                // Ignorar.
            }
            this._keybindingAdded = false;
        }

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
        this._idleMonitor = null;
        this._weather = null;
        this._callbacks = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
