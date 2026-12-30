// Dynamic Island Liquid Glass de WinOs-linux (Fase 2).
// Medidas y física fieles a docs/design-reference.md e isla-dinamica.png:
//   Reposo 20 px, Panel expandido ~420 px, Notificación ~440 px, Energía 280×48,
//   Portapapeles 340×48, radios concéntricos PanelRadius=34 / CardInset=16 / CardRadius=18,
//   RoundedBlurBackdrop + GlassRimOverlay (Soft = 0.35), resortes críticamente amortiguados (ζ = 1.0).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {
    RoundedBlurBackdrop,
    attachGlassRim,
    buildGlassSurfaceStyle,
} from '../core/glass.js';
import {formatMediaTime} from '../core/mpris.js';
import {FrameLoop, Spring} from '../core/springs.js';
import {
    ACCENTS,
    ISLAND,
    SPRINGS,
    TOPBAR,
    clamp,
    fontFamilyCss,
    rgba,
} from '../core/tokens.js';

const UPOWER_BUS = 'org.freedesktop.UPower';
const UPOWER_DISPLAY_PATH = '/org/freedesktop/UPower/devices/DisplayDevice';
const UPOWER_DEVICE_IFACE = 'org.freedesktop.UPower.Device';

// Estados estándar de UPower.Device.State
const UPOWER_STATE_CHARGING = 1;
const UPOWER_STATE_DISCHARGING = 2;
const UPOWER_STATE_FULLY_CHARGED = 4;
const UPOWER_STATE_PENDING_CHARGE = 5;

const DAY_NAMES_ES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTH_NAMES_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function unpackVariant(value) {
    if (value === null || value === undefined)
        return null;
    if (typeof value.recursiveUnpack === 'function')
        return value.recursiveUnpack();
    if (typeof value.deepUnpack === 'function')
        return value.deepUnpack();
    return value;
}

/**
 * Mini ecualizador de 3 barras dibujado en Cairo para la cápsula en reposo.
 */
