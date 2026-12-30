// Barra superior Liquid Glass de WinOs-linux (Fase 2 — paridad visual con WinOs Windows).
// Adapta Main.panel de forma 100 % reversible en disable():
//   - Izquierda: Logo WinOs (4 cuadros) con menú desplegable Liquid Glass + nombre de app enfocada.
//   - Derecha: Batería (% + cápsula verde al cargar), Monitor de actividad, Red, PC Manager,
//     Buscar, Centro de control, Notificaciones (con contador rojo), Fecha/hora ("mié 30 dic 04:11")
//     y Foto de cuenta circular — todos configurables en vivo vía GSettings y clic derecho en cascada.
//   - Oculta los indicadores redundantes de Ubuntu de forma reversible y soporta auto-ocultación.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import NM from 'gi://NM';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {
    ActivityPulseGlyph,
    BatteryBarGlyph,
    BellGlyph,
    ControlCenterGlyph,
    MagnifierGlyph,
    SpeedometerGlyph,
    UserAvatarGlyph,
    WinOsLogoGlyph,
} from '../core/barGlyphs.js';
import {WinOsCascadeMenu} from '../core/cascadeMenu.js';
import {clearLiveBlur, setLiveBlur} from '../core/glass.js';
import {
    TOPBAR_CATEGORIES,
    TOPBAR_DEFAULT_ITEMS,
    TOPBAR_ITEMS_BY_ID,
    isDefaultTopBarSet,
    normalizeTopBarItems,
} from '../core/topBarCatalog.js';
import {TOPBAR, clamp, fontFamilyCss, rgba} from '../core/tokens.js';
import {formatTemp, formatWind, weatherConditionEs} from '../core/weather.js';
import {WeatherBarGlyph} from './widgets/weatherWidget.js';

const UPOWER_BUS = 'org.freedesktop.UPower';
const UPOWER_DISPLAY_PATH = '/org/freedesktop/UPower/devices/DisplayDevice';
const UPOWER_DEVICE_IFACE = 'org.freedesktop.UPower.Device';

const POWER_PROFILES_BUS = 'org.freedesktop.UPower.PowerProfiles';
const POWER_PROFILES_PATH = '/org/freedesktop/UPower/PowerProfiles';
const POWER_PROFILES_IFACE = 'org.freedesktop.UPower.PowerProfiles';

const UPOWER_STATE_CHARGING = 1;
const UPOWER_STATE_FULLY_CHARGED = 4;
const UPOWER_STATE_PENDING_CHARGE = 5;

const DAY_NAMES_ES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTH_NAMES_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const PROFILE_LABELS_ES = Object.freeze({
    'power-saver': 'Ahorro de energía',
    balanced: 'Equilibrado',
    performance: 'Alto rendimiento',
});

function unpackVariant(value) {
    if (value === null || value === undefined)
        return null;
    if (typeof value.recursiveUnpack === 'function')
        return value.recursiveUnpack();
    if (typeof value.deepUnpack === 'function')
        return value.deepUnpack();
    return value;
}

function trySpawn(argv) {
    try {
        GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
        return true;
    } catch (_e) {
        return false;
    }
}

function launchSettingsPanel(panelName = null) {
    try {
        const app = Shell.AppSystem.get_default().lookup_app('org.gnome.Settings.desktop');
        if (app && panelName) {
            const param = new GLib.Variant('(sav)', [panelName, []]);
            app.activate_action('launch-panel', param, 0, -1, null);
            return;
        }
        if (app) {
            app.activate();
            return;
        }
    } catch (_e) {
        // Usar respaldo por binario.
    }
    trySpawn(panelName ? ['gnome-control-center', panelName] : ['gnome-control-center']);
}

function launchAppCandidates(desktopIds, fallbackArgvs) {
    const appSystem = Shell.AppSystem.get_default();
    for (const id of desktopIds) {
        const app = appSystem.lookup_app(id);
        if (app) {
            app.activate();
            return true;
        }
    }
    for (const argv of fallbackArgvs) {
        if (GLib.find_program_in_path(argv[0]) && trySpawn(argv))
            return true;
    }
    return false;
}

function formatByteRate(bytesPerSec) {
    if (!Number.isFinite(bytesPerSec) || bytesPerSec < 0)
        return '0 KB/s';
    if (bytesPerSec < 1024)
        return `${Math.round(bytesPerSec)} B/s`;
    if (bytesPerSec < 1024 * 1024)
        return `${Math.round(bytesPerSec / 1024)} KB/s`;
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

function readLocalWallpapers() {
    const dirs = ['/usr/share/backgrounds', '/usr/share/backgrounds/gnome'];
    const exts = ['.png', '.jpg', '.jpeg', '.webp', '.jxl'];
    const found = [];

    for (const dirPath of dirs) {
        try {
            const dir = Gio.File.new_for_path(dirPath);
            if (!dir.query_exists(null))
                continue;
            const enumerator = dir.enumerate_children(
                'standard::name,standard::type',
                Gio.FileQueryInfoFlags.NONE,
                null
            );
            let info;
            while ((info = enumerator.next_file(null)) !== null) {
                if (info.get_file_type() !== Gio.FileType.REGULAR)
                    continue;
                const name = info.get_name();
                const lower = name.toLowerCase();
                if (exts.some(ext => lower.endsWith(ext)))
                    found.push(`file://${dirPath}/${name}`);
            }
            enumerator.close(null);
        } catch (_e) {
            // Ignorar directorios inaccesibles.
        }
    }

    found.sort();
    return found;
}

function readCpuMemSnapshot(prevCpu) {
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
        // Ignorar errores de lectura de /proc/stat.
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
        // Ignorar errores de lectura de /proc/meminfo.
    }

    return {cpuPct, ramPct, ramDetail, nextCpu};
}

function readNetBytes() {
    let rx = 0;
    let tx = 0;
    try {
        const [ok, bytes] = GLib.file_get_contents('/proc/net/dev');
        if (ok) {
            const lines = new TextDecoder().decode(bytes).split('\n').slice(2);
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('lo:'))
                    continue;
                const parts = trimmed.split(/[:\s]+/).filter(Boolean);
                if (parts.length >= 10) {
                    rx += Number(parts[1]) || 0;
                    tx += Number(parts[9]) || 0;
                }
            }
        }
    } catch (_e) {
        // Ignorar si /proc/net/dev no está disponible.
    }
    return {rx, tx, tsUs: GLib.get_monotonic_time()};
}

export class WinOsTopBar {
    constructor(extension, settings, weatherService, callbacks, logDebug) {
        this._extension = extension;
        this._settings = settings;
        this._weather = weatherService;
        this._callbacks = callbacks ?? {};
        this._logDebug = logDebug ?? (() => {});

        this._enabled = false;
        this._cancellable = null;
        this._signals = [];

        // Estado original de Main.panel e indicadores nativos (reversibilidad 100 %)
        this._savedPanelStyle = null;
        this._savedPanelHeight = -1;
        this._panelStyled = false;
        this._savedNativeVis = new Map();

        // Menú en cascada Liquid Glass
        this._cascadeMenu = null;

        // Contenedores propios en Main.panel
        this._leftStrip = null;
        this._logoBtn = null;
        this._appBtn = null;
        this._appLabel = null;
        this._rightStrip = null;
        this._itemWidgets = new Map();

        // Auto-ocultación de barra
        this._edgeTrigger = null;
        this._edgeRevealTimer = 0;
        this._hideGraceTimer = 0;
        this._barHidden = false;
        this._panelHover = false;

        // Estado de ventana/app enfocada
        this._tracker = null;
        this._focusedApp = null;
        this._focusedWindow = null;

        // Estado en vivo de sensores/servicios
        this._battery = {present: false, percent: 100, charging: false};
        this._upowerProxy = null;
        this._upowerChangedId = 0;

        this._powerProfilesProxy = null;
        this._powerProfilesChangedId = 0;
        this._activePowerProfile = 'balanced';
        this._availableProfiles = [];

        this._nmClient = null;
        this._nmSignals = [];
        this._netState = {kind: 'offline', label: 'Sin red'};

        this._mixer = null;
        this._mixerSink = null;
        this._mixerSignals = [];
        this._sinkSignals = [];
        this._volumeState = {ratio: 0.5, muted: false};

        this._unreadCount = 0;
        this._notifSourceSignals = new Map();
        this._avatarFile = null;
        this._unsubWeather = null;
        this._weatherSnap = null;
        this._weatherGlyph = null;
        this._weatherTempLabel = null;

        this._clockTimerId = 0;
        this._metricsTimerId = 0;
        this._prevCpu = null;
        this._prevNet = null;
        this._cpuPct = 0;
        this._ramPct = 0;
        this._ramDetail = '';
        this._netDownBps = 0;
        this._netUpBps = 0;

        this._clockLabel = null;
        this._batteryPctLabel = null;
        this._batteryGlyph = null;
        this._wifiIcon = null;
        this._soundIcon = null;
        this._bellBadge = null;
        this._bellBadgeLabel = null;
        this._statsLabel = null;
        this._netSpeedLabel = null;
        this._avatarContainer = null;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;
        this._cancellable = new Gio.Cancellable();

        const panel = Main.panel;
        this._savedPanelStyle = panel.get_style();
        this._savedPanelHeight = panel.height;

        this._cascadeMenu = new WinOsCascadeMenu(this._settings, () => {
            this._scheduleAutoHide();
        });

        this._buildLeftStrip();
        this._buildRightStrip();
        this._buildAutoHideTrigger();
        this._connectPanelSignals();
        this._initFocusTracker();
        this._initUPower();
        this._initPowerProfiles();
        this._initNetworkManager();
        this._initVolume();
        this._initNotificationCounter();
        this._initUserAvatar();
        this._initWeather();
        this._startClockTimer();

        this.applySettings();
        this._syncFocusedApp();
        this._logDebug('Barra superior WinOs rediseñada habilitada.');
    }