const MiniEqualizer = GObject.registerClass(
class MiniEqualizer extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 14,
            height: 12,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._playing = false;
        this._phase = 0;
        this._color = ACCENTS.green.rgb;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    setState(playing, phase, rgb = ACCENTS.green.rgb) {
        this._playing = playing;
        this._phase = phase;
        this._color = rgb;
        this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const [r, g, b] = this._color;
            const barW = 2.4;
            const gap = 2.0;
            const totalW = barW * 3 + gap * 2;
            const startX = (w - totalW) * 0.5;
            const offsets = [0.0, 2.1, 4.2];

            cr.setSourceRGBA(r / 255, g / 255, b / 255, this._playing ? 0.96 : 0.45);
            for (let i = 0; i < 3; i++) {
                const amp = this._playing
                    ? 0.30 + 0.65 * (0.5 + 0.5 * Math.sin(this._phase + offsets[i]))
                    : 0.32;
                const bh = Math.max(3, h * amp);
                const x = startX + i * (barW + gap);
                const y = h - bh;
                cr.rectangle(x, y, barW, bh);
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

/**
 * Anillo de batería circular en Cairo para la cabecera del panel expandido (isla-dinamica.png).
 */
const BatteryRing = GObject.registerClass(
class BatteryRing extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 30,
            height: 30,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._percent = 100;
        this._charging = false;
        this._present = false;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    setBattery(present, percent, charging) {
        this._present = present;
        this._percent = clamp(Math.round(percent), 0, 100);
        this._charging = charging;
        this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const cx = w * 0.5;
            const cy = h * 0.5;
            const rad = Math.min(w, h) * 0.5 - 3.0;

            // Pista base translúcida
            cr.setLineWidth(2.6);
            cr.setSourceRGBA(1, 1, 1, 0.16);
            cr.arc(cx, cy, rad, 0, Math.PI * 2);
            cr.stroke();

            // Arco de carga
            let rgb = ACCENTS.green.rgb;
            if (!this._present)
                rgb = ACCENTS.ice.rgb;
            else if (!this._charging && this._percent <= 15)
                rgb = ACCENTS.red.rgb;
            else if (!this._charging && this._percent <= 25)
                rgb = ACCENTS.orange.rgb;

            const frac = this._present ? clamp(this._percent / 100, 0.04, 1.0) : 1.0;
            const start = -Math.PI * 0.5;
            const end = start + Math.PI * 2 * frac;
            cr.setLineCap(1); // CAIRO_LINE_CAP_ROUND
            cr.setSourceRGBA(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, 0.96);
            cr.arc(cx, cy, rad, start, end);
            cr.stroke();

            // Símbolo interior (rayo verde brillante al cargar o icono compacto de batería)
            cr.setLineWidth(1.4);
            if (this._charging) {
                cr.setSourceRGBA(
                    ACCENTS.green.rgb[0] / 255,
                    ACCENTS.green.rgb[1] / 255,
                    ACCENTS.green.rgb[2] / 255,
                    0.98
                );
                cr.moveTo(cx + 1.4, cy - 5.2);
                cr.lineTo(cx - 2.8, cy + 0.6);
                cr.lineTo(cx + 0.2, cy + 0.6);
                cr.lineTo(cx - 1.4, cy + 5.2);
                cr.lineTo(cx + 2.8, cy - 0.6);
                cr.lineTo(cx - 0.2, cy - 0.6);
                cr.closePath();
                cr.fill();
            } else {
                cr.setSourceRGBA(1, 1, 1, 0.92);
                const bw = 9.0;
                const bh = 5.4;
                cr.rectangle(cx - bw * 0.5 - 0.6, cy - bh * 0.5, bw, bh);
                cr.stroke();
                cr.rectangle(cx + bw * 0.5 - 0.2, cy - 1.4, 1.6, 2.8);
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

/**
 * Rayo verde compacto en Cairo para la cápsula en reposo cuando el equipo está cargando.
 */
const ChargingBoltGlyph = GObject.registerClass(
class ChargingBoltGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 10,
            height: 12,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const cx = w * 0.5;
            const cy = h * 0.5;
            cr.setSourceRGBA(
                ACCENTS.green.rgb[0] / 255,
                ACCENTS.green.rgb[1] / 255,
                ACCENTS.green.rgb[2] / 255,
                0.98
            );
            cr.moveTo(cx + 1.2, cy - 5.0);
            cr.lineTo(cx - 3.2, cy + 0.5);
            cr.lineTo(cx - 0.1, cy + 0.5);
            cr.lineTo(cx - 1.2, cy + 5.0);
            cr.lineTo(cx + 3.2, cy - 0.5);
            cr.lineTo(cx + 0.1, cy - 0.5);
            cr.closePath();
            cr.fill();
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

export class WinOsDynamicIsland {
    constructor(extension, settings, mpris, callbacks, logDebug) {
        this._extension = extension;
        this._settings = settings;
        this._mpris = mpris;
        this._callbacks = callbacks ?? {};
        this._logDebug = logDebug ?? (() => {});

        this._enabled = false;
        this._mode = 'idle'; // 'idle' | 'panel' | 'power' | 'volume' | 'copy' | 'notif'
        this._signals = [];
        this._notifSourceSignals = new Map();
        this._cancellable = null;
        this._keybindingAdded = false;

        // Estado multimedia (MPRIS2 compartido)
        this._mediaSnapshot = null;
        this._unsubMpris = null;
        this._pollingMedia = false;
        this._eqPhase = 0;
        this._eqTimeoutId = 0;

        // Estado energía (UPower DisplayDevice)
        this._upowerProxy = null;
        this._upowerChangedId = 0;
        this._battery = {
            present: false,
            percent: 100,
            state: 0,
            charging: false,
        };
        this._powerInitialized = false;
        this._lowWarned = false;
        this._critWarned = false;

        // Estado audio (Gvc.MixerControl singleton)
        this._mixer = null;
        this._mixerSink = null;
        this._mixerSignals = [];
        this._sinkSignals = [];
        this._volumeInitialized = false;
        this._syncingVolumeSlider = false;
        this._draggingVolumeSlider = false;
        this._lastVolumePct = -1;
        this._lastMuted = false;

        // Portapapeles (Meta.Selection owner-changed, sin leer contenido)
        this._selection = null;
        this._selectionSignalId = 0;
        this._lastClipboardEventUs = 0;

        // Temporizadores
        this._transientTimeoutId = 0;
        this._clockTimeoutId = 0;

        // Resortes críticamente amortiguados (ζ = 1.0, sin rebote)
        this._springW = new Spring(ISLAND.idleDotWidth);
        this._springH = new Spring(ISLAND.idleHeight);
        this._springY = new Spring(5);
        this._targetW = ISLAND.idleDotWidth;
        this._targetH = ISLAND.idleHeight;
        this._targetY = 5;
        this._lastCornerR = 10;
        this._blurActive = false;
        this._frameLoop = null;

        // Actores
        this._backdrop = null;
        this._stage = null;
        this._blurBackdrop = null;
        this._shell = null;
        this._rim = null;

        // Sub-vistas internas
        this._idleBox = null;
        this._idleDot = null;
        this._idleEq = null;
        this._idleBolt = null;
        this._idleLabel = null;

        this._toastBox = null;
        this._toastWell = null;
        this._toastIcon = null;
        this._toastTitle = null;
        this._toastSub = null;
        this._toastBarTrack = null;
        this._toastBarFill = null;

        this._panelBox = null;
        this._panelTimeLabel = null;
        this._panelDateLabel = null;
        this._batteryRing = null;
        this._batteryPctLabel = null;
        this._panelVolIcon = null;
        this._panelVolSlider = null;
        this._panelVolPct = null;
        this._mediaArtBin = null;
        this._mediaArtIcon = null;
        this._mediaTitleLabel = null;
        this._mediaArtistLabel = null;
        this._mediaTimeLabel = null;
        this._mediaProgTrack = null;
        this._mediaProgFill = null;
        this._mediaPrevBtn = null;
        this._mediaPlayBtn = null;
        this._mediaPlayIcon = null;
        this._mediaNextBtn = null;
    }

    get isExpanded() {
        return this._mode === 'panel';
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;
        this._cancellable = new Gio.Cancellable();

        this._buildActors();
        this._connectShellSignals();
        this._initMpris();
        this._initUPower();
        this._initVolume();
        this._initClipboardWatcher();
        this._initNotificationWatcher();
        this._registerKeybinding();

        this._frameLoop = new FrameLoop(dt => this._stepFrame(dt), this._stage);

        this.applySettings();
        this._snapToTarget();
        this._logDebug('Dynamic Island WinOs habilitada.');
    }

    _buildActors() {
        this._backdrop = new St.Widget({
            reactive: true,
            visible: false,
            style_class: 'winos-island-backdrop',
        });
        this._signals.push({
            obj: this._backdrop,
            id: this._backdrop.connect('button-press-event', () => {
                this.collapse();
                return Clutter.EVENT_STOP;
            }),
        });
        Main.uiGroup.add_child(this._backdrop);
        this._backdrop.hide();

        this._stage = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            clip_to_allocation: false,
            visible: false,
            style_class: 'winos-island-stage',
        });
        this._signals.push({
            obj: this._stage,
            id: this._stage.connect('destroy', () => {
                this._enabled = false;
                this._frameLoop?.stop();
                this._stage = null;
                this._shell = null;
            }),
        });

        this._blurBackdrop = new RoundedBlurBackdrop();
        this._stage.add_child(this._blurBackdrop.actor);

        this._shell = new St.BoxLayout({
            vertical: true,
            reactive: true,
            can_focus: true,
            clip_to_allocation: true,
            style_class: 'winos-island-shell',
        });
        this._signals.push({
            obj: this._shell,
            id: this._shell.connect('button-press-event', (_actor, event) => {
                if (event.get_button() !== Clutter.BUTTON_PRIMARY)
                    return Clutter.EVENT_PROPAGATE;
                if (this._mode === 'panel')
                    return Clutter.EVENT_PROPAGATE;
                this.expand();
                return Clutter.EVENT_STOP;
            }),
        });
        this._signals.push({
            obj: this._shell,
            id: this._shell.connect('key-press-event', (_actor, event) => {
                if (event.get_key_symbol() === Clutter.KEY_Escape) {
                    this.collapse();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._stage.add_child(this._shell);

        this._rim = attachGlassRim(this._stage, this._shell, {
            radius: 10,
            opacity: ISLAND.rimSoft,
            enabled: false,
        });

        this._buildIdleView();
        this._buildToastView();
        this._buildPanelView();

        Main.uiGroup.add_child(this._stage);
        this._stage.hide();
    }

    _buildIdleView() {
        this._idleBox = new St.BoxLayout({
            style_class: 'winos-island-idle-box',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._idleDot = new St.Widget({
            style_class: 'winos-island-idle-dot',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._idleEq = new MiniEqualizer();
        this._idleEq.visible = false;

        this._idleBolt = new ChargingBoltGlyph();
        this._idleBolt.visible = false;

        this._idleLabel = new St.Label({
            text: '',
            style_class: 'winos-island-idle-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._idleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._idleLabel.visible = false;

        this._idleBox.add_child(this._idleDot);
        this._idleBox.add_child(this._idleEq);
        this._idleBox.add_child(this._idleBolt);
        this._idleBox.add_child(this._idleLabel);
        this._shell.add_child(this._idleBox);
    }

    _buildToastView() {
        this._toastBox = new St.BoxLayout({
            style_class: 'winos-island-toast-box',
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });

        this._toastWell = new St.Bin({
            style_class: 'winos-island-toast-well',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._toastIcon = new St.Icon({
            icon_name: 'dialog-information-symbolic',
            icon_size: 16,
            style_class: 'winos-island-toast-icon',
        });
        this._toastWell.set_child(this._toastIcon);

        const textCol = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'winos-island-toast-text',
        });

        this._toastTitle = new St.Label({
            text: '',
            style_class: 'winos-island-toast-title',
        });
        this._toastTitle.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        this._toastSub = new St.Label({
            text: '',
            style_class: 'winos-island-toast-sub',
        });
        this._toastSub.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        this._toastBarTrack = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            style_class: 'winos-island-progress-track',
            x_expand: true,
            height: 4,
            visible: false,
        });
        this._toastBarFill = new St.Widget({
            style_class: 'winos-island-progress-fill',
            height: 4,
            width: 0,
        });
        this._toastBarTrack.add_child(this._toastBarFill);

        textCol.add_child(this._toastTitle);
        textCol.add_child(this._toastSub);
        textCol.add_child(this._toastBarTrack);

        this._toastBox.add_child(this._toastWell);
        this._toastBox.add_child(textCol);
        this._shell.add_child(this._toastBox);
    }

    _buildPanelView() {
        this._panelBox = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-island-panel-box',
            x_expand: true,
            y_expand: true,
            visible: false,
        });

        // 1. Cabecera: reloj + fecha a la izquierda, anillo de batería a la derecha (isla-dinamica.png)
        const header = new St.BoxLayout({
            style_class: 'winos-island-header',
            x_expand: true,
        });

        const clockCol = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._panelTimeLabel = new St.Label({
            text: '00:00',
            style_class: 'winos-island-clock-time',
        });
        this._panelDateLabel = new St.Label({
            text: '',
            style_class: 'winos-island-clock-date',
        });
        clockCol.add_child(this._panelTimeLabel);
        clockCol.add_child(this._panelDateLabel);

        const batCol = new St.BoxLayout({
            vertical: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'winos-island-battery-col',
        });
        this._batteryRing = new BatteryRing();
        this._batteryPctLabel = new St.Label({
            text: '',
            style_class: 'winos-island-battery-pct',
            x_align: Clutter.ActorAlign.CENTER,
        });
        batCol.add_child(this._batteryRing);
        batCol.add_child(this._batteryPctLabel);

        header.add_child(clockCol);
        header.add_child(batCol);
        this._panelBox.add_child(header);

        // 2. Fila compacta de volumen + accesos rápidos
        const toolsRow = new St.BoxLayout({
            style_class: 'winos-island-tools-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const muteBtn = new St.Button({
            style_class: 'winos-island-mini-btn',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._panelVolIcon = new St.Icon({
            icon_name: 'audio-volume-medium-symbolic',
            icon_size: 15,
            style_class: 'winos-island-mini-icon',
        });
        muteBtn.set_child(this._panelVolIcon);
        this._signals.push({
            obj: muteBtn,
            id: muteBtn.connect('clicked', () => this._toggleMute()),
        });

        this._panelVolSlider = new Slider(0.5);
        this._panelVolSlider.add_style_class_name('winos-cc-slider');
        this._panelVolSlider.x_expand = true;
        this._panelVolSlider.y_align = Clutter.ActorAlign.CENTER;
        this._signals.push({
            obj: this._panelVolSlider,
            id: this._panelVolSlider.connect('drag-begin', () => {
                this._draggingVolumeSlider = true;
            }),
        });
        this._signals.push({
            obj: this._panelVolSlider,
            id: this._panelVolSlider.connect('drag-end', () => {
                this._draggingVolumeSlider = false;
            }),
        });
        this._signals.push({
            obj: this._panelVolSlider,
            id: this._panelVolSlider.connect('notify::value', () => {
                if (this._syncingVolumeSlider)
                    return;
                this._applyVolumeValue(this._panelVolSlider.value);
            }),
        });

        this._panelVolPct = new St.Label({
            text: '50 %',
            style_class: 'winos-island-vol-pct',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const ccBtn = new St.Button({
            style_class: 'winos-island-chip-btn',
            label: 'Control',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._signals.push({
            obj: ccBtn,
            id: ccBtn.connect('clicked', () => {
                this.collapse();
                this._callbacks.openControlCenter?.();
            }),
        });

        const closeBtn = new St.Button({
            style_class: 'winos-island-mini-btn',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        closeBtn.set_child(new St.Icon({
            icon_name: 'window-close-symbolic',
            icon_size: 13,
            style_class: 'winos-island-mini-icon',
        }));
        this._signals.push({
            obj: closeBtn,
            id: closeBtn.connect('clicked', () => this.collapse()),
        });

        toolsRow.add_child(muteBtn);
        toolsRow.add_child(this._panelVolSlider);
        toolsRow.add_child(this._panelVolPct);
        toolsRow.add_child(ccBtn);
        toolsRow.add_child(closeBtn);
        this._panelBox.add_child(toolsRow);

        // 3. Tarjeta concéntrica de multimedia MPRIS2 (CardRadius = 18 px)
        const mediaCard = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-island-card',
            x_expand: true,
        });

        const mediaTop = new St.BoxLayout({
            style_class: 'winos-island-media-top',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._mediaArtBin = new St.Bin({
            style_class: 'winos-island-media-art',
            width: 44,
            height: 44,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._mediaArtIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 22,
            style_class: 'winos-island-media-art-icon',
        });
        this._mediaArtBin.set_child(this._mediaArtIcon);

        const mediaMeta = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'winos-island-media-meta',
        });
        this._mediaTitleLabel = new St.Label({
            text: 'Sin reproducción',
            style_class: 'winos-island-media-title',
        });
        this._mediaTitleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._mediaArtistLabel = new St.Label({
            text: 'Listo para MPRIS2',
            style_class: 'winos-island-media-artist',
        });
        this._mediaArtistLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        mediaMeta.add_child(this._mediaTitleLabel);
        mediaMeta.add_child(this._mediaArtistLabel);

        const controls = new St.BoxLayout({
            style_class: 'winos-island-media-controls',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._mediaPrevBtn = new St.Button({
            style_class: 'winos-island-media-btn',
            can_focus: false,
        });
        this._mediaPrevBtn.set_child(new St.Icon({
            icon_name: 'media-skip-backward-symbolic',
            icon_size: 15,
            style_class: 'winos-island-mini-icon',
        }));
        this._signals.push({
            obj: this._mediaPrevBtn,
            id: this._mediaPrevBtn.connect('clicked', () => this._mpris?.previous()),
        });

        this._mediaPlayBtn = new St.Button({
            style_class: 'winos-island-media-play-btn',
            can_focus: false,
        });
        this._mediaPlayIcon = new St.Icon({
            icon_name: 'media-playback-start-symbolic',
            icon_size: 16,
            style_class: 'winos-island-mini-icon',
        });
        this._mediaPlayBtn.set_child(this._mediaPlayIcon);
        this._signals.push({
            obj: this._mediaPlayBtn,
            id: this._mediaPlayBtn.connect('clicked', () => this._mpris?.playPause()),
        });

        this._mediaNextBtn = new St.Button({
            style_class: 'winos-island-media-btn',
            can_focus: false,
        });
        this._mediaNextBtn.set_child(new St.Icon({
            icon_name: 'media-skip-forward-symbolic',
            icon_size: 15,
            style_class: 'winos-island-mini-icon',
        }));
        this._signals.push({
            obj: this._mediaNextBtn,
            id: this._mediaNextBtn.connect('clicked', () => this._mpris?.next()),
        });

        controls.add_child(this._mediaPrevBtn);
        controls.add_child(this._mediaPlayBtn);
        controls.add_child(this._mediaNextBtn);

        mediaTop.add_child(this._mediaArtBin);
        mediaTop.add_child(mediaMeta);
        mediaTop.add_child(controls);
        mediaCard.add_child(mediaTop);

        // Barra de progreso + tiempos de pista
        const progRow = new St.BoxLayout({
            style_class: 'winos-island-media-prog-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._mediaProgTrack = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            style_class: 'winos-island-progress-track',
            x_expand: true,
            height: 4,
        });
        this._mediaProgFill = new St.Widget({
            style_class: 'winos-island-progress-fill',
            height: 4,
            width: 0,
        });
        this._mediaProgTrack.add_child(this._mediaProgFill);

        this._mediaTimeLabel = new St.Label({
            text: '',
            style_class: 'winos-island-media-time',
            y_align: Clutter.ActorAlign.CENTER,
        });

        progRow.add_child(this._mediaProgTrack);
        progRow.add_child(this._mediaTimeLabel);
        this._mediaProgRow = progRow;
        this._mediaProgRow.visible = false;
        mediaCard.add_child(progRow);

        this._panelBox.add_child(mediaCard);
        this._shell.add_child(this._panelBox);
    }

    _connectShellSignals() {
        this._signals.push({
            obj: Main.layoutManager,
            id: Main.layoutManager.connect('monitors-changed', () => {
                this._computeTargets();
                this._snapToTarget();
            }),
        });

        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('showing', () => {
                this.collapse();
                if (this._stage)
                    this._stage.visible = false;
            }),
        });

        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('hiding', () => {
                if (this._stage && this._settings?.get_boolean('island-enabled')) {
                    this._stage.visible = true;
                    this._computeTargets();
                    this._snapToTarget();
                }
            }),
        });
    }

    _registerKeybinding() {
        try {
            Main.wm.addKeybinding(
                'toggle-dynamic-island',
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL,
                () => this.toggle()
            );
            this._keybindingAdded = true;
        } catch (e) {
            this._logDebug(`No se pudo registrar el atajo de Dynamic Island: ${e.message}`);
        }
    }

    _initMpris() {
        if (!this._mpris)
            return;
        this._unsubMpris = this._mpris.subscribe(snapshot => {
            this._mediaSnapshot = snapshot;
            this._syncMediaUI();
            if (this._mode === 'idle') {
                this._computeTargets();
                this._wakeLoop();
            }
        });
        this._mediaSnapshot = this._mpris.getActivePlayer();
        this._syncMediaUI();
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
                        this._readBatteryState(true);
                    });
                    this._readBatteryState(false);
                } catch (e) {
                    this._logDebug(`UPower DisplayDevice no disponible: ${e.message}`);
                }
            }
        );
    }

    _readBatteryState(emitToast) {
        if (!this._upowerProxy || !this._enabled)
            return;

        const present = Boolean(unpackVariant(this._upowerProxy.get_cached_property('IsPresent')));
        const rawPct = unpackVariant(this._upowerProxy.get_cached_property('Percentage'));
        const state = Number(unpackVariant(this._upowerProxy.get_cached_property('State')) ?? 0);
        const percent = typeof rawPct === 'number' && Number.isFinite(rawPct) ? Math.round(rawPct) : 100;
        const charging = state === UPOWER_STATE_CHARGING ||
            state === UPOWER_STATE_FULLY_CHARGED ||
            state === UPOWER_STATE_PENDING_CHARGE;

        const prevCharging = this._battery.charging;
        const prevPresent = this._battery.present;
        this._battery = {present, percent, state, charging};
        this._syncBatteryUI();

        if (!this._powerInitialized) {
            this._powerInitialized = true;
            this._lowWarned = percent <= 20;
            this._critWarned = percent <= 10;
            return;
        }

        if (!emitToast || !present || !this._settings?.get_boolean('island-show-power'))
            return;

        if (prevPresent && charging !== prevCharging) {
            if (charging) {
                this._lowWarned = false;
                this._critWarned = false;
                this._showTransient('power', {
                    iconName: 'battery-good-charging-symbolic',
                    title: state === UPOWER_STATE_FULLY_CHARGED ? 'Batería cargada' : 'Cargando batería',
                    subtitle: `${percent} % · Adaptador conectado`,
                    accentRgb: ACCENTS.green.rgb,
                    progress: percent / 100,
                    durationMs: ISLAND.powerTimeoutMs,
                });
            } else {
                this._showTransient('power', {
                    iconName: 'battery-good-symbolic',
                    title: 'Cargador desconectado',
                    subtitle: `${percent} % restante`,
                    accentRgb: ACCENTS.ice.rgb,
                    progress: percent / 100,
                    durationMs: ISLAND.powerTimeoutMs,
                });
            }
            return;
        }

        if (!charging && state === UPOWER_STATE_DISCHARGING) {
            if (percent <= 10 && !this._critWarned) {
                this._critWarned = true;
                this._lowWarned = true;
                this._showTransient('power', {
                    iconName: 'battery-caution-symbolic',
                    title: 'Batería crítica',
                    subtitle: `${percent} % · Conecta el cargador`,
                    accentRgb: ACCENTS.red.rgb,
                    progress: percent / 100,
                    durationMs: ISLAND.critBatteryTimeoutMs,
                });
            } else if (percent <= 20 && !this._lowWarned) {
                this._lowWarned = true;
                this._showTransient('power', {
                    iconName: 'battery-low-symbolic',
                    title: 'Batería baja',
                    subtitle: `${percent} % restante`,
                    accentRgb: ACCENTS.orange.rgb,
                    progress: percent / 100,
                    durationMs: ISLAND.lowBatteryTimeoutMs,
                });
            }
        }
    }

    _initVolume() {
        try {
            this._mixer = Volume.getMixerControl();
            this._mixerSignals.push(
                this._mixer.connect('default-sink-changed', () => this._attachDefaultSink(false)),
                this._mixer.connect('state-changed', () => this._attachDefaultSink(false))
            );
            this._attachDefaultSink(false);
        } catch (e) {
            this._logDebug(`Control de volumen Gvc no disponible en Dynamic Island: ${e.message}`);
        }
    }

    _detachDefaultSink() {
        if (this._mixerSink) {
            for (const id of this._sinkSignals) {
                try {
                    this._mixerSink.disconnect(id);
                } catch (_e) {
                    // Ignorar si ya fue liberado.
                }
            }
        }
        this._sinkSignals = [];
        this._mixerSink = null;
    }

    _attachDefaultSink(emitToast) {
        this._detachDefaultSink();
        if (!this._mixer)
            return;

        const sink = this._mixer.get_default_sink();
        if (!sink) {
            this._syncVolumeUI(0, true);
            return;
        }

        this._mixerSink = sink;
        this._sinkSignals.push(
            sink.connect('notify::volume', () => this._onVolumeChanged(true)),
            sink.connect('notify::is-muted', () => this._onVolumeChanged(true))
        );
        this._onVolumeChanged(emitToast);
    }

    _onVolumeChanged(emitToast) {
        if (!this._mixer || !this._mixerSink || !this._enabled)
            return;

        const maxNorm = this._mixer.get_vol_max_norm() || 65536;
        const muted = Boolean(this._mixerSink.is_muted);
        const ratio = muted ? 0 : clamp(this._mixerSink.volume / maxNorm, 0, 1);
        const pct = Math.round(ratio * 100);

        this._syncVolumeUI(ratio, muted);

        if (!this._volumeInitialized) {
            this._volumeInitialized = true;
            this._lastVolumePct = pct;
            this._lastMuted = muted;
            return;
        }

        if (pct === this._lastVolumePct && muted === this._lastMuted)
            return;

        this._lastVolumePct = pct;
        this._lastMuted = muted;

        if (
            !emitToast ||
            this._draggingVolumeSlider ||
            this._mode === 'panel' ||
            !this._settings?.get_boolean('island-show-volume')
        )
            return;

        const iconName = this._volumeIconName(ratio, muted);
        this._showTransient('volume', {
            iconName,
            title: muted ? 'Sonido silenciado' : 'Volumen',
            subtitle: muted ? '0 %' : `${pct} %`,
            accentRgb: muted ? ACCENTS.graphite.rgb : ACCENTS.blue.rgb,
            progress: ratio,
            durationMs: ISLAND.volumeTimeoutMs,
        });
    }

    _volumeIconName(ratio, muted) {
        if (muted || ratio <= 0.001)
            return 'audio-volume-muted-symbolic';
        if (ratio < 0.34)
            return 'audio-volume-low-symbolic';
        if (ratio < 0.67)
            return 'audio-volume-medium-symbolic';
        return 'audio-volume-high-symbolic';
    }

    _syncVolumeUI(ratio, muted) {
        if (!this._panelVolSlider || !this._panelVolIcon || !this._panelVolPct)
            return;

        this._panelVolIcon.icon_name = this._volumeIconName(ratio, muted);
        this._panelVolPct.text = muted ? '0 %' : `${Math.round(ratio * 100)} %`;

        if (!this._draggingVolumeSlider) {
            this._syncingVolumeSlider = true;
            try {
                this._panelVolSlider.value = ratio;
            } finally {
                this._syncingVolumeSlider = false;
            }
        }
    }

    _applyVolumeValue(value) {
        if (!this._mixer || !this._mixerSink)
            return;
        const maxNorm = this._mixer.get_vol_max_norm() || 65536;
        const clamped = clamp(value, 0, 1);
        const raw = Math.round(clamped * maxNorm);
        this._mixerSink.volume = raw;
        if (raw === 0)
            this._mixerSink.change_is_muted(true);
        else if (this._mixerSink.is_muted)
            this._mixerSink.change_is_muted(false);
        this._mixerSink.push_volume();
    }

    _toggleMute() {
        if (!this._mixer || !this._mixerSink)
            return;
        const muted = Boolean(this._mixerSink.is_muted);
        if (muted && this._mixerSink.volume === 0) {
            this._mixerSink.volume = Math.round(0.25 * (this._mixer.get_vol_max_norm() || 65536));
            this._mixerSink.push_volume();
        }
        this._mixerSink.change_is_muted(!muted);
    }

    _initClipboardWatcher() {
        try {
            const selection = global.display?.get_selection?.();
            if (!selection || Meta.SelectionType?.SELECTION_CLIPBOARD === undefined)
                return;
            this._selection = selection;
            this._selectionSignalId = selection.connect('owner-changed', (_sel, selType, source) => {
                if (!this._enabled || !source)
                    return;
                if (selType !== Meta.SelectionType.SELECTION_CLIPBOARD)
                    return;
                if (!this._settings?.get_boolean('island-show-clipboard'))
                    return;
                if (this._mode === 'panel')
                    return;

                const nowUs = GLib.get_monotonic_time();
                if (nowUs - this._lastClipboardEventUs < 300000)
                    return;
                this._lastClipboardEventUs = nowUs;

                // Aviso discreto sin leer ni almacenar contenido sensible del portapapeles.
                this._showTransient('copy', {
                    iconName: 'edit-copy-symbolic',
                    title: 'Copiado al portapapeles',
                    subtitle: 'Contenido listo para pegar',
                    accentRgb: ACCENTS.ice.rgb,
                    progress: -1,
                    durationMs: ISLAND.copyTimeoutMs,
                });
            });
        } catch (e) {
            this._logDebug(`Observador de portapapeles no disponible: ${e.message}`);
        }
    }

    _initNotificationWatcher() {
        try {
            const tray = Main.messageTray;
            if (!tray)
                return;
            const attachSource = source => {
                if (!source || this._notifSourceSignals.has(source))
                    return;
                const sigIds = [];
                try {
                    sigIds.push(source.connect('notification-added', (_s, notif) => {
                        this._onDesktopNotification(source, notif);
                    }));
                    sigIds.push(source.connect('destroy', () => {
                        this._detachNotificationSource(source);
                    }));
                    this._notifSourceSignals.set(source, sigIds);
                } catch (_e) {
                    // Ignorar fuentes incompatibles.
                }
            };

            if (typeof tray.getSources === 'function') {
                for (const s of tray.getSources())
                    attachSource(s);
            }
            this._signals.push({
                obj: tray,
                id: tray.connect('source-added', (_t, source) => attachSource(source)),
            });
            this._signals.push({
                obj: tray,
                id: tray.connect('source-removed', (_t, source) => this._detachNotificationSource(source)),
            });
        } catch (e) {
            this._logDebug(`Observador de notificaciones no disponible: ${e.message}`);
        }
    }

    _detachNotificationSource(source) {
        const ids = this._notifSourceSignals.get(source);
        if (!ids)
            return;
        for (const id of ids) {
            try {
                source.disconnect(id);
            } catch (_e) {
                // La fuente pudo destruirse.
            }
        }
        this._notifSourceSignals.delete(source);
    }

    _onDesktopNotification(source, notif) {
        if (
            !this._enabled ||
            !this._settings?.get_boolean('island-enabled') ||
            !this._settings?.get_boolean('island-show-notifications') ||
            this._mode === 'panel' ||
            Main.overview.visible
        )
            return;

        const title = notif?.title || source?.title || 'Notificación';
        const body = notif?.body || source?.title || '';
        const iconName = source?.iconName || 'preferences-system-notifications-symbolic';

        this._showTransient('notif', {
            iconName,
            title,
            subtitle: body,
            accentRgb: ACCENTS.blue.rgb,
            progress: -1,
            durationMs: ISLAND.notifTimeoutMs,
        });
    }

    _showTransient(mode, {iconName, title, subtitle, accentRgb, progress, durationMs}) {
        if (!this._enabled || !this._settings?.get_boolean('island-enabled') || Main.overview.visible)
            return;
        if (this._mode === 'panel')
            return;

        this._cancelTransientTimer();
        this._mode = mode;

        this._toastIcon.icon_name = iconName || 'dialog-information-symbolic';
        this._toastWell.set_style(
            `background-color: ${rgba(accentRgb || ACCENTS.blue.rgb, 0.24)}; ` +
            `border: 1px solid ${rgba(accentRgb || ACCENTS.blue.rgb, 0.42)};`
        );
        this._toastTitle.text = title || '';
        this._toastSub.text = subtitle || '';
        this._toastSub.visible = Boolean(subtitle && subtitle.length > 0);

        if (typeof progress === 'number' && progress >= 0) {
            this._toastBarTrack.visible = true;
            this._toastBarFill.set_style(`background-color: ${rgba(accentRgb || ACCENTS.blue.rgb, 0.94)};`);
            this._toastProgressRatio = clamp(progress, 0, 1);
        } else {
            this._toastBarTrack.visible = false;
            this._toastProgressRatio = -1;
        }

        this._syncSubViews();
        this._applyShellStyle();
        this._computeTargets();
        this._wakeLoop();

        this._transientTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, durationMs || 3000, () => {
            this._transientTimeoutId = 0;
            if (this._enabled && this._mode !== 'panel') {
                this._mode = 'idle';
                this._syncSubViews();
                this._applyShellStyle();
                this._computeTargets();
                this._wakeLoop();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelTransientTimer() {
        if (this._transientTimeoutId) {
            GLib.source_remove(this._transientTimeoutId);
            this._transientTimeoutId = 0;
        }
    }

    toggle() {
        if (!this._enabled || !this._settings?.get_boolean('island-enabled'))
            return;
        if (this._mode === 'panel')
            this.collapse();
        else
            this.expand();
    }

    expand() {
        if (!this._enabled || !this._settings?.get_boolean('island-enabled') || Main.overview.visible)
            return;

        this._callbacks.closeControlCenter?.();
        this._callbacks.closeCalendar?.();
        this._cancelTransientTimer();
        this._mode = 'panel';

        this._syncClockUI();
        this._syncBatteryUI();
        this._syncMediaUI();
        this._startClockTimer();
        this._setMediaPolling(true);

        const monitor = Main.layoutManager.primaryMonitor;
        if (monitor && this._backdrop) {
            this._backdrop.set_position(monitor.x, monitor.y);
            this._backdrop.set_size(monitor.width, monitor.height);
            Main.uiGroup.set_child_above_sibling(this._backdrop, null);
            this._backdrop.show();
        }
        if (this._stage)
            Main.uiGroup.set_child_above_sibling(this._stage, this._backdrop);

        this._syncSubViews();
        this._applyShellStyle();
        this._computeTargets();
        this._wakeLoop();
        this._shell?.grab_key_focus();
    }

    collapse() {
        if (this._mode !== 'panel')
            return;

        this._mode = 'idle';
        this._stopClockTimer();
        this._setMediaPolling(false);
        this._backdrop?.hide();

        this._syncSubViews();
        this._applyShellStyle();
        this._computeTargets();
        this._wakeLoop();
    }

    _setMediaPolling(active) {
        if (this._pollingMedia === active)
            return;
        this._pollingMedia = active;
        this._mpris?.setPositionPolling(active);
    }

    _startClockTimer() {
        this._stopClockTimer();
        this._clockTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 15, () => {
            if (!this._enabled || this._mode !== 'panel') {
                this._clockTimeoutId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._syncClockUI();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopClockTimer() {
        if (this._clockTimeoutId) {
            GLib.source_remove(this._clockTimeoutId);
            this._clockTimeoutId = 0;
        }
    }

    _syncClockUI() {
        if (!this._panelTimeLabel || !this._panelDateLabel)
            return;
        const now = GLib.DateTime.new_now_local();
        if (!now)
            return;
        this._panelTimeLabel.text = now.format('%H:%M') ?? '00:00';
        const dow = DAY_NAMES_ES[now.get_day_of_week() % 7] ?? '';
        const day = now.get_day_of_month();
        const mon = MONTH_NAMES_ES[now.get_month() - 1] ?? '';
        this._panelDateLabel.text = `${dow} ${day} ${mon}`;
    }

    _syncBatteryUI() {
        const {present, percent, charging} = this._battery;
        if (this._batteryRing && this._batteryPctLabel) {
            this._batteryRing.setBattery(present, percent, charging);
            if (present && charging) {
                this._batteryPctLabel.text = `${percent}%`;
                this._batteryPctLabel.set_style('color: rgba(48, 209, 88, 0.98);');
            } else {
                this._batteryPctLabel.text = present ? `${percent}%` : 'CA';
                this._batteryPctLabel.set_style(null);
            }
        }
        this._syncIdleBadge();
        if (this._mode === 'idle') {
            this._computeTargets();
            this._wakeLoop();
        }
    }

    _syncIdleBadge() {
        if (!this._idleDot || !this._idleEq || !this._idleBolt || !this._idleLabel)
            return;

        const showMedia = this._settings?.get_boolean('island-show-media') ?? true;
        const snap = showMedia ? this._mediaSnapshot : null;
        const hasMedia = Boolean(snap && (snap.isPlaying || snap.status === 'Paused'));

        if (hasMedia) {
            this._idleDot.visible = false;
            this._idleBolt.visible = false;
            this._idleEq.visible = true;
            this._idleEq.setState(snap.isPlaying, this._eqPhase, snap.isPlaying ? ACCENTS.green.rgb : ACCENTS.ice.rgb);
            this._idleLabel.text = snap.title || snap.identity;
            this._idleLabel.set_style(null);
            this._idleLabel.visible = true;
            this._syncEqualizerTimer(snap.isPlaying);
            return;
        }

        this._syncEqualizerTimer(false);
        this._idleEq.visible = false;

        const showPower = this._settings?.get_boolean('island-show-power') ?? true;
        if (showPower && this._battery.present && this._battery.charging) {
            this._idleDot.visible = false;
            this._idleBolt.visible = true;
            this._idleLabel.text = `${this._battery.percent}%`;
            this._idleLabel.set_style('color: rgba(48, 209, 88, 0.98); font-weight: 600;');
            this._idleLabel.visible = true;
            return;
        }

        this._idleBolt.visible = false;
        this._idleLabel.visible = false;
        this._idleLabel.set_style(null);
        this._idleDot.visible = true;
    }

    _syncMediaUI() {
        const showMedia = this._settings?.get_boolean('island-show-media') ?? true;
        const snap = showMedia ? this._mediaSnapshot : null;

        this._syncIdleBadge();

        // Tarjeta multimedia expandida
        if (!this._mediaTitleLabel)
            return;

        if (!snap) {
            this._mediaArtIcon.gicon = null;
            this._mediaArtIcon.icon_name = 'audio-x-generic-symbolic';
            this._mediaArtIcon.icon_size = 22;
            this._mediaTitleLabel.text = 'Sin reproducción';
            this._mediaArtistLabel.text = 'Listo para MPRIS2';
            this._mediaPlayIcon.icon_name = 'media-playback-start-symbolic';
            this._mediaPrevBtn.reactive = false;
            this._mediaPlayBtn.reactive = false;
            this._mediaNextBtn.reactive = false;
            this._mediaPrevBtn.opacity = 110;
            this._mediaPlayBtn.opacity = 130;
            this._mediaNextBtn.opacity = 110;
            this._mediaProgRow.visible = false;
            return;
        }

        if (snap.artFile) {
            this._mediaArtIcon.gicon = new Gio.FileIcon({file: snap.artFile});
            this._mediaArtIcon.icon_size = 42;
        } else {
            this._mediaArtIcon.gicon = null;
            this._mediaArtIcon.icon_name = 'audio-x-generic-symbolic';
            this._mediaArtIcon.icon_size = 22;
        }

        this._mediaTitleLabel.text = snap.title || snap.identity;
        this._mediaArtistLabel.text = snap.artist || snap.identity;
        this._mediaPlayIcon.icon_name = snap.isPlaying
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';

        this._mediaPrevBtn.reactive = snap.canGoPrevious;
        this._mediaPlayBtn.reactive = snap.canPlay || snap.canPause;
        this._mediaNextBtn.reactive = snap.canGoNext;
        this._mediaPrevBtn.opacity = snap.canGoPrevious ? 255 : 100;
        this._mediaPlayBtn.opacity = 255;
        this._mediaNextBtn.opacity = snap.canGoNext ? 255 : 100;

        if (snap.lengthUs > 0) {
            this._mediaProgRow.visible = true;
            const frac = clamp(snap.positionUs / snap.lengthUs, 0, 1);
            this._mediaTimeLabel.text = `${formatMediaTime(snap.positionUs)} / ${formatMediaTime(snap.lengthUs)}`;
            const trackW = Math.max(80, Math.round(this._targetW - 140));
            this._mediaProgFill.set_size(Math.round(trackW * frac), 4);
        } else {
            this._mediaProgRow.visible = false;
        }
    }

    _syncEqualizerTimer(playing) {
        const reduceMotion = this._settings?.get_boolean('reduce-motion') ?? false;
        const shouldRun = playing && !reduceMotion && this._enabled && this._settings?.get_boolean('island-enabled');
        if (shouldRun && !this._eqTimeoutId) {
            this._eqTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
                if (!this._enabled || !this._mediaSnapshot?.isPlaying) {
                    this._eqTimeoutId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._eqPhase = (this._eqPhase + 0.65) % (Math.PI * 2);
                if (this._mode === 'idle' && this._idleEq?.visible)
                    this._idleEq.setState(true, this._eqPhase, ACCENTS.green.rgb);
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!shouldRun && this._eqTimeoutId) {
            GLib.source_remove(this._eqTimeoutId);
            this._eqTimeoutId = 0;
        }
    }

    _syncSubViews() {
        const isIdle = this._mode === 'idle';
        const isPanel = this._mode === 'panel';
        const isToast = !isIdle && !isPanel;

        if (this._idleBox)
            this._idleBox.visible = isIdle;
        if (this._toastBox)
            this._toastBox.visible = isToast;
        if (this._panelBox)
            this._panelBox.visible = isPanel;
    }

    _getConfig() {
        const topbarEnabled = this._settings.get_boolean('topbar-enabled');
        const topbarHeight = topbarEnabled
            ? clamp(this._settings.get_int('topbar-height'), TOPBAR.minHeight, TOPBAR.maxHeight)
            : TOPBAR.baseHeight;
        return {
            enabled: this._settings.get_boolean('island-enabled'),
            showMedia: this._settings.get_boolean('island-show-media'),
            sizePct: clamp(this._settings.get_int('island-size'), 80, 150),
            reduceMotion: this._settings.get_boolean('reduce-motion'),
            styleMode: this._settings.get_string('glass-style-mode') || 'clear',
            opacityPct: this._settings.get_int('glass-opacity'),
            liveBlurWanted: this._settings.get_boolean('glass-live-blur'),
            blurStrength: this._settings.get_int('glass-blur-strength'),
            rimEnabled: this._settings.get_boolean('glass-rim-enabled'),
            topbarHeight,
        };
    }

    _computeTargets() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._settings)
            return;

        const cfg = this._getConfig();
        const scale = cfg.sizePct / 100.0;
        const idleY = Math.max(2, Math.round((cfg.topbarHeight - ISLAND.idleHeight) * 0.5));

        if (this._mode === 'idle') {
            const hasActiveMedia = cfg.showMedia &&
                this._mediaSnapshot &&
                (this._mediaSnapshot.isPlaying || this._mediaSnapshot.status === 'Paused');
            const showChargingPill = !hasActiveMedia &&
                (this._settings?.get_boolean('island-show-power') ?? true) &&
                this._battery.present &&
                this._battery.charging;
            this._targetH = ISLAND.idleHeight;
            if (hasActiveMedia) {
                this._targetW = clamp(Math.round(176 * scale), ISLAND.idleCompactMinWidth, Math.min(ISLAND.idleCompactMaxWidth, monitor.width - 280));
            } else if (showChargingPill) {
                this._targetW = Math.round(clamp(78 * scale, 68, 108));
            } else {
                this._targetW = Math.round(clamp(72 * scale, 54, 96));
            }
            this._targetY = idleY;
        } else if (this._mode === 'panel') {
            const maxW = Math.max(320, monitor.width - 24);
            this._targetW = clamp(Math.round(ISLAND.expandedWidth * scale), 340, Math.min(460, maxW));
            const maxH = Math.max(200, monitor.height - 96);
            this._targetH = clamp(232, 200, maxH);
            this._targetY = 6;
        } else if (this._mode === 'power') {
            this._targetW = clamp(Math.round(ISLAND.powerWidth * scale), 240, monitor.width - 24);
            this._targetH = ISLAND.powerHeight;
            this._targetY = 6;
        } else if (this._mode === 'volume') {
            this._targetW = clamp(Math.round(ISLAND.volumeWidth * scale), 250, monitor.width - 24);
            this._targetH = ISLAND.volumeHeight;
            this._targetY = 6;
        } else if (this._mode === 'copy') {
            this._targetW = clamp(Math.round(ISLAND.copyWidth * scale), 270, monitor.width - 24);
            this._targetH = ISLAND.copyHeight;
            this._targetY = 6;
        } else {
            // 'notif'
            this._targetW = clamp(Math.round(ISLAND.notifWidth * scale), 300, monitor.width - 24);
            this._targetH = 66;
            this._targetY = 6;
        }
    }

    _applyShellStyle(cornerRadiusOverride = null, reconfigureBlur = true) {
        if (!this._settings || !this._shell)
            return;

        const cfg = this._getConfig();
        const isIdle = this._mode === 'idle';
        const curH = Math.max(ISLAND.idleHeight, this._springH.value);
        const radius = cornerRadiusOverride ?? Math.min(Math.round(curH * 0.5), ISLAND.panelRadius);
        this._lastCornerR = radius;

        if (isIdle) {
            if (reconfigureBlur)
                this._blurBackdrop?.configure({enabled: false});
            this._rim?.configure({radius, opacity: ISLAND.rimSoft, enabled: false});
            this._shell.set_style([
                'background-color: rgba(10, 12, 16, 0.88);',
                `border-radius: ${radius}px;`,
                'border: 1px solid rgba(255, 255, 255, 0.18);',
                'box-shadow: none;',
                fontFamilyCss(),
            ].join(' '));
            return;
        }

        const blurBrightness = cfg.styleMode === 'default' ? 0.94 : 0.98;
        let blurActive = this._blurActive;
        if (reconfigureBlur) {
            blurActive = this._blurBackdrop
                ? this._blurBackdrop.configure({
                    enabled: cfg.liveBlurWanted,
                    blurRadius: cfg.blurStrength,
                    brightness: blurBrightness,
                    cornerRadius: radius,
                })
                : false;
            this._blurActive = blurActive;
        }

        const css = buildGlassSurfaceStyle({
            variant: 'island',
            styleMode: cfg.styleMode,
            opacityPct: cfg.opacityPct,
            radius,
            liveBlurActive: blurActive,
            rimEnabled: cfg.rimEnabled,
        });
        this._shell.set_style(`${css} ${fontFamilyCss()}`);
        this._rim?.configure({
            radius,
            opacity: 0.45,
            enabled: cfg.rimEnabled,
        });
    }

    applySettings() {
        if (!this._enabled || !this._settings)
            return;

        const cfg = this._getConfig();
        if (!cfg.enabled) {
            this.collapse();
            this._cancelTransientTimer();
            this._mode = 'idle';
            this._syncEqualizerTimer(false);
            this._frameLoop?.stop();
            if (this._stage)
                this._stage.visible = false;
            return;
        }

        if (this._stage)
            this._stage.visible = !Main.overview.visible;

        this._syncMediaUI();
        this._syncSubViews();
        this._computeTargets();
        this._applyShellStyle();
        this._layoutCurrentGeometry();
        this._wakeLoop();
    }

    _wakeLoop() {
        if (!this._enabled || !this._settings?.get_boolean('island-enabled'))
            return;
        if (this._settings.get_boolean('reduce-motion')) {
            this._snapToTarget();
            return;
        }
        this._frameLoop?.start();
    }

    _snapToTarget() {
        this._computeTargets();
        this._springW.snap(this._targetW);
        this._springH.snap(this._targetH);
        this._springY.snap(this._targetY);
        this._layoutCurrentGeometry();
    }

    _stepFrame(dt) {
        if (!this._enabled || !this._settings?.get_boolean('island-enabled'))
            return false;

        const {omega, zeta} = SPRINGS.islandOpen;
        let busy = false;

        if (!this._springW.isSettled(this._targetW, 0.4)) {
            this._springW.step(this._targetW, omega, zeta, dt);
            busy = true;
        } else {
            this._springW.snap(this._targetW);
        }

        if (!this._springH.isSettled(this._targetH, 0.4)) {
            this._springH.step(this._targetH, omega, zeta, dt);
            busy = true;
        } else {
            this._springH.snap(this._targetH);
        }

        if (!this._springY.isSettled(this._targetY, 0.2)) {
            this._springY.step(this._targetY, omega, zeta, dt);
            busy = true;
        } else {
            this._springY.snap(this._targetY);
        }

        this._layoutCurrentGeometry();
        return busy;
    }

    _layoutCurrentGeometry() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._stage || !this._shell)
            return;

        const w = Math.max(ISLAND.idleDotWidth, Math.round(this._springW.value));
        const h = Math.max(ISLAND.idleHeight, Math.round(this._springH.value));
        const y = Math.round(this._springY.value);
        const screenX = monitor.x + Math.round((monitor.width - w) * 0.5);
        const screenY = monitor.y + y;

        const radius = Math.min(Math.round(h * 0.5), ISLAND.panelRadius);
        if (Math.abs(radius - this._lastCornerR) >= 1)
            this._applyShellStyle(radius, false);

        this._stage.set_position(screenX, screenY);
        this._stage.set_size(w, h);
        this._shell.set_position(0, 0);
        this._shell.set_size(w, h);

        this._blurBackdrop?.syncBounds(0, 0, w, h, screenX, screenY, radius);
        this._rim?.queue_repaint();

        if (this._toastBarTrack?.visible && this._toastProgressRatio >= 0) {
            const barW = Math.max(60, w - 84);
            this._toastBarFill.set_size(Math.round(barW * this._toastProgressRatio), 4);
        }
    }

    destroy() {
        this._enabled = false;
        this._cancelTransientTimer();
        this._stopClockTimer();
        this._syncEqualizerTimer(false);
        this._setMediaPolling(false);

        if (this._keybindingAdded) {
            try {
                Main.wm.removeKeybinding('toggle-dynamic-island');
            } catch (_e) {
                // Ignorar si ya fue eliminado.
            }
            this._keybindingAdded = false;
        }

        if (this._frameLoop) {
            this._frameLoop.destroy();
            this._frameLoop = null;
        }

        if (this._unsubMpris) {
            this._unsubMpris();
            this._unsubMpris = null;
        }

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        if (this._upowerProxy && this._upowerChangedId) {
            this._upowerProxy.disconnect(this._upowerChangedId);
            this._upowerChangedId = 0;
        }
        this._upowerProxy = null;

        this._detachDefaultSink();
        if (this._mixer) {
            for (const id of this._mixerSignals) {
                try {
                    this._mixer.disconnect(id);
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._mixerSignals = [];
        this._mixer = null;

        if (this._selection && this._selectionSignalId) {
            try {
                this._selection.disconnect(this._selectionSignalId);
            } catch (_e) {
                // Ignorar.
            }
            this._selectionSignalId = 0;
        }
        this._selection = null;

        for (const source of [...this._notifSourceSignals.keys()])
            this._detachNotificationSource(source);
        this._notifSourceSignals.clear();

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

        if (this._blurBackdrop) {
            this._blurBackdrop.destroy();
            this._blurBackdrop = null;
        }

        if (this._stage) {
            if (this._stage.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._stage);
            this._stage.destroy();
            this._stage = null;
        }

        if (this._backdrop) {
            if (this._backdrop.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
        }

        this._rim = null;
        this._shell = null;
        this._idleBox = null;
        this._idleDot = null;
        this._idleEq = null;
        this._idleBolt = null;
        this._idleLabel = null;
        this._toastBox = null;
        this._panelBox = null;
        this._mpris = null;
        this._callbacks = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