    _buildLeftStrip() {
        this._leftStrip = new St.BoxLayout({
            style_class: 'winos-topbar-left-strip',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._signals.push({
            obj: this._leftStrip,
            id: this._leftStrip.connect('destroy', () => {
                this._enabled = false;
                this._leftStrip = null;
                this._logoBtn = null;
                this._appBtn = null;
                this._appLabel = null;
            }),
        });

        this._logoBtn = new St.Button({
            style_class: 'winos-topbar-item-btn winos-topbar-logo-btn',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._logoBtn.set_child(new WinOsLogoGlyph());
        this._signals.push({
            obj: this._logoBtn,
            id: this._logoBtn.connect('button-press-event', (_actor, event) => {
                const btn = event.get_button();
                if (btn === Clutter.BUTTON_PRIMARY) {
                    this._openLogoMenu();
                    return Clutter.EVENT_STOP;
                }
                if (btn === Clutter.BUTTON_SECONDARY) {
                    const [gx] = event.get_coords();
                    this._openRightClickBarMenu(null, gx);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });

        this._appBtn = new St.Button({
            style_class: 'winos-topbar-item-btn winos-topbar-app-btn',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._appLabel = new St.Label({
            text: 'Escritorio',
            style_class: 'winos-topbar-app-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._appBtn.set_child(this._appLabel);
        this._signals.push({
            obj: this._appBtn,
            id: this._appBtn.connect('button-press-event', (_actor, event) => {
                const btn = event.get_button();
                if (btn === Clutter.BUTTON_PRIMARY) {
                    this._openAppWindowMenu();
                    return Clutter.EVENT_STOP;
                }
                if (btn === Clutter.BUTTON_SECONDARY) {
                    const [gx] = event.get_coords();
                    this._openRightClickBarMenu(null, gx);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });

        this._leftStrip.add_child(this._logoBtn);
        this._leftStrip.add_child(this._appBtn);
        Main.panel._leftBox.insert_child_at_index(this._leftStrip, 0);
    }

    _buildRightStrip() {
        this._rightStrip = new St.BoxLayout({
            style_class: 'winos-topbar-right-strip',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._signals.push({
            obj: this._rightStrip,
            id: this._rightStrip.connect('destroy', () => {
                this._enabled = false;
                this._rightStrip = null;
                this._itemWidgets.clear();
            }),
        });
        Main.panel._rightBox.add_child(this._rightStrip);
    }

    _buildAutoHideTrigger() {
        this._edgeTrigger = new St.Widget({
            reactive: true,
            can_focus: false,
            visible: false,
        });
        this._signals.push({
            obj: this._edgeTrigger,
            id: this._edgeTrigger.connect('enter-event', () => {
                this._cancelHideGrace();
                if (!this._edgeRevealTimer && this._barHidden) {
                    this._edgeRevealTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 140, () => {
                        this._edgeRevealTimer = 0;
                        this._setBarAutoHidden(false);
                        return GLib.SOURCE_REMOVE;
                    });
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._signals.push({
            obj: this._edgeTrigger,
            id: this._edgeTrigger.connect('leave-event', () => {
                this._cancelEdgeReveal();
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        Main.layoutManager.addChrome(this._edgeTrigger, {
            affectsStruts: false,
            trackFullscreen: true,
        });
    }

    _connectPanelSignals() {
        const panel = Main.panel;
        this._signals.push({
            obj: panel,
            id: panel.connect('button-press-event', (_actor, event) => {
                if (!this._settings?.get_boolean('topbar-enabled'))
                    return Clutter.EVENT_PROPAGATE;
                if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                    const [gx] = event.get_coords();
                    this._openRightClickBarMenu(null, gx);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._signals.push({
            obj: panel,
            id: panel.connect('enter-event', () => {
                this._panelHover = true;
                this._cancelHideGrace();
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._signals.push({
            obj: panel,
            id: panel.connect('leave-event', () => {
                this._panelHover = false;
                this._scheduleAutoHide();
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._signals.push({
            obj: Main.layoutManager,
            id: Main.layoutManager.connect('monitors-changed', () => this._syncEdgeTrigger()),
        });
        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('showing', () => {
                this._cascadeMenu?.close();
                if (this._barHidden)
                    this._setBarAutoHidden(false);
            }),
        });
    }

    _initFocusTracker() {
        this._tracker = Shell.WindowTracker.get_default();
        this._signals.push({
            obj: this._tracker,
            id: this._tracker.connect('notify::focus-app', () => this._syncFocusedApp()),
        });
        this._signals.push({
            obj: global.display,
            id: global.display.connect('notify::focus-window', () => this._syncFocusedApp()),
        });
    }

    _syncFocusedApp() {
        if (!this._appLabel || !this._tracker)
            return;

        const focusWin = global.display.focus_window;
        if (
            !focusWin ||
            focusWin.skip_taskbar ||
            focusWin.get_window_type() === Meta.WindowType.DESKTOP
        ) {
            this._focusedWindow = null;
            this._focusedApp = null;
            this._appLabel.text = 'Escritorio';
            return;
        }

        this._focusedWindow = focusWin;
        const app = this._tracker.focus_app ?? this._tracker.get_window_app(focusWin);
        this._focusedApp = app ?? null;
        const raw = app ? app.get_name() : focusWin.get_title();
        const clean = raw && raw.trim().length > 0 ? raw.trim() : 'Escritorio';
        this._appLabel.text = clean.length > 26 ? `${clean.slice(0, 25)}…` : clean;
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
                    // UPower no disponible.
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
        const percent = typeof rawPct === 'number' && Number.isFinite(rawPct) ? Math.round(rawPct) : 100;
        const charging = state === UPOWER_STATE_CHARGING ||
            state === UPOWER_STATE_FULLY_CHARGED ||
            state === UPOWER_STATE_PENDING_CHARGE;
        this._battery = {present, percent, charging};
        this._syncBatteryWidget();
    }

    _syncBatteryWidget() {
        if (this._batteryPctLabel)
            this._batteryPctLabel.text = `${this._battery.percent}%`;
        if (this._batteryGlyph)
            this._batteryGlyph.setState(this._battery.percent, this._battery.charging);
        const btn = this._itemWidgets.get('battery');
        if (btn)
            btn.visible = this._battery.present;
    }

    _initPowerProfiles() {
        Gio.DBusProxy.new(
            Gio.DBus.system,
            Gio.DBusProxyFlags.DO_NOT_AUTO_START | Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES,
            null,
            POWER_PROFILES_BUS,
            POWER_PROFILES_PATH,
            POWER_PROFILES_IFACE,
            this._cancellable,
            (_src, res) => {
                if (!this._enabled)
                    return;
                try {
                    this._powerProfilesProxy = Gio.DBusProxy.new_finish(res);
                    this._powerProfilesChangedId = this._powerProfilesProxy.connect('g-properties-changed', () => {
                        this._readPowerProfiles();
                    });
                    this._readPowerProfiles();
                } catch (_e) {
                    this._powerProfilesProxy = null;
                }
            }
        );
    }

    _readPowerProfiles() {
        if (!this._powerProfilesProxy)
            return;
        const active = unpackVariant(this._powerProfilesProxy.get_cached_property('ActiveProfile'));
        if (typeof active === 'string' && active.length > 0)
            this._activePowerProfile = active;
        const profiles = unpackVariant(this._powerProfilesProxy.get_cached_property('Profiles'));
        if (Array.isArray(profiles)) {
            this._availableProfiles = profiles
                .map(p => (p && typeof p.Profile === 'string' ? p.Profile : null))
                .filter(Boolean);
        }
    }

    _setPowerProfile(profileName) {
        if (!this._powerProfilesProxy || !profileName)
            return;
        Gio.DBus.system.call(
            POWER_PROFILES_BUS,
            POWER_PROFILES_PATH,
            'org.freedesktop.DBus.Properties',
            'Set',
            new GLib.Variant('(ssv)', [
                POWER_PROFILES_IFACE,
                'ActiveProfile',
                new GLib.Variant('s', profileName),
            ]),
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            this._cancellable,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                    this._activePowerProfile = profileName;
                } catch (_e) {
                    // Ignorar si no es soportado.
                }
            }
        );
    }

    _initNetworkManager() {
        try {
            NM.Client.new_async(this._cancellable, (_obj, res) => {
                if (!this._enabled)
                    return;
                try {
                    this._nmClient = NM.Client.new_finish(res);
                    this._nmSignals.push(
                        this._nmClient.connect('notify::primary-connection', () => this._syncNetworkWidget()),
                        this._nmClient.connect('notify::wireless-enabled', () => this._syncNetworkWidget()),
                        this._nmClient.connect('notify::connectivity', () => this._syncNetworkWidget())
                    );
                    this._syncNetworkWidget();
                } catch (_e) {
                    this._nmClient = null;
                }
            });
        } catch (_e) {
            // NetworkManager no disponible.
        }
    }

    _syncNetworkWidget() {
        if (!this._nmClient)
            return;
        const primary = this._nmClient.get_primary_connection();
        const type = primary ? primary.get_connection_type() : '';
        if (type === '802-11-wireless')
            this._netState = {kind: 'wifi', icon: 'network-wireless-signal-excellent-symbolic'};
        else if (type === '802-3-ethernet')
            this._netState = {kind: 'wired', icon: 'network-wired-symbolic'};
        else if (primary)
            this._netState = {kind: 'other', icon: 'network-transmit-receive-symbolic'};
        else
            this._netState = {kind: 'offline', icon: 'network-offline-symbolic'};

        if (this._wifiIcon)
            this._wifiIcon.icon_name = this._netState.icon;
    }

    _initVolume() {
        try {
            this._mixer = Volume.getMixerControl();
            this._mixerSignals.push(
                this._mixer.connect('default-sink-changed', () => this._attachSink()),
                this._mixer.connect('state-changed', () => this._attachSink())
            );
            this._attachSink();
        } catch (_e) {
            this._mixer = null;
        }
    }

    _detachSink() {
        if (this._mixerSink) {
            for (const id of this._sinkSignals) {
                try {
                    this._mixerSink.disconnect(id);
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._sinkSignals = [];
        this._mixerSink = null;
    }

    _attachSink() {
        this._detachSink();
        if (!this._mixer)
            return;
        const sink = this._mixer.get_default_sink();
        if (!sink)
            return;
        this._mixerSink = sink;
        this._sinkSignals.push(
            sink.connect('notify::volume', () => this._syncSoundWidget()),
            sink.connect('notify::is-muted', () => this._syncSoundWidget())
        );
        this._syncSoundWidget();
    }

    _syncSoundWidget() {
        if (!this._mixer || !this._mixerSink)
            return;
        const maxNorm = this._mixer.get_vol_max_norm() || 65536;
        const muted = Boolean(this._mixerSink.is_muted);
        const ratio = muted ? 0 : clamp(this._mixerSink.volume / maxNorm, 0, 1);
        this._volumeState = {ratio, muted};

        if (this._soundIcon) {
            if (muted || ratio <= 0.001)
                this._soundIcon.icon_name = 'audio-volume-muted-symbolic';
            else if (ratio < 0.34)
                this._soundIcon.icon_name = 'audio-volume-low-symbolic';
            else if (ratio < 0.67)
                this._soundIcon.icon_name = 'audio-volume-medium-symbolic';
            else
                this._soundIcon.icon_name = 'audio-volume-high-symbolic';
        }
    }

    _initNotificationCounter() {
        const tray = Main.messageTray;
        if (!tray)
            return;

        const trackSource = source => {
            if (!source || this._notifSourceSignals.has(source))
                return;
            const ids = [];
            try {
                ids.push(source.connect('notify::count', () => this._syncUnreadBadge()));
                ids.push(source.connect('notification-added', () => this._syncUnreadBadge()));
                ids.push(source.connect('destroy', () => {
                    this._untrackNotifSource(source);
                    this._syncUnreadBadge();
                }));
                this._notifSourceSignals.set(source, ids);
            } catch (_e) {
                // Ignorar.
            }
        };

        try {
            if (typeof tray.getSources === 'function') {
                for (const s of tray.getSources())
                    trackSource(s);
            }
            this._signals.push({
                obj: tray,
                id: tray.connect('source-added', (_t, s) => {
                    trackSource(s);
                    this._syncUnreadBadge();
                }),
            });
            this._signals.push({
                obj: tray,
                id: tray.connect('source-removed', (_t, s) => {
                    this._untrackNotifSource(s);
                    this._syncUnreadBadge();
                }),
            });
        } catch (_e) {
            // Ignorar.
        }
        this._syncUnreadBadge();
    }

    _untrackNotifSource(source) {
        const ids = this._notifSourceSignals.get(source);
        if (!ids)
            return;
        for (const id of ids) {
            try {
                source.disconnect(id);
            } catch (_e) {
                // Ignorar.
            }
        }
        this._notifSourceSignals.delete(source);
    }

    _syncUnreadBadge() {
        let count = 0;
        try {
            const sources = Main.messageTray?.getSources?.() ?? [];
            for (const s of sources) {
                if (typeof s.unseenCount === 'number')
                    count += s.unseenCount;
                else if (typeof s.count === 'number')
                    count += s.count;
            }
        } catch (_e) {
            count = 0;
        }
        this._unreadCount = count;
        if (this._bellBadge && this._bellBadgeLabel) {
            this._bellBadge.visible = count > 0;
            this._bellBadgeLabel.text = count > 9 ? '9+' : `${count}`;
        }
    }

    _initUserAvatar() {
        const homeFace = GLib.build_filenamev([GLib.get_home_dir(), '.face']);
        const userName = GLib.get_user_name();
        const acctFace = `/var/lib/AccountsService/icons/${userName}`;

        if (GLib.file_test(homeFace, GLib.FileTest.IS_REGULAR)) {
            this._avatarFile = homeFace;
            this._syncAvatarWidget();
            return;
        }
        if (GLib.file_test(acctFace, GLib.FileTest.IS_REGULAR)) {
            this._avatarFile = acctFace;
            this._syncAvatarWidget();
            return;
        }

        // Consultar AccountsService por D-Bus de forma asíncrona.
        const uid = typeof GLib.get_user_id === 'function' ? GLib.get_user_id() : 1000;
        Gio.DBus.system.call(
            'org.freedesktop.Accounts',
            `/org/freedesktop/Accounts/User${uid}`,
            'org.freedesktop.DBus.Properties',
            'Get',
            new GLib.Variant('(ss)', ['org.freedesktop.Accounts.User', 'IconFile']),
            new GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE,
            1500,
            this._cancellable,
            (conn, res) => {
                if (!this._enabled)
                    return;
                try {
                    const reply = conn.call_finish(res);
                    const path = unpackVariant(reply.get_child_value(0));
                    if (typeof path === 'string' && GLib.file_test(path, GLib.FileTest.IS_REGULAR)) {
                        this._avatarFile = path;
                        this._syncAvatarWidget();
                    }
                } catch (_e) {
                    // Mantener avatar monograma limpio.
                }
            }
        );
    }

    _syncAvatarWidget() {
        if (!this._avatarContainer)
            return;
        this._avatarContainer.destroy_all_children();
        if (this._avatarFile && GLib.file_test(this._avatarFile, GLib.FileTest.IS_REGULAR)) {
            const uri = Gio.File.new_for_path(this._avatarFile).get_uri();
            const photo = new St.Widget({
                style_class: 'winos-topbar-avatar-photo',
                width: 19,
                height: 19,
                style: `background-image: url("${uri}"); background-size: cover;`,
            });
            this._avatarContainer.add_child(photo);
        } else {
            this._avatarContainer.add_child(new UserAvatarGlyph());
        }
    }

    _initWeather() {
        if (!this._weather)
            return;
        this._unsubWeather = this._weather.subscribe(snap => {
            this._weatherSnap = snap;
            this._syncWeatherWidget();
        });
        this._weatherSnap = this._weather.getSnapshot();
    }

    _syncWeatherWidget() {
        const snap = this._weatherSnap ?? this._weather?.getSnapshot() ?? null;
        const d = snap?.data ?? null;
        if (this._weatherGlyph)
            this._weatherGlyph.setWeather(d ? d.code : 2, d ? d.isDay : true);
        if (this._weatherTempLabel) {
            this._weatherTempLabel.text = d ? formatTemp(d.temp, snap.unit ?? 'c') : '--°';
        }
    }

    _openWeatherBarMenu(anchorBtn) {
        this._callbacks?.closeControlCenter?.();
        this._callbacks?.closeCalendar?.();
        this._callbacks?.closeIsland?.();

        const snap = this._weather?.getSnapshot() ?? null;
        const d = snap?.data ?? null;
        const unit = snap?.unit ?? 'c';

        const entries = [];
        if (d) {
            const rainToday = Array.isArray(d.dailyRain) && d.dailyRain.length > 0 ? Number(d.dailyRain[0]) || 0 : 0;
            entries.push({header: `${d.place} · ${weatherConditionEs(d.code)}`});
            entries.push({label: `Temperatura: ${formatTemp(d.temp, unit)} (Sensación ${formatTemp(d.feels, unit)})`, disabled: true});
            if (Array.isArray(d.dailyMax) && d.dailyMax.length > 0)
                entries.push({label: `Máx ${formatTemp(d.dailyMax[0], unit)} · Mín ${formatTemp(d.dailyMin[0], unit)} · Lluvia ${rainToday}%`, disabled: true});
            entries.push({label: `Humedad ${Math.round(d.humidity || 0)}% · Viento ${formatWind(d.wind, unit)}`, disabled: true});
        } else {
            entries.push({header: snap?.place?.city || 'Tiempo (Open-Meteo)'});
            entries.push({label: snap?.status === 'offline' ? 'Sin conexión con Open-Meteo' : 'Cargando datos del tiempo…', disabled: true});
        }
        entries.push({separator: true});
        entries.push({label: 'Actualizar ahora', action: () => this._weather?.ensureFresh(true)});
        entries.push({label: 'Ajustes de Tiempo…', action: () => this._openPrefsAtPage('widgets')});

        const [x] = anchorBtn.get_transformed_position();
        const y = Main.panel.y + Main.panel.height + 4;
        this._cascadeMenu?.open(entries, x - 110, y);
    }

    _startClockTimer() {
        this._stopClockTimer();
        this._updateClockText();
        this._clockTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 5, () => {
            if (!this._enabled) {
                this._clockTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._updateClockText();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopClockTimer() {
        if (this._clockTimerId) {
            GLib.source_remove(this._clockTimerId);
            this._clockTimerId = 0;
        }
    }

    _updateClockText() {
        if (!this._clockLabel)
            return;
        const now = GLib.DateTime.new_now_local();
        if (!now)
            return;
        const dow = DAY_NAMES_ES[now.get_day_of_week() % 7] ?? '';
        const day = now.get_day_of_month();
        const mon = MONTH_NAMES_ES[now.get_month() - 1] ?? '';
        const hhmm = now.format('%H:%M') ?? '00:00';
        this._clockLabel.text = `${dow} ${day} ${mon} ${hhmm}`;
    }

    _syncMetricsTimer(enabledItems) {
        const needStats = enabledItems.includes('stats');
        const needNet = enabledItems.includes('netspeed');
        const shouldRun = this._enabled && (needStats || needNet);

        if (shouldRun && !this._metricsTimerId) {
            this._pollMetrics();
            this._metricsTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => {
                if (!this._enabled) {
                    this._metricsTimerId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._pollMetrics();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!shouldRun && this._metricsTimerId) {
            GLib.source_remove(this._metricsTimerId);
            this._metricsTimerId = 0;
        }
    }

    _pollMetrics() {
        const snap = readCpuMemSnapshot(this._prevCpu);
        this._prevCpu = snap.nextCpu;
        this._cpuPct = snap.cpuPct;
        this._ramPct = snap.ramPct;
        this._ramDetail = snap.ramDetail;

        const net = readNetBytes();
        if (this._prevNet && net.tsUs > this._prevNet.tsUs) {
            const sec = (net.tsUs - this._prevNet.tsUs) / 1000000;
            this._netDownBps = Math.max(0, (net.rx - this._prevNet.rx) / sec);
            this._netUpBps = Math.max(0, (net.tx - this._prevNet.tx) / sec);
        }
        this._prevNet = net;

        if (this._statsLabel) {
            this._statsLabel.text = `CPU ${this._cpuPct}%  RAM ${this._ramPct}%`;
            const peak = Math.max(this._cpuPct, this._ramPct);
            if (peak > 90)
                this._statsLabel.set_style('color: rgba(255, 69, 58, 0.96);');
            else if (peak > 80)
                this._statsLabel.set_style('color: rgba(255, 159, 10, 0.96);');
            else
                this._statsLabel.set_style(null);
        }

        if (this._netSpeedLabel)
            this._netSpeedLabel.text = `↓${formatByteRate(this._netDownBps)} ↑${formatByteRate(this._netUpBps)}`;
    }

    _getEnabledItems() {
        if (!this._settings)
            return [...TOPBAR_DEFAULT_ITEMS];
        return normalizeTopBarItems(this._settings.get_strv('topbar-enabled-items'));
    }

    _setItemEnabled(id, enabled) {
        if (!this._settings)
            return;
        const current = new Set(this._getEnabledItems());
        if (enabled)
            current.add(id);
        else
            current.delete(id);
        this._settings.set_strv('topbar-enabled-items', normalizeTopBarItems([...current]));
    }

    _restoreDefaultItems() {
        if (!this._settings)
            return;
        this._settings.set_strv('topbar-enabled-items', [...TOPBAR_DEFAULT_ITEMS]);
    }

    _rebuildRightItems() {
        if (!this._rightStrip || !this._enabled)
            return;

        this._rightStrip.destroy_all_children();
        this._itemWidgets.clear();
        this._clockLabel = null;
        this._batteryPctLabel = null;
        this._batteryGlyph = null;
        this._wifiIcon = null;
        this._soundIcon = null;
        this._bellBadge = null;
        this._bellBadgeLabel = null;
        this._statsLabel = null;
        this._netSpeedLabel = null;
        this._avatarContainer = null;
        this._weatherGlyph = null;
        this._weatherTempLabel = null;

        const items = this._getEnabledItems();
        const topbarOn = this._settings?.get_boolean('topbar-enabled') ?? true;
        this._weather?.setConsumerActive('topbar', topbarOn && items.includes('weather'));

        for (const id of items) {
            const widget = this._createRightItemWidget(id);
            if (!widget)
                continue;
            this._itemWidgets.set(id, widget);
            this._rightStrip.add_child(widget);
        }

        this._syncBatteryWidget();
        this._syncNetworkWidget();
        this._syncSoundWidget();
        this._syncUnreadBadge();
        this._syncWeatherWidget();
        this._updateClockText();
        this._syncMetricsTimer(items);
    }

    _wrapBarButton(id, child, onLeftClick, extraClass = '') {
        const btn = new St.Button({
            style_class: `winos-topbar-item-btn ${extraClass}`.trim(),
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        btn.set_child(child);
        btn.connect('button-press-event', (_actor, event) => {
            const b = event.get_button();
            if (b === Clutter.BUTTON_PRIMARY) {
                onLeftClick?.(btn, event);
                return Clutter.EVENT_STOP;
            }
            if (b === Clutter.BUTTON_SECONDARY) {
                const [gx] = event.get_coords();
                this._openRightClickBarMenu(id, gx);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        return btn;
    }

    _createRightItemWidget(id) {
        if (id === 'battery') {
            const box = new St.BoxLayout({
                style_class: 'winos-topbar-battery-box',
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._batteryPctLabel = new St.Label({
                text: `${this._battery.percent}%`,
                style_class: 'winos-topbar-battery-pct',
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._batteryGlyph = new BatteryBarGlyph();
            box.add_child(this._batteryPctLabel);
            box.add_child(this._batteryGlyph);
            const btn = this._wrapBarButton(id, box, () => {
                if (this._settings?.get_boolean('control-center-enabled'))
                    this._callbacks?.toggleControlCenter?.();
                else
                    launchSettingsPanel('power');
            });
            btn.visible = this._battery.present;
            return btn;
        }

        if (id === 'app-activity') {
            return this._wrapBarButton(id, new ActivityPulseGlyph(), () => {
                this._launchSystemMonitor();
            });
        }

        if (id === 'wifi') {
            this._wifiIcon = new St.Icon({
                icon_name: this._netState.icon || 'network-wired-symbolic',
                icon_size: 15,
                style_class: 'winos-topbar-icon',
            });
            return this._wrapBarButton(id, this._wifiIcon, () => {
                if (this._settings?.get_boolean('control-center-enabled'))
                    this._callbacks?.toggleControlCenter?.();
                else
                    launchSettingsPanel('network');
            });
        }

        if (id === 'pcmanager') {
            return this._wrapBarButton(id, new SpeedometerGlyph(), btn => {
                this._openPerformanceMenu(btn);
            });
        }

        if (id === 'search') {
            return this._wrapBarButton(id, new MagnifierGlyph(), () => {
                this._cascadeMenu?.close();
                Main.overview.show();
            });
        }

        if (id === 'control') {
            return this._wrapBarButton(id, new ControlCenterGlyph(), () => {
                if (this._settings?.get_boolean('control-center-enabled'))
                    this._callbacks?.toggleControlCenter?.();
                else
                    Main.panel.statusArea?.quickSettings?.menu?.toggle?.();
            });
        }

        if (id === 'bell') {
            const stack = new St.Widget({
                layout_manager: new Clutter.FixedLayout(),
                width: 19,
                height: 18,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const bell = new BellGlyph();
            bell.set_position(1, 2);
            stack.add_child(bell);

            this._bellBadge = new St.Bin({
                style_class: 'winos-topbar-bell-badge',
                width: 11,
                height: 11,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                visible: false,
            });
            this._bellBadgeLabel = new St.Label({
                text: '',
                style_class: 'winos-topbar-bell-badge-label',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._bellBadge.set_child(this._bellBadgeLabel);
            this._bellBadge.set_position(9, 0);
            stack.add_child(this._bellBadge);

            return this._wrapBarButton(id, stack, () => {
                this._cascadeMenu?.close();
                this.openNativeDateMenu();
            });
        }

        if (id === 'clock') {
            this._clockLabel = new St.Label({
                text: '',
                style_class: 'winos-topbar-clock-label',
                y_align: Clutter.ActorAlign.CENTER,
            });
            return this._wrapBarButton(id, this._clockLabel, () => {
                this._cascadeMenu?.close();
                if (this._settings?.get_boolean('compact-calendar-enabled'))
                    this._callbacks?.toggleCalendar?.();
                else
                    this.openNativeDateMenu();
            }, 'winos-topbar-clock-btn');
        }

        if (id === 'profile') {
            this._avatarContainer = new St.Bin({
                width: 19,
                height: 19,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._syncAvatarWidget();
            return this._wrapBarButton(id, this._avatarContainer, btn => {
                this._openAccountMenu(btn);
            }, 'winos-topbar-avatar-btn');
        }

        if (id === 'sound') {
            this._soundIcon = new St.Icon({
                icon_name: 'audio-volume-medium-symbolic',
                icon_size: 15,
                style_class: 'winos-topbar-icon',
            });
            return this._wrapBarButton(id, this._soundIcon, () => {
                if (this._settings?.get_boolean('control-center-enabled'))
                    this._callbacks?.toggleControlCenter?.();
                else
                    launchSettingsPanel('sound');
            });
        }

        if (id === 'stats') {
            this._statsLabel = new St.Label({
                text: 'CPU 0%  RAM 0%',
                style_class: 'winos-topbar-metric-label',
                y_align: Clutter.ActorAlign.CENTER,
            });
            return this._wrapBarButton(id, this._statsLabel, () => this._launchSystemMonitor());
        }

        if (id === 'netspeed') {
            this._netSpeedLabel = new St.Label({
                text: '↓0 KB/s ↑0 KB/s',
                style_class: 'winos-topbar-metric-label',
                y_align: Clutter.ActorAlign.CENTER,
            });
            return this._wrapBarButton(id, this._netSpeedLabel, () => this._launchSystemMonitor());
        }

        if (id === 'weather') {
            const box = new St.BoxLayout({
                style_class: 'winos-topbar-weather-box',
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._weatherGlyph = new WeatherBarGlyph();
            this._weatherTempLabel = new St.Label({
                text: '--°',
                style_class: 'winos-topbar-weather-temp',
                y_align: Clutter.ActorAlign.CENTER,
            });
            box.add_child(this._weatherGlyph);
            box.add_child(this._weatherTempLabel);
            return this._wrapBarButton(id, box, btn => this._openWeatherBarMenu(btn));
        }

        // Ítems opcionales restantes del catálogo de 8 categorías
        const meta = TOPBAR_ITEMS_BY_ID[id];
        if (!meta)
            return null;
        const icon = new St.Icon({
            icon_name: meta.icon || 'applications-system-symbolic',
            icon_size: 15,
            style_class: 'winos-topbar-icon',
        });
        return this._wrapBarButton(id, icon, () => this._runCatalogItemAction(id));
    }

    _runCatalogItemAction(id) {
        this._cascadeMenu?.close();
        switch (id) {
        case 'bluetooth':
            launchSettingsPanel('bluetooth');
            return;
        case 'screenshot':
        case 'record':
            try {
                SystemActions.getDefault().activateScreenshotUI();
            } catch (_e) {
                // Ignorar.
            }
            return;
        case 'privacy':
            launchSettingsPanel('privacy');
            return;
        case 'cc:focus':
            this._toggleSystemBool('org.gnome.desktop.notifications', 'show-banners');
            return;
        case 'cc:lock':
            SystemActions.getDefault().activateLockScreen();
            return;
        case 'cc:settings':
            launchSettingsPanel(null);
            return;
        case 'cc:airplane':
            launchSettingsPanel('network');
            return;
        case 'cc:mute':
            if (this._mixerSink)
                this._mixerSink.change_is_muted(!this._mixerSink.is_muted);
            return;
        case 'cc:now':
            this._callbacks?.playPauseMedia?.();
            return;
        case 'cc:display':
        case 'cc:project':
            launchSettingsPanel('display');
            return;
        case 'cc:dark':
            this._toggleColorScheme();
            return;
        case 'cc:nightlight':
            this._toggleSystemBool('org.gnome.settings-daemon.plugins.color', 'night-light-enabled');
            return;
        case 'cc:saver': {
            const next = this._activePowerProfile === 'power-saver' ? 'balanced' : 'power-saver';
            this._setPowerProfile(next);
            return;
        }
        case 'app-calculator':
            launchAppCandidates(['org.gnome.Calculator.desktop'], [['gnome-calculator']]);
            return;
        case 'app-notes':
        case 'cc:quicknote':
            launchAppCandidates(['org.gnome.TextEditor.desktop'], [['gnome-text-editor']]);
            return;
        case 'app-calendar':
            this._callbacks?.toggleCalendar?.();
            return;
        case 'app-quicklook':
            launchAppCandidates(['org.gnome.Nautilus.desktop'], [['nautilus']]);
            return;
        case 'app-reminders':
        case 'cc:timer':
            launchAppCandidates(['org.gnome.clocks.desktop'], [['gnome-clocks']]);
            return;
        case 'cc:stage':
            Main.overview.toggle();
            return;
        case 'cc:accessibility':
        case 'cc:hearing':
            launchSettingsPanel('universal-access');
            return;
        case 'cc:magnifier':
            this._toggleSystemBool('org.gnome.desktop.a11y.applications', 'screen-magnifier-enabled');
            return;
        case 'cc:narrator':
            this._toggleSystemBool('org.gnome.desktop.a11y.applications', 'screen-reader-enabled');
            return;
        case 'cc:osk':
            this._toggleSystemBool('org.gnome.desktop.a11y.applications', 'screen-keyboard-enabled');
            return;
        case 'weather':
            this._openPrefsAtPage('widgets');
            return;
        case 'cc:widgets':
            this._callbacks?.openWidgetsEditor?.();
            return;
        default:
            this._callbacks?.toggleControlCenter?.();
        }
    }

    _toggleSystemBool(schemaId, key) {
        try {
            const src = Gio.SettingsSchemaSource.get_default();
            if (!src || !src.lookup(schemaId, true))
                return;
            const s = new Gio.Settings({schema_id: schemaId});
            s.set_boolean(key, !s.get_boolean(key));
        } catch (_e) {
            // Ignorar.
        }
    }

    _toggleColorScheme() {
        try {
            const src = Gio.SettingsSchemaSource.get_default();
            if (!src || !src.lookup('org.gnome.desktop.interface', true))
                return;
            const s = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
            const cur = s.get_string('color-scheme');
            s.set_string('color-scheme', cur === 'prefer-dark' ? 'default' : 'prefer-dark');
        } catch (_e) {
            // Ignorar.
        }
    }

    _launchSystemMonitor() {
        launchAppCandidates(
            ['org.gnome.SystemMonitor.desktop', 'net.nokyan.Resources.desktop'],
            [['gnome-system-monitor'], ['resources'], ['ptyxis', '--', 'top'], ['gnome-terminal', '--', 'top']]
        );
    }

    _nextWallpaper() {
        try {
            const wallpapers = readLocalWallpapers();
            if (wallpapers.length === 0)
                return;
            const bg = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
            const current = bg.get_string('picture-uri-dark') || bg.get_string('picture-uri');
            const idx = wallpapers.indexOf(current);
            const next = wallpapers[(idx + 1) % wallpapers.length];
            bg.set_string('picture-uri', next);
            bg.set_string('picture-uri-dark', next);
        } catch (e) {
            this._logDebug(`No se pudo cambiar el fondo de pantalla: ${e.message}`);
        }
    }

    _openPrefsAtPage(pageName) {
        if (!this._extension)
            return;
        if (this._settings && pageName)
            this._settings.set_string('prefs-initial-page', pageName);
        this._extension.openPreferences();
    }

    // ---------- Menús Liquid Glass (Logo, App activa, Rendimiento, Cuenta y Clic derecho) ----------

    _openLogoMenu() {
        this._callbacks?.closeControlCenter?.();
        this._callbacks?.closeCalendar?.();
        this._callbacks?.closeIsland?.();

        const autoHideDock = this._settings?.get_string('dock-hide-mode') !== 'always';
        const customIcons = !isDefaultTopBarSet(this._getEnabledItems());
        const widgetsHidden = this._callbacks?.areWidgetsHidden?.() ??
            (this._settings?.get_boolean('widgets-hidden') ?? false);
        const sysActions = SystemActions.getDefault();

        const buildPinAppSubmenu = () => {
            const favs = AppFavorites.getAppFavorites();
            const appSystem = Shell.AppSystem.get_default();
            const infos = Gio.AppInfo.get_all().filter(info => info.should_show());
            const apps = [];
            for (const info of infos) {
                const id = info.get_id();
                if (!id || favs.isFavorite(id))
                    continue;
                const app = appSystem.lookup_app(id);
                if (app)
                    apps.push(app);
            }
            apps.sort((a, b) => (a.get_name() ?? '').localeCompare(b.get_name() ?? '', 'es'));
            if (apps.length === 0)
                return [{label: 'Todas las apps ya están ancladas', disabled: true}];
            return apps.slice(0, 18).map(app => ({
                label: app.get_name() ?? app.get_id(),
                action: () => favs.addFavorite(app.get_id()),
            }));
        };

        const entries = [
            {label: 'Acerca de este equipo', action: () => launchSettingsPanel('system')},
            {separator: true},
            {label: 'Todas las apps', action: () => this._callbacks?.toggleStartLauncher?.()},
            {separator: true},
            {label: 'Ajustes de WinOs…', action: () => this._openPrefsAtPage('general')},
            {label: 'Editar widgets…', action: () => this._callbacks?.openWidgetsEditor?.()},
            {
                label: widgetsHidden ? 'Mostrar widgets' : 'Ocultar widgets',
                checked: widgetsHidden,
                action: () => this._callbacks?.toggleWidgetsHidden?.(),
            },
            {label: 'Siguiente fondo', action: () => this._nextWallpaper()},
            {
                label: 'Ocultar Dock automáticamente',
                checked: autoHideDock,
                action: () => {
                    if (!this._settings)
                        return;
                    const cur = this._settings.get_string('dock-hide-mode');
                    this._settings.set_string('dock-hide-mode', cur === 'always' ? 'autohide' : 'always');
                },
            },
            {
                label: 'Restaurar todos los íconos de la barra',
                disabled: !customIcons,
                action: () => this._restoreDefaultItems(),
            },
            {label: 'Configuración de Ubuntu…', action: () => launchSettingsPanel(null)},
            {label: 'Monitor del sistema…', shortcut: 'Ctrl+Shift+Esc', action: () => this._launchSystemMonitor()},
            {separator: true},
            {
                label: 'Añadir carpeta al Dock…',
                action: () => launchAppCandidates(['org.gnome.Nautilus.desktop'], [['nautilus']]),
            },
            {label: 'Añadir app o archivo al Dock', submenu: buildPinAppSubmenu},
            {separator: true},
            {label: 'Suspender', disabled: !sysActions.canSuspend, action: () => sysActions.activateSuspend()},
            {label: 'Reiniciar…', disabled: !sysActions.canRestart, action: () => sysActions.activateRestart()},
            {label: 'Apagar…', disabled: !sysActions.canPowerOff, action: () => sysActions.activatePowerOff()},
            {separator: true},
            {label: 'Iniciar protector de pantalla', shortcut: 'Super+Alt+S', action: () => this._callbacks?.startScreensaver?.()},
            {label: 'Bloquear pantalla', shortcut: 'Super+L', disabled: !sysActions.canLockScreen, action: () => sysActions.activateLockScreen()},
            {label: 'Cerrar sesión…', disabled: !sysActions.canLogout, action: () => sysActions.activateLogout()},
        ];

        const [x] = this._logoBtn.get_transformed_position();
        const y = Main.panel.y + Main.panel.height + 4;
        this._cascadeMenu?.open(entries, x, y);
    }

    _openAppWindowMenu() {
        this._callbacks?.closeControlCenter?.();
        this._callbacks?.closeCalendar?.();
        this._callbacks?.closeIsland?.();

        const win = this._focusedWindow;
        const app = this._focusedApp;
        const appName = this._appLabel?.text || 'Escritorio';
        const hasWin = Boolean(win);

        const isMax = Boolean(
            win && (
                win.maximized_vertically ||
                win.maximized_horizontally ||
                (typeof win.get_maximized === 'function' && win.get_maximized() !== 0)
            )
        );

        const entries = [
            {header: appName},
            {separator: true},
            {
                label: 'Minimizar ventana',
                disabled: !hasWin,
                action: () => win?.minimize(),
            },
            {
                label: isMax ? 'Restaurar ventana' : 'Maximizar ventana',
                disabled: !hasWin,
                action: () => {
                    if (!win)
                        return;
                    if (isMax)
                        win.unmaximize(Meta.MaximizeFlags.BOTH);
                    else
                        win.maximize(Meta.MaximizeFlags.BOTH);
                },
            },
            {
                label: 'Ocultar otras ventanas',
                disabled: !hasWin,
                action: () => {
                    const ws = global.workspace_manager?.get_active_workspace();
                    if (!ws)
                        return;
                    for (const w of ws.list_windows()) {
                        if (w !== win && !w.skip_taskbar && w.get_window_type() === Meta.WindowType.NORMAL)
                            w.minimize();
                    }
                },
            },
            {
                label: 'Mostrar todas las ventanas',
                action: () => {
                    const ws = global.workspace_manager?.get_active_workspace();
                    if (!ws)
                        return;
                    for (const w of ws.list_windows()) {
                        if (w.minimized && !w.skip_taskbar)
                            w.unminimize();
                    }
                },
            },
            {separator: true},
            {
                label: 'Cerrar ventana',
                shortcut: 'Alt+F4',
                disabled: !hasWin,
                action: () => win?.delete(global.get_current_time()),
            },
            {
                label: `Salir de ${appName}`,
                disabled: !app,
                action: () => app?.request_quit(),
            },
        ];

        const [x] = this._appBtn.get_transformed_position();
        const y = Main.panel.y + Main.panel.height + 4;
        this._cascadeMenu?.open(entries, x, y);
    }

    _openPerformanceMenu(anchorBtn) {
        this._callbacks?.closeControlCenter?.();
        this._callbacks?.closeCalendar?.();
        this._callbacks?.closeIsland?.();

        const snap = readCpuMemSnapshot(this._prevCpu);
        this._prevCpu = snap.nextCpu;
        this._cpuPct = snap.cpuPct;
        this._ramPct = snap.ramPct;
        this._ramDetail = snap.ramDetail;

        const entries = [
            {header: 'Rendimiento del sistema'},
            {label: `CPU: ${this._cpuPct} %`, disabled: true},
            {label: `Memoria RAM: ${this._ramPct} % (${this._ramDetail || 'local'})`, disabled: true},
            {separator: true},
        ];

        if (this._availableProfiles.length > 0) {
            entries.push({header: 'Perfil de energía'});
            for (const prof of this._availableProfiles) {
                entries.push({
                    label: PROFILE_LABELS_ES[prof] ?? prof,
                    checked: prof === this._activePowerProfile,
                    action: () => this._setPowerProfile(prof),
                });
            }
            entries.push({separator: true});
        }

        entries.push({label: 'Abrir Monitor del sistema…', action: () => this._launchSystemMonitor()});

        const [x] = anchorBtn.get_transformed_position();
        const y = Main.panel.y + Main.panel.height + 4;
        this._cascadeMenu?.open(entries, x - 110, y);
    }

    _openAccountMenu(anchorBtn) {
        this._callbacks?.closeControlCenter?.();
        this._callbacks?.closeCalendar?.();
        this._callbacks?.closeIsland?.();

        const realName = GLib.get_real_name();
        const userName = GLib.get_user_name() || 'usuario';
        const displayName = realName && realName !== 'Unknown' ? realName : userName;
        const sysActions = SystemActions.getDefault();

        const entries = [
            {header: `${displayName} (@${userName})`},
            {separator: true},
            {label: 'Configuración de cuenta…', action: () => launchSettingsPanel('system')},
            {label: 'Ajustes de WinOs…', action: () => this._openPrefsAtPage('general')},
            {separator: true},
            {label: 'Bloquear pantalla', shortcut: 'Super+L', disabled: !sysActions.canLockScreen, action: () => sysActions.activateLockScreen()},
            {label: 'Cerrar sesión…', disabled: !sysActions.canLogout, action: () => sysActions.activateLogout()},
        ];

        const [x] = anchorBtn.get_transformed_position();
        const y = Main.panel.y + Main.panel.height + 4;
        this._cascadeMenu?.open(entries, x - 180, y);
    }

    _openRightClickBarMenu(clickedItemId, screenX) {
        this._callbacks?.closeControlCenter?.();
        this._callbacks?.closeCalendar?.();
        this._callbacks?.closeIsland?.();

        const locked = this._settings?.get_boolean('topbar-lock-icons') ?? false;
        const autoHide = this._settings?.get_boolean('topbar-autohide') ?? false;
        const customIcons = !isDefaultTopBarSet(this._getEnabledItems());

        const buildCategoriesSubmenu = () => TOPBAR_CATEGORIES.map(cat => ({
            label: cat.title,
            submenu: () => {
                const enabledSet = new Set(this._getEnabledItems());
                return cat.items.map(item => {
                    const isOn = enabledSet.has(item.id);
                    return {
                        label: item.label,
                        checked: isOn,
                        disabled: isOn && locked,
                        keepOpen: true,
                        action: () => {
                            const curSet = new Set(this._getEnabledItems());
                            const nextOn = !curSet.has(item.id);
                            if (!nextOn && this._settings?.get_boolean('topbar-lock-icons'))
                                return true;
                            this._setItemEnabled(item.id, nextOn);
                            return nextOn;
                        },
                    };
                });
            },
        }));

        const entries = [];
        if (clickedItemId && TOPBAR_ITEMS_BY_ID[clickedItemId]) {
            const itemName = TOPBAR_ITEMS_BY_ID[clickedItemId].label;
            entries.push({
                label: `Quitar «${itemName}» de la barra`,
                disabled: locked,
                action: () => this._setItemEnabled(clickedItemId, false),
            });
            entries.push({separator: true});
        }

        entries.push({
            label: 'Añadir ícono a la barra',
            submenu: buildCategoriesSubmenu,
        });
        entries.push({separator: true});
        entries.push({
            label: 'Ocultar barra automáticamente',
            checked: autoHide,
            action: () => {
                if (this._settings)
                    this._settings.set_boolean('topbar-autohide', !autoHide);
            },
        });
        entries.push({
            label: 'Bloquear íconos de la barra',
            checked: locked,
            action: () => {
                if (this._settings)
                    this._settings.set_boolean('topbar-lock-icons', !locked);
            },
        });
        entries.push({
            label: 'Restaurar todos los íconos de la barra',
            disabled: !customIcons,
            action: () => this._restoreDefaultItems(),
        });
        entries.push({separator: true});
        entries.push({
            label: 'Ajustes de la barra de menús…',
            action: () => this._openPrefsAtPage('topbar'),
        });

        const y = Main.panel.y + Main.panel.height + 4;
        this._cascadeMenu?.open(entries, screenX, y);
    }

    getClockAnchorRect() {
        const btn = this._itemWidgets.get('clock');
        if (!btn || !btn.visible)
            return null;
        try {
            const [x] = btn.get_transformed_position();
            const width = btn.width;
            if (width > 0)
                return {x, width};
        } catch (_e) {
            // Ignorar si no está mapeado todavía.
        }
        return null;
    }

    openNativeDateMenu() {
        const dateMenu = Main.panel.statusArea?.dateMenu;
        if (!dateMenu?.menu)
            return;
        try {
            const container = dateMenu.container ?? dateMenu;
            dateMenu.menu.toggle();
            if (dateMenu.menu.isOpen && !container.visible) {
                const anchor = this._itemWidgets.get('bell') ?? this._itemWidgets.get('clock') ?? this._rightStrip;
                if (anchor && typeof dateMenu.menu._boxPointer?.setPosition === 'function')
                    dateMenu.menu._boxPointer.setPosition(anchor, 0.5);
            }
        } catch (_e) {
            // Ignorar si no se puede abrir.
        }
    }

    // ---------- Ocultación reversible de indicadores nativos redundantes y auto-hide ----------

    _setNativeActorHidden(key, actor, hide) {
        if (!actor)
            return;
        if (hide) {
            if (!this._savedNativeVis.has(key))
                this._savedNativeVis.set(key, {actor, visible: actor.visible});
            actor.visible = false;
        } else if (this._savedNativeVis.has(key)) {
            const saved = this._savedNativeVis.get(key);
            if (saved?.actor)
                saved.actor.visible = saved.visible;
            this._savedNativeVis.delete(key);
        }
    }

    _syncNativeIndicators(topbarEnabled) {
        const status = Main.panel.statusArea ?? {};
        const items = this._getEnabledItems();
        const ccEnabled = this._settings?.get_boolean('control-center-enabled') ?? true;

        this._setNativeActorHidden('activities', status.activities?.container ?? status.activities, topbarEnabled);
        this._setNativeActorHidden('dateMenu', status.dateMenu?.container ?? status.dateMenu, topbarEnabled && items.includes('clock'));
        this._setNativeActorHidden(
            'quickSettings',
            status.quickSettings?.container ?? status.quickSettings,
            topbarEnabled && ccEnabled && items.includes('control')
        );
        this._setNativeActorHidden('a11y', status.a11y?.container ?? status.a11y, topbarEnabled);
    }

    _restoreNativeIndicators() {
        for (const [, saved] of this._savedNativeVis.entries()) {
            try {
                if (saved?.actor)
                    saved.actor.visible = saved.visible;
            } catch (_e) {
                // Ignorar.
            }
        }
        this._savedNativeVis.clear();
    }

    _syncEdgeTrigger() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._edgeTrigger || !this._settings)
            return;
        const autoHide = this._settings.get_boolean('topbar-enabled') &&
            this._settings.get_boolean('topbar-autohide');
        this._edgeTrigger.set_position(monitor.x, monitor.y);
        this._edgeTrigger.set_size(monitor.width, 2);
        this._edgeTrigger.visible = autoHide;
        if (!autoHide && this._barHidden)
            this._setBarAutoHidden(false);
        else if (autoHide && !this._panelHover && !this._cascadeMenu?.isOpen)
            this._scheduleAutoHide();
    }

    _cancelEdgeReveal() {
        if (this._edgeRevealTimer) {
            GLib.source_remove(this._edgeRevealTimer);
            this._edgeRevealTimer = 0;
        }
    }

    _cancelHideGrace() {
        if (this._hideGraceTimer) {
            GLib.source_remove(this._hideGraceTimer);
            this._hideGraceTimer = 0;
        }
    }

    _scheduleAutoHide() {
        this._cancelHideGrace();
        if (!this._enabled || !this._settings)
            return;
        const autoHide = this._settings.get_boolean('topbar-enabled') &&
            this._settings.get_boolean('topbar-autohide');
        if (!autoHide || this._panelHover || this._cascadeMenu?.isOpen || Main.overview.visible)
            return;
        this._hideGraceTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 360, () => {
            this._hideGraceTimer = 0;
            if (!this._panelHover && !this._cascadeMenu?.isOpen && !Main.overview.visible)
                this._setBarAutoHidden(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    _setBarAutoHidden(hidden) {
        const panelBox = Main.layoutManager?.panelBox;
        if (!panelBox)
            return;
        this._barHidden = hidden;
        const h = Main.panel.height || TOPBAR.baseHeight;
        const reduceMotion = this._settings?.get_boolean('reduce-motion') ?? false;
        panelBox.remove_all_transitions();
        if (reduceMotion) {
            panelBox.translation_y = hidden ? -h : 0;
        } else {
            panelBox.ease({
                translation_y: hidden ? -h : 0,
                duration: hidden ? 200 : 180,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    // ---------- Aplicación de configuración en vivo ----------

    applySettings() {
        if (!this._enabled || !this._settings)
            return;

        const enabled = this._settings.get_boolean('topbar-enabled');
        const showAppTitle = this._settings.get_boolean('topbar-show-app-title');

        if (this._leftStrip)
            this._leftStrip.visible = enabled;
        if (this._appBtn)
            this._appBtn.visible = enabled && showAppTitle;
        if (this._rightStrip)
            this._rightStrip.visible = enabled;

        this._syncNativeIndicators(enabled);

        if (!enabled) {
            this._weather?.setConsumerActive('topbar', false);
            this._cascadeMenu?.close();
            this._setBarAutoHidden(false);
            this._syncEdgeTrigger();
            this._restorePanelLook();
            return;
        }

        const panel = Main.panel;
        const height = clamp(this._settings.get_int('topbar-height'), TOPBAR.minHeight, TOPBAR.maxHeight);
        const opacityPct = clamp(this._settings.get_int('topbar-opacity'), 15, 95);
        const floating = this._settings.get_boolean('topbar-floating');
        const styleMode = this._settings.get_string('glass-style-mode') || 'clear';
        const liveBlurWanted = this._settings.get_boolean('glass-live-blur');
        const blurStrength = this._settings.get_int('glass-blur-strength');

        // Cristal translúcido luminoso fiel a WinOs Windows (brightness ~ 1.0, sin tinte negro pesado).
        const isClear = styleMode !== 'default';
        const blurActive = setLiveBlur(
            panel,
            liveBlurWanted,
            Math.min(blurStrength, 18),
            isClear ? 1.0 : 0.94
        );

        const baseRatio = opacityPct / 100.0;
        const topAlpha = isClear
            ? clamp(baseRatio * (blurActive ? 0.62 : 0.85), 0.14, 0.72)
            : clamp(baseRatio + 0.18, 0.25, 0.90);
        const bottomAlpha = clamp(topAlpha * 0.78, 0.10, 0.86);

        const styles = [
            `height: ${height}px;`,
            fontFamilyCss(),
            'background-gradient-direction: vertical;',
            `background-gradient-start: ${rgba(TOPBAR.rgb, topAlpha)};`,
            `background-gradient-end: ${rgba(TOPBAR.rgb, bottomAlpha)};`,
            'border-bottom: 1px solid rgba(255, 255, 255, 0.14);',
            'box-shadow: none;',
            'color: rgba(255, 255, 255, 0.95);',
        ];

        if (floating) {
            styles.push(
                'margin: 4px 10px 0 10px;',
                'border-radius: 12px;',
                'border: 1px solid rgba(255, 255, 255, 0.18);'
            );
            panel.add_style_class_name('winos-topbar-floating');
        } else {
            panel.remove_style_class_name('winos-topbar-floating');
        }

        panel.add_style_class_name('winos-topbar');
        panel.set_height(height);
        panel.set_style(styles.join(' '));
        this._panelStyled = true;

        this._rebuildRightItems();
        this._syncEdgeTrigger();
    }

    _restorePanelLook() {
        if (!this._panelStyled)
            return;

        const panel = Main.panel;
        clearLiveBlur(panel);
        panel.remove_style_class_name('winos-topbar');
        panel.remove_style_class_name('winos-topbar-floating');
        panel.set_style(this._savedPanelStyle);
        panel.set_height(this._savedPanelHeight > 0 ? this._savedPanelHeight : -1);
        this._panelStyled = false;
    }

    destroy() {
        this._enabled = false;
        this._cancelEdgeReveal();
        this._cancelHideGrace();
        this._weather?.setConsumerActive('topbar', false);
        if (this._unsubWeather) {
            this._unsubWeather();
            this._unsubWeather = null;
        }
        this._weather = null;
        this._weatherGlyph = null;
        this._weatherTempLabel = null;

        this._stopClockTimer();

        if (this._metricsTimerId) {
            GLib.source_remove(this._metricsTimerId);
            this._metricsTimerId = 0;
        }

        if (this._cascadeMenu) {
            this._cascadeMenu.destroy();
            this._cascadeMenu = null;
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
        this._tracker = null;

        this._setBarAutoHidden(false);
        if (this._edgeTrigger) {
            try {
                Main.layoutManager.removeChrome(this._edgeTrigger);
            } catch (_e) {
                // Ignorar.
            }
            this._edgeTrigger.destroy();
            this._edgeTrigger = null;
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

        if (this._powerProfilesProxy && this._powerProfilesChangedId) {
            this._powerProfilesProxy.disconnect(this._powerProfilesChangedId);
            this._powerProfilesChangedId = 0;
        }
        this._powerProfilesProxy = null;

        if (this._nmClient) {
            for (const id of this._nmSignals) {
                try {
                    this._nmClient.disconnect(id);
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._nmSignals = [];
        this._nmClient = null;

        this._detachSink();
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

        for (const source of [...this._notifSourceSignals.keys()])
            this._untrackNotifSource(source);
        this._notifSourceSignals.clear();

        if (this._leftStrip) {
            if (this._leftStrip.get_parent() === Main.panel._leftBox)
                Main.panel._leftBox.remove_child(this._leftStrip);
            this._leftStrip.destroy();
            this._leftStrip = null;
        }

        if (this._rightStrip) {
            if (this._rightStrip.get_parent() === Main.panel._rightBox)
                Main.panel._rightBox.remove_child(this._rightStrip);
            this._rightStrip.destroy();
            this._rightStrip = null;
        }

        this._itemWidgets.clear();
        this._restoreNativeIndicators();
        this._restorePanelLook();

        this._logoBtn = null;
        this._appBtn = null;
        this._appLabel = null;
        this._clockLabel = null;
        this._batteryPctLabel = null;
        this._batteryGlyph = null;
        this._wifiIcon = null;
        this._soundIcon = null;
        this._bellBadge = null;
        this._bellBadgeLabel = null;
        this._statsLabel = null;
        this._netSpeedLabel = null;
        this._avatarContainer = null;
        this._focusedApp = null;
        this._focusedWindow = null;
        this._callbacks = null;
        this._savedPanelStyle = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
