// Centro de Control flotante Liquid Glass de WinOs-linux (Fase 3 — paridad 100 % con ..\WinOs).
// Sin recuadro exterior envolvente: cada cápsula de control, cada deslizador, la tarjeta
// multimedia opcional y la píldora inferior «Editar controles» flotan individualmente sobre
// el escritorio con su propio RoundedBlurBackdrop (SDF GLSL) y GlassRimOverlay.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import NM from 'gi://NM';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {
    CC_CONTROLS_CATALOG,
    CC_DEFAULT_CONTROLS,
    normalizeCcControls,
} from '../core/ccCatalog.js';
import {
    RoundedBlurBackdrop,
    attachGlassRim,
    buildGlassSurfaceStyle,
} from '../core/glass.js';
import {
    CONTROL_CENTER,
    DURATIONS,
    TOPBAR,
    clamp,
    fontFamilyCss,
} from '../core/tokens.js';

const RFKILL_BUS = 'org.gnome.SettingsDaemon.Rfkill';
const RFKILL_PATH = '/org/gnome/SettingsDaemon/Rfkill';
const RFKILL_IFACE = 'org.gnome.SettingsDaemon.Rfkill';

const POWER_PROFILES_BUS = 'org.freedesktop.UPower.PowerProfiles';
const POWER_PROFILES_PATH = '/org/freedesktop/UPower/PowerProfiles';
const POWER_PROFILES_IFACE = 'org.freedesktop.UPower.PowerProfiles';

function unpackVariant(value) {
    if (value === null || value === undefined)
        return null;
    if (typeof value.recursiveUnpack === 'function')
        return value.recursiveUnpack();
    if (typeof value.deepUnpack === 'function')
        return value.deepUnpack();
    return value;
}

function tryOpenSettingsPanel(panelName) {
    try {
        const appSystem = Shell.AppSystem.get_default();
        const app = appSystem.lookup_app('org.gnome.Settings.desktop');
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
        // Respaldo por binario.
    }
    try {
        const argv = panelName ? ['gnome-control-center', panelName] : ['gnome-control-center'];
        GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
    } catch (_e) {
        // Ignorar si gnome-control-center no está disponible.
    }
}

function findLocalSendApp() {
    const appSystem = Shell.AppSystem.get_default();
    const candidates = [
        'org.localsend.localsend_app.desktop',
        'localsend_app.desktop',
        'localsend.desktop',
    ];
    for (const id of candidates) {
        const app = appSystem.lookup_app(id);
        if (app)
            return {app, bin: null};
    }
    for (const bin of ['localsend_app', 'localsend']) {
        if (GLib.find_program_in_path(bin))
            return {app: null, bin};
    }
    return null;
}

export class WinOsControlCenter {
    constructor(extension, settings, mpris, callbacks, logDebug) {
        this._extension = extension;
        this._settings = settings;
        this._mpris = mpris;
        this._callbacks = callbacks ?? {};
        this._logDebug = logDebug ?? (() => {});

        this._enabled = false;
        this._isOpen = false;
        this._editMode = false;
        this._keybindingAdded = false;
        this._cancellable = null;
        this._signals = [];

        // Controladores del sistema
        this._interfaceSettings = null;
        this._notifSettings = null;
        this._colorSettings = null;
        this._systemGSettingsSignals = [];

        this._nmClient = null;
        this._nmSignals = [];
        this._btClient = null;
        this._btSignals = [];
        this._rfkillProxy = null;
        this._rfkillChangedId = 0;

        this._powerProfilesProxy = null;
        this._powerProfilesChangedId = 0;
        this._activePowerProfile = 'balanced';
        this._hasPowerSaver = false;

        this._mixer = null;
        this._mixerSink = null;
        this._mixerSignals = [];
        this._sinkSignals = [];
        this._syncingVolume = false;
        this._draggingVolume = false;

        this._brightnessManager = null;
        this._brightnessChangedId = 0;
        this._brightnessScale = null;
        this._brightnessScaleId = 0;
        this._syncingBrightness = false;

        this._unsubMpris = null;
        this._pollingMedia = false;
        this._mediaSnap = null;

        // Contenedor raíz transparente (SIN caja ni marco exterior)
        this._backdrop = null;
        this._stage = null;
        this._floatingCards = []; // [{container, surface, blurBackdrop, rim, radius, x, y, w, h, variant, isWhite}]

        // Referencias activas reconstruidas dinámicamente según cc-enabled-controls
        this._tileRefs = new Map();
        this._brightnessSlider = null;
        this._brightnessValueLabel = null;
        this._volumeSlider = null;
        this._volumePctLabel = null;
        this._volumeMuteIcon = null;
        this._mediaRefs = null;
    }

    get isOpen() {
        return this._isOpen;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;
        this._cancellable = new Gio.Cancellable();

        this._buildRootActors();
        this._initSystemGSettings();
        this._initNetworkManager();
        this._initBluetoothAndRfkill();
        this._initPowerProfiles();
        this._initVolume();
        this._initBrightness();
        this._initMpris();
        this._connectShellSignals();
        this._registerKeybinding();

        this.applySettings();
        this._logDebug('Centro de Control flotante WinOs habilitado.');
    }

    _buildRootActors() {
        this._backdrop = new St.Widget({
            reactive: true,
            visible: false,
            style_class: 'winos-cc-backdrop',
        });
        this._signals.push({
            obj: this._backdrop,
            id: this._backdrop.connect('button-press-event', () => {
                this.close();
                return Clutter.EVENT_STOP;
            }),
        });
        Main.uiGroup.add_child(this._backdrop);
        this._backdrop.hide();

        this._stage = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            can_focus: true,
            visible: false,
            clip_to_allocation: false,
            style_class: 'winos-cc-stage',
        });
        this._signals.push({
            obj: this._stage,
            id: this._stage.connect('key-press-event', (_actor, event) => {
                if (event.get_key_symbol() === Clutter.KEY_Escape) {
                    if (this._editMode) {
                        this._editMode = false;
                        this._rebuildAndLayout();
                    } else {
                        this.close();
                    }
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._signals.push({
            obj: this._stage,
            id: this._stage.connect('destroy', () => {
                this._enabled = false;
                this._isOpen = false;
                this._stage = null;
                this._floatingCards = [];
                this._tileRefs.clear();
            }),
        });

        Main.uiGroup.add_child(this._stage);
        this._stage.hide();
    }

    // ---------- Fábrica de cápsulas flotantes individuales (cada una con su propio blur + rim) ----------

    _clearFloatingCards() {
        for (const card of this._floatingCards) {
            try {
                card.blurBackdrop?.destroy();
            } catch (_e) {
                // Ignorar.
            }
            if (card.container) {
                try {
                    if (card.container.get_parent() === this._stage)
                        this._stage.remove_child(card.container);
                    card.container.destroy();
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._floatingCards = [];
        this._tileRefs.clear();
        this._brightnessSlider = null;
        this._brightnessValueLabel = null;
        this._volumeSlider = null;
        this._volumePctLabel = null;
        this._volumeMuteIcon = null;
        this._mediaRefs = null;
    }

    _createFloatingGlassHost(surfaceActor, {x, y, w, h, radius, variant = 'controlCenter', rimOpacity = CONTROL_CENTER.rimSoft, isAccent = false}) {
        const container = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            clip_to_allocation: false,
        });

        const blurBackdrop = new RoundedBlurBackdrop();
        container.add_child(blurBackdrop.actor);

        surfaceActor.set_position(0, 0);
        surfaceActor.set_size(w, h);
        container.add_child(surfaceActor);

        const rim = attachGlassRim(container, surfaceActor, {
            radius,
            opacity: rimOpacity,
            enabled: true,
        });

        container.set_position(x, y);
        container.set_size(w, h);
        this._stage.add_child(container);

        const entry = {
            container,
            surface: surfaceActor,
            blurBackdrop,
            rim,
            radius,
            x,
            y,
            w,
            h,
            variant,
            rimOpacity,
            isWhite: false,
            isAccent,
        };
        this._floatingCards.push(entry);
        return entry;
    }

    _styleFloatingCard(card, stageScreenX, stageScreenY) {
        if (!this._settings || !card?.surface)
            return;

        const styleMode = this._settings.get_string('glass-style-mode') || 'clear';
        const opacityPct = this._settings.get_int('glass-opacity');
        const liveBlurWanted = this._settings.get_boolean('glass-live-blur');
        const blurStrength = this._settings.get_int('glass-blur-strength');
        const rimEnabled = this._settings.get_boolean('glass-rim-enabled');

        if (card.isAccent) {
            card.blurBackdrop?.configure({enabled: false});
            card.surface.set_style([
                'background-gradient-direction: vertical;',
                'background-gradient-start: rgba(24, 144, 255, 0.94);',
                'background-gradient-end: rgba(10, 118, 236, 0.94);',
                `border-radius: ${card.radius}px;`,
                'border: 1px solid rgba(140, 212, 255, 0.50);',
                'box-shadow: none;',
                fontFamilyCss(),
            ].join(' '));
            card.rim?.configure({
                radius: card.radius,
                opacity: 0.35,
                light: false,
                enabled: rimEnabled,
            });
            return;
        }

        if (card.isWhite) {
            card.blurBackdrop?.configure({enabled: false});
            card.surface.set_style([
                'background-gradient-direction: vertical;',
                'background-gradient-start: rgba(248, 250, 255, 0.96);',
                'background-gradient-end: rgba(235, 239, 248, 0.92);',
                `border-radius: ${card.radius}px;`,
                'border: 1px solid rgba(255, 255, 255, 0.90);',
                'box-shadow: none;',
                fontFamilyCss(),
            ].join(' '));
            card.rim?.configure({
                radius: card.radius,
                opacity: 0.30,
                light: true,
                enabled: rimEnabled,
            });
            return;
        }

        const blurActive = card.blurBackdrop
            ? card.blurBackdrop.configure({
                enabled: liveBlurWanted,
                blurRadius: blurStrength,
                brightness: styleMode === 'default' ? 0.94 : 1.0,
                cornerRadius: card.radius,
            })
            : false;

        const css = buildGlassSurfaceStyle({
            variant: card.variant,
            styleMode,
            opacityPct,
            radius: card.radius,
            liveBlurActive: blurActive,
            rimEnabled,
        });
        card.surface.set_style(`${css} ${fontFamilyCss()}`);
        card.blurBackdrop?.syncBounds(
            0,
            0,
            card.w,
            card.h,
            stageScreenX + card.x,
            stageScreenY + card.y,
            card.radius
        );
        card.rim?.configure({
            radius: card.radius,
            opacity: card.rimOpacity,
            light: false,
            enabled: rimEnabled,
        });
        card.rim?.queue_repaint();
    }

    // ---------- Construcción de la vista principal (cápsulas flotantes) o modo «Editar controles» ----------

    _getEnabledControlIds() {
        if (!this._settings)
            return [...CC_DEFAULT_CONTROLS];
        return normalizeCcControls(this._settings.get_strv('cc-enabled-controls'));
    }

    _setControlEnabled(id, enabled) {
        if (!this._settings)
            return;
        const set = new Set(this._getEnabledControlIds());
        if (enabled)
            set.add(id);
        else
            set.delete(id);
        this._settings.set_strv('cc-enabled-controls', normalizeCcControls([...set]));
    }

    _hasWifiDevice() {
        if (!this._nmClient)
            return false;
        const devices = this._nmClient.get_devices() || [];
        return devices.some(d => d.get_device_type() === NM.DeviceType.WIFI);
    }

    _hasBluetoothHardware() {
        return Boolean(
            (this._btClient && this._btClient.default_adapter) ||
            Boolean(unpackVariant(this._rfkillProxy?.get_cached_property('BluetoothHasAirplaneMode')))
        );
    }

    _hasAirplaneHardware() {
        const rfkillHas = Boolean(unpackVariant(this._rfkillProxy?.get_cached_property('HasAirplaneMode')));
        return rfkillHas || this._hasWifiDevice() || this._hasBluetoothHardware();
    }

    _hasBrightnessHardware() {
        return Boolean(this._brightnessManager?.globalScale);
    }

    _rebuildAndLayout() {
        if (!this._enabled || !this._stage || !this._settings)
            return;

        this._clearFloatingCards();

        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        const topbarEnabled = this._settings.get_boolean('topbar-enabled');
        const topbarH = topbarEnabled
            ? clamp(this._settings.get_int('topbar-height'), TOPBAR.minHeight, TOPBAR.maxHeight)
            : TOPBAR.baseHeight;

        const totalW = Math.min(CONTROL_CENTER.width, monitor.width - 24);
        const gap = CONTROL_CENTER.gap;
        const tileW = Math.floor((totalW - gap) / 2);
        const tileH = CONTROL_CENTER.tileHeight;
        const tileRadius = Math.floor(tileH / 2);

        let curY = 0;

        if (this._editMode) {
            curY = this._buildEditControlsView(totalW, gap);
        } else {
            const enabledIds = this._getEnabledControlIds();
            const hideUnavailable = this._settings.get_boolean('cc-hide-unavailable-hardware');

            // 1. Filtrar tiles visibles respetando hardware disponible sin estirar nunca a ancho completo
            const visibleTiles = [];
            for (const id of enabledIds) {
                const spec = CC_CONTROLS_CATALOG.find(c => c.id === id);
                if (!spec || spec.kind !== 'tile')
                    continue;
                if (hideUnavailable) {
                    if (id === 'bluetooth' && !this._hasBluetoothHardware())
                        continue;
                    if (id === 'airplane' && !this._hasAirplaneHardware())
                        continue;
                }
                visibleTiles.push(id);
            }

            for (let i = 0; i < visibleTiles.length; i++) {
                const col = i % 2;
                const row = Math.floor(i / 2);
                const x = col * (tileW + gap);
                const y = row * (tileH + gap);
                this._buildFloatingTile(visibleTiles[i], x, y, tileW, tileH, tileRadius);
            }

            if (visibleTiles.length > 0) {
                const rows = Math.ceil(visibleTiles.length / 2);
                curY = rows * (tileH + gap);
            }

            // 2. Deslizador de Brillo en cápsula completa (solo si globalScale existe o el usuario eligió mostrarlo)
            if (enabledIds.includes('display') && (this._hasBrightnessHardware() || !hideUnavailable)) {
                this._buildBrightnessCapsule(0, curY, totalW, CONTROL_CENTER.sliderHeight);
                curY += CONTROL_CENTER.sliderHeight + gap;
            }

            // 3. Deslizador de Sonido en cápsula completa
            if (enabledIds.includes('sound')) {
                this._buildSoundCapsule(0, curY, totalW, CONTROL_CENTER.sliderHeight);
                curY += CONTROL_CENTER.sliderHeight + gap;
            }

            // 4. Tarjeta opcional «En reproducción» (configurable en «Editar controles»)
            if (enabledIds.includes('media')) {
                this._buildMediaCapsule(0, curY, totalW, CONTROL_CENTER.mediaHeight);
                curY += CONTROL_CENTER.mediaHeight + gap;
            }

            // 5. Píldora inferior flotante centrada «Editar controles»
            const chipW = Math.min(CONTROL_CENTER.editChipWidth, totalW);
            const chipH = CONTROL_CENTER.editChipHeight;
            const chipX = Math.round((totalW - chipW) * 0.5);
            this._buildEditChip(chipX, curY, chipW, chipH);
            curY += chipH;
        }

        const totalH = Math.max(80, curY);
        const stageX = monitor.x + monitor.width - totalW - CONTROL_CENTER.marginRight;
        const stageY = monitor.y + topbarH + CONTROL_CENTER.marginTop;

        this._backdrop.set_position(monitor.x, monitor.y);
        this._backdrop.set_size(monitor.width, monitor.height);

        this._stage.set_position(stageX, stageY);
        this._stage.set_size(totalW, totalH);

        this._syncAllStates();

        for (const card of this._floatingCards)
            this._styleFloatingCard(card, stageX, stageY);
    }

    _buildFloatingTile(id, x, y, w, h, radius) {
        const btn = new St.Button({
            style_class: 'winos-cc-capsule',
            can_focus: false,
            reactive: true,
        });

        const row = new St.BoxLayout({
            style_class: 'winos-cc-capsule-inner',
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const badge = new St.Bin({
            style_class: 'winos-cc-tile-badge',
            width: 34,
            height: 34,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_name: 'applications-system-symbolic',
            icon_size: 16,
            style_class: 'winos-cc-tile-icon',
        });
        badge.set_child(icon);

        const textCol = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'winos-cc-tile-text',
        });
        const titleLabel = new St.Label({
            text: '',
            style_class: 'winos-cc-tile-title',
        });
        titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const subLabel = new St.Label({
            text: '',
            style_class: 'winos-cc-tile-sub',
        });
        subLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        textCol.add_child(titleLabel);
        textCol.add_child(subLabel);
        row.add_child(badge);
        row.add_child(textCol);
        btn.set_child(row);

        const card = this._createFloatingGlassHost(btn, {x, y, w, h, radius});

        btn.connect('clicked', () => this._onTileClicked(id));

        this._tileRefs.set(id, {
            id,
            card,
            btn,
            badge,
            icon,
            titleLabel,
            subLabel,
            whiteWhenActive: id === 'dark',
        });
    }

    _updateTileVisual(id, {active = false, disabled = false, icon = null, title = null, sub = null}) {
        const ref = this._tileRefs.get(id);
        if (!ref || !this._enabled)
            return;

        if (icon)
            ref.icon.icon_name = icon;
        if (title !== null)
            ref.titleLabel.text = title;
        if (sub !== null) {
            ref.subLabel.text = sub;
            ref.subLabel.visible = sub.length > 0;
        }

        ref.btn.reactive = !disabled;
        ref.card.container.opacity = disabled ? 145 : 255;

        ref.btn.remove_style_class_name('winos-cc-capsule-white');
        ref.badge.remove_style_class_name('winos-cc-badge-active');
        ref.badge.remove_style_class_name('winos-cc-badge-dark');

        const wantWhite = Boolean(active && ref.whiteWhenActive);
        const whiteChanged = ref.card.isWhite !== wantWhite;
        ref.card.isWhite = wantWhite;

        if (wantWhite) {
            ref.btn.add_style_class_name('winos-cc-capsule-white');
            ref.badge.add_style_class_name('winos-cc-badge-dark');
        } else if (active) {
            ref.badge.add_style_class_name('winos-cc-badge-active');
        }

        if (whiteChanged && this._stage) {
            const [sx, sy] = this._stage.get_position();
            this._styleFloatingCard(ref.card, sx, sy);
        }
    }

    _buildBrightnessCapsule(x, y, w, h) {
        const radius = 26;
        const box = new St.BoxLayout({
            vertical: true,
            reactive: true,
            style_class: 'winos-cc-slider-capsule',
        });

        const hdr = new St.BoxLayout({
            style_class: 'winos-cc-card-header',
            x_expand: true,
        });
        hdr.add_child(new St.Label({
            text: 'Brillo',
            style_class: 'winos-cc-card-title',
            x_expand: true,
        }));
        this._brightnessValueLabel = new St.Label({
            text: '',
            style_class: 'winos-cc-card-value',
        });
        hdr.add_child(this._brightnessValueLabel);

        const row = new St.BoxLayout({
            style_class: 'winos-cc-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        row.add_child(new St.Icon({
            icon_name: 'display-brightness-symbolic',
            icon_size: 13,
            style_class: 'winos-cc-slider-icon-dim',
        }));

        this._brightnessSlider = new Slider(0.75);
        this._brightnessSlider.add_style_class_name('winos-cc-slider');
        this._brightnessSlider.x_expand = true;
        this._brightnessSlider.y_align = Clutter.ActorAlign.CENTER;
        this._brightnessSlider.connect('notify::value', () => {
            if (this._syncingBrightness || !this._brightnessScale)
                return;
            this._brightnessScale.value = clamp(this._brightnessSlider.value, 0, 1);
        });
        row.add_child(this._brightnessSlider);

        row.add_child(new St.Icon({
            icon_name: 'display-brightness-symbolic',
            icon_size: 17,
            style_class: 'winos-cc-slider-icon',
        }));

        box.add_child(hdr);
        box.add_child(row);
        this._createFloatingGlassHost(box, {x, y, w, h, radius});
    }

    _buildSoundCapsule(x, y, w, h) {
        const radius = 26;
        const box = new St.BoxLayout({
            vertical: true,
            reactive: true,
            style_class: 'winos-cc-slider-capsule',
        });

        const hdr = new St.BoxLayout({
            style_class: 'winos-cc-card-header',
            x_expand: true,
        });
        hdr.add_child(new St.Label({
            text: 'Sonido',
            style_class: 'winos-cc-card-title',
            x_expand: true,
        }));
        this._volumePctLabel = new St.Label({
            text: '0 %',
            style_class: 'winos-cc-card-value',
        });
        hdr.add_child(this._volumePctLabel);

        const row = new St.BoxLayout({
            style_class: 'winos-cc-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        row.add_child(new St.Icon({
            icon_name: 'audio-volume-low-symbolic',
            icon_size: 14,
            style_class: 'winos-cc-slider-icon-dim',
        }));

        this._volumeSlider = new Slider(0.5);
        this._volumeSlider.add_style_class_name('winos-cc-slider');
        this._volumeSlider.x_expand = true;
        this._volumeSlider.y_align = Clutter.ActorAlign.CENTER;
        this._volumeSlider.connect('drag-begin', () => {
            this._draggingVolume = true;
        });
        this._volumeSlider.connect('drag-end', () => {
            this._draggingVolume = false;
        });
        this._volumeSlider.connect('notify::value', () => {
            if (this._syncingVolume)
                return;
            this._applyVolumeValue(this._volumeSlider.value);
        });
        row.add_child(this._volumeSlider);

        row.add_child(new St.Icon({
            icon_name: 'audio-volume-high-symbolic',
            icon_size: 15,
            style_class: 'winos-cc-slider-icon',
        }));

        // Botón circular derecho de silencio / salida de audio (fiel a centro-de-control.png)
        const muteBtn = new St.Button({
            style_class: 'winos-cc-sound-output-btn',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._volumeMuteIcon = new St.Icon({
            icon_name: 'audio-volume-medium-symbolic',
            icon_size: 14,
            style_class: 'winos-cc-slider-icon',
        });
        muteBtn.set_child(this._volumeMuteIcon);
        muteBtn.connect('button-press-event', (_a, event) => {
            if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                this.close();
                tryOpenSettingsPanel('sound');
                return Clutter.EVENT_STOP;
            }
            if (event.get_button() === Clutter.BUTTON_PRIMARY) {
                this._toggleMute();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        row.add_child(muteBtn);

        box.add_child(hdr);
        box.add_child(row);
        this._createFloatingGlassHost(box, {x, y, w, h, radius});
    }

    _buildMediaCapsule(x, y, w, h) {
        const radius = 24;
        const box = new St.BoxLayout({
            reactive: true,
            style_class: 'winos-cc-media-capsule',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const artBin = new St.Bin({
            style_class: 'winos-island-media-art',
            width: 42,
            height: 42,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const artIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 20,
            style_class: 'winos-island-media-art-icon',
        });
        artBin.set_child(artIcon);

        const meta = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'winos-cc-media-meta',
        });
        const titleLabel = new St.Label({
            text: 'En reproducción',
            style_class: 'winos-cc-tile-title',
        });
        titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const artistLabel = new St.Label({
            text: 'Sin multimedia activa',
            style_class: 'winos-cc-tile-sub',
        });
        artistLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        meta.add_child(titleLabel);
        meta.add_child(artistLabel);

        const btns = new St.BoxLayout({
            style_class: 'winos-cc-media-btns',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const prevBtn = new St.Button({style_class: 'winos-cc-media-btn', can_focus: false});
        prevBtn.set_child(new St.Icon({icon_name: 'media-skip-backward-symbolic', icon_size: 14, style_class: 'winos-cc-slider-icon'}));
        prevBtn.connect('clicked', () => this._mpris?.previous());

        const playBtn = new St.Button({style_class: 'winos-cc-media-play-btn', can_focus: false});
        const playIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 15, style_class: 'winos-cc-slider-icon'});
        playBtn.set_child(playIcon);
        playBtn.connect('clicked', () => this._mpris?.playPause());

        const nextBtn = new St.Button({style_class: 'winos-cc-media-btn', can_focus: false});
        nextBtn.set_child(new St.Icon({icon_name: 'media-skip-forward-symbolic', icon_size: 14, style_class: 'winos-cc-slider-icon'}));
        nextBtn.connect('clicked', () => this._mpris?.next());

        btns.add_child(prevBtn);
        btns.add_child(playBtn);
        btns.add_child(nextBtn);

        box.add_child(artBin);
        box.add_child(meta);
        box.add_child(btns);

        this._mediaRefs = {artIcon, titleLabel, artistLabel, prevBtn, playBtn, playIcon, nextBtn};
        this._createFloatingGlassHost(box, {x, y, w, h, radius});
    }

    _buildEditChip(x, y, w, h) {
        const radius = Math.floor(h / 2);
        const btn = new St.Button({
            label: 'Editar controles',
            style_class: 'winos-cc-edit-chip',
            can_focus: false,
            reactive: true,
        });
        btn.connect('clicked', () => {
            this._editMode = true;
            this._rebuildAndLayout();
            this._stage?.grab_key_focus();
        });
        this._createFloatingGlassHost(btn, {x, y, w, h, radius, rimOpacity: 0.42});
    }

    _buildEditControlsView(totalW, gap) {
        const cardRadius = 24;
        const enabledSet = new Set(this._getEnabledControlIds());

        const panel = new St.BoxLayout({
            vertical: true,
            reactive: true,
            style_class: 'winos-cc-editor-panel',
        });

        const hdr = new St.BoxLayout({
            style_class: 'winos-cc-editor-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        hdr.add_child(new St.Label({
            text: 'Editar controles',
            style_class: 'winos-cc-editor-title',
            x_expand: true,
        }));
        const resetBtn = new St.Button({
            label: 'Restaurar',
            style_class: 'winos-cc-editor-small-btn',
            can_focus: false,
        });
        resetBtn.connect('clicked', () => {
            this._settings?.set_strv('cc-enabled-controls', [...CC_DEFAULT_CONTROLS]);
        });
        hdr.add_child(resetBtn);
        panel.add_child(hdr);

        const scroll = new St.ScrollView({
            style_class: 'winos-cc-editor-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            y_expand: true,
        });
        const list = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-cc-editor-list',
            x_expand: true,
        });
        scroll.set_child(list);

        for (const item of CC_CONTROLS_CATALOG) {
            const isOn = enabledSet.has(item.id);
            const rowBtn = new St.Button({
                style_class: isOn ? 'winos-cc-editor-row winos-cc-editor-row-on' : 'winos-cc-editor-row',
                can_focus: false,
                x_expand: true,
            });
            const rowBox = new St.BoxLayout({
                style_class: 'winos-cc-editor-row-inner',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            rowBox.add_child(new St.Icon({
                icon_name: item.icon,
                icon_size: 14,
                style_class: 'winos-cc-slider-icon',
            }));
            const lbl = new St.Label({
                text: item.label,
                style_class: 'winos-cc-editor-row-label',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            lbl.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            rowBox.add_child(lbl);

            const check = new St.Label({
                text: isOn ? '✓' : '+',
                style_class: isOn ? 'winos-cc-editor-check-on' : 'winos-cc-editor-check-off',
                y_align: Clutter.ActorAlign.CENTER,
            });
            rowBox.add_child(check);
            rowBtn.set_child(rowBox);

            rowBtn.connect('clicked', () => {
                const cur = new Set(this._getEnabledControlIds());
                this._setControlEnabled(item.id, !cur.has(item.id));
            });
            list.add_child(rowBtn);
        }
        panel.add_child(scroll);

        const cardH = 382;
        this._createFloatingGlassHost(panel, {x: 0, y: 0, w: totalW, h: cardH, radius: cardRadius});

        // Fila inferior flotante: Ajustes + Listo
        const footY = cardH + gap;
        const btnH = CONTROL_CENTER.editChipHeight;
        const btnRadius = Math.floor(btnH / 2);
        const halfW = Math.floor((totalW - gap) / 2);

        const prefsBtn = new St.Button({
            label: 'Preferencias…',
            style_class: 'winos-cc-edit-chip',
            can_focus: false,
            reactive: true,
        });
        prefsBtn.connect('clicked', () => {
            this.close();
            if (this._settings)
                this._settings.set_string('prefs-initial-page', 'island');
            this._extension?.openPreferences();
        });
        this._createFloatingGlassHost(prefsBtn, {x: 0, y: footY, w: halfW, h: btnH, radius: btnRadius});

        const doneBtn = new St.Button({
            label: 'Listo',
            style_class: 'winos-cc-edit-done',
            can_focus: false,
            reactive: true,
        });
        doneBtn.connect('clicked', () => {
            this._editMode = false;
            this._rebuildAndLayout();
        });
        this._createFloatingGlassHost(doneBtn, {x: halfW + gap, y: footY, w: halfW, h: btnH, radius: btnRadius, isAccent: true});

        return footY + btnH;
    }

    // ---------- Acciones de cada cápsula ----------

    _onTileClicked(id) {
        switch (id) {
        case 'wifi':
            this._onWifiClicked();
            return;
        case 'bluetooth':
            this._onBluetoothClicked();
            return;
        case 'dark':
            this._toggleDarkMode();
            return;
        case 'airplane':
            this._toggleAirplaneMode();
            return;
        case 'dnd':
            this._toggleDoNotDisturb();
            return;
        case 'localsend':
            this._onLocalSendClicked();
            return;
        case 'nightlight':
            this._toggleNightLight();
            return;
        case 'saver':
            this._toggleBatterySaver();
            return;
        case 'settings':
            this.close();
            tryOpenSettingsPanel(null);
            return;
        default:
            break;
        }
    }

    _syncAllStates() {
        this._syncNetworkUI();
        this._syncBluetoothUI();
        this._syncDarkModeUI();
        this._syncAirplaneUI();
        this._syncDndUI();
        this._syncLocalSendUI();
        this._syncNightLightUI();
        this._syncBatterySaverUI();
        this._syncSettingsTileUI();
        this._syncBrightnessValue();
        this._syncVolumeUI();
        this._syncMediaUI(this._mediaSnap);
    }

    // ---------- GSettings de sistema (Modo oscuro, No molestar, Luz nocturna) ----------

    _initSystemGSettings() {
        const bindSchema = (schemaId, key, handler) => {
            try {
                const source = Gio.SettingsSchemaSource.get_default();
                if (!source || !source.lookup(schemaId, true))
                    return null;
                const s = new Gio.Settings({schema_id: schemaId});
                const id = s.connect(`changed::${key}`, handler);
                this._systemGSettingsSignals.push({obj: s, id});
                return s;
            } catch (e) {
                this._logDebug(`Esquema de sistema ${schemaId} no disponible: ${e.message}`);
                return null;
            }
        };

        this._interfaceSettings = bindSchema('org.gnome.desktop.interface', 'color-scheme', () => {
            this._syncDarkModeUI();
        });
        this._notifSettings = bindSchema('org.gnome.desktop.notifications', 'show-banners', () => {
            this._syncDndUI();
        });
        this._colorSettings = bindSchema('org.gnome.settings-daemon.plugins.color', 'night-light-enabled', () => {
            this._syncNightLightUI();
        });
    }

    _syncDarkModeUI() {
        if (!this._interfaceSettings) {
            this._updateTileVisual('dark', {active: false, disabled: true, icon: 'dark-mode-symbolic', title: 'Modo oscuro', sub: 'No disponible'});
            return;
        }
        const active = this._interfaceSettings.get_string('color-scheme') === 'prefer-dark';
        this._updateTileVisual('dark', {
            active,
            disabled: false,
            icon: 'dark-mode-symbolic',
            title: 'Modo oscuro',
            sub: active ? 'Activado' : 'Desactivado',
        });
    }

    _toggleDarkMode() {
        if (!this._interfaceSettings)
            return;
        const active = this._interfaceSettings.get_string('color-scheme') === 'prefer-dark';
        this._interfaceSettings.set_string('color-scheme', active ? 'default' : 'prefer-dark');
    }

    _syncDndUI() {
        if (!this._notifSettings) {
            this._updateTileVisual('dnd', {active: false, disabled: true, icon: 'notifications-disabled-symbolic', title: 'No molestar', sub: 'No disponible'});
            return;
        }
        const active = !this._notifSettings.get_boolean('show-banners');
        this._updateTileVisual('dnd', {
            active,
            disabled: false,
            icon: 'notifications-disabled-symbolic',
            title: 'No molestar',
            sub: active ? 'Activado' : 'Desactivado',
        });
    }

    _toggleDoNotDisturb() {
        if (!this._notifSettings)
            return;
        const showBanners = this._notifSettings.get_boolean('show-banners');
        this._notifSettings.set_boolean('show-banners', !showBanners);
    }

    _syncNightLightUI() {
        if (!this._colorSettings) {
            this._updateTileVisual('nightlight', {active: false, disabled: true, icon: 'night-light-symbolic', title: 'Luz nocturna', sub: 'No disponible'});
            return;
        }
        const active = this._colorSettings.get_boolean('night-light-enabled');
        this._updateTileVisual('nightlight', {
            active,
            disabled: false,
            icon: 'night-light-symbolic',
            title: 'Luz nocturna',
            sub: active ? 'Activada' : 'Desactivada',
        });
    }

    _toggleNightLight() {
        if (!this._colorSettings)
            return;
        const active = this._colorSettings.get_boolean('night-light-enabled');
        this._colorSettings.set_boolean('night-light-enabled', !active);
    }

    _syncLocalSendUI() {
        const ls = findLocalSendApp();
        this._updateTileVisual('localsend', {
            active: false,
            disabled: false,
            icon: 'emblem-shared-symbolic',
            title: ls ? 'LocalSend' : 'Compartir',
            sub: ls ? 'Abrir app' : 'Ajustes de red',
        });
    }

    _onLocalSendClicked() {
        this.close();
        const ls = findLocalSendApp();
        if (ls?.app) {
            ls.app.activate();
            return;
        }
        if (ls?.bin) {
            try {
                GLib.spawn_async(null, [ls.bin], null, GLib.SpawnFlags.SEARCH_PATH, null);
                return;
            } catch (_e) {
                // Caer en ajustes de compartir.
            }
        }
        tryOpenSettingsPanel('sharing');
    }

    _syncSettingsTileUI() {
        this._updateTileVisual('settings', {
            active: false,
            disabled: false,
            icon: 'preferences-system-symbolic',
            title: 'Ajustes',
            sub: 'del sistema',
        });
    }

    // ---------- Red (NetworkManager) ----------

    _initNetworkManager() {
        try {
            NM.Client.new_async(this._cancellable, (_obj, res) => {
                if (!this._enabled)
                    return;
                try {
                    this._nmClient = NM.Client.new_finish(res);
                    this._nmSignals.push(
                        this._nmClient.connect('notify::wireless-enabled', () => this._syncNetworkUI()),
                        this._nmClient.connect('notify::wireless-hardware-enabled', () => this._syncNetworkUI()),
                        this._nmClient.connect('notify::primary-connection', () => this._syncNetworkUI()),
                        this._nmClient.connect('notify::connectivity', () => this._syncNetworkUI()),
                        this._nmClient.connect('device-added', () => this._onHardwareTopologyChanged()),
                        this._nmClient.connect('device-removed', () => this._onHardwareTopologyChanged())
                    );
                    this._onHardwareTopologyChanged();
                } catch (e) {
                    this._logDebug(`NetworkManager no disponible: ${e.message}`);
                }
            });
        } catch (e) {
            this._logDebug(`Error al iniciar NM.Client: ${e.message}`);
        }
    }

    _formatWiredSubtitle(primaryId) {
        if (!primaryId)
            return 'Conectada';
        const clean = primaryId.trim();
        if (
            clean.length === 0 ||
            /^(netplan-|enp\d|eth\d|eno\d|ens\d|wired connection|conexi[oó]n cableada)/i.test(clean)
        )
            return 'Conectada';
        return clean;
    }

    _syncNetworkUI() {
        if (!this._nmClient) {
            this._updateTileVisual('wifi', {active: false, disabled: true, icon: 'network-offline-symbolic', title: 'Red', sub: 'No disponible'});
            return;
        }

        const hasWifi = this._hasWifiDevice();
        const primary = this._nmClient.get_primary_connection();
        const primaryType = primary ? primary.get_connection_type() : '';
        const primaryId = primary ? primary.get_id() : '';

        if (hasWifi) {
            const on = Boolean(this._nmClient.wireless_enabled && this._nmClient.wireless_hardware_enabled);
            let sub = on ? 'Activado' : 'Desactivado';
            if (on && primaryType === '802-11-wireless' && primaryId)
                sub = primaryId;
            this._updateTileVisual('wifi', {
                active: on,
                disabled: !this._nmClient.wireless_hardware_enabled,
                icon: on ? 'network-wireless-signal-excellent-symbolic' : 'network-wireless-offline-symbolic',
                title: 'Wi-Fi',
                sub,
            });
            return;
        }

        const wiredConnected = Boolean(primary && primaryType === '802-3-ethernet');
        const anyConnected = Boolean(primary);
        this._updateTileVisual('wifi', {
            active: anyConnected,
            disabled: false,
            icon: wiredConnected ? 'network-wired-symbolic' : 'network-offline-symbolic',
            title: wiredConnected ? 'Ethernet' : 'Red',
            sub: anyConnected ? this._formatWiredSubtitle(primaryId) : 'Desconectada',
        });
    }

    _onWifiClicked() {
        if (!this._nmClient)
            return;
        if (this._hasWifiDevice() && this._nmClient.wireless_hardware_enabled) {
            this._nmClient.wireless_enabled = !this._nmClient.wireless_enabled;
            this._syncNetworkUI();
            return;
        }
        this.close();
        tryOpenSettingsPanel('network');
    }

    // ---------- Bluetooth y Modo avión (Rfkill + GnomeBluetooth) ----------

    async _initBluetoothAndRfkill() {
        try {
            const mod = await import('gi://GnomeBluetooth?version=3.0');
            if (!this._enabled)
                return;
            const GnomeBluetooth = mod.default;
            this._btClient = new GnomeBluetooth.Client();
            this._btSignals.push(
                this._btClient.connect('notify::default-adapter', () => this._onHardwareTopologyChanged()),
                this._btClient.connect('notify::default-adapter-powered', () => this._syncBluetoothUI()),
                this._btClient.connect('notify::default-adapter-state', () => this._syncBluetoothUI())
            );
        } catch (e) {
            this._logDebug(`GnomeBluetooth no disponible: ${e.message}`);
        }

        Gio.DBusProxy.new(
            Gio.DBus.session,
            Gio.DBusProxyFlags.DO_NOT_AUTO_START | Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES,
            null,
            RFKILL_BUS,
            RFKILL_PATH,
            RFKILL_IFACE,
            this._cancellable,
            (_src, res) => {
                if (!this._enabled)
                    return;
                try {
                    this._rfkillProxy = Gio.DBusProxy.new_finish(res);
                    this._rfkillChangedId = this._rfkillProxy.connect('g-properties-changed', () => {
                        this._syncBluetoothUI();
                        this._syncAirplaneUI();
                    });
                } catch (_e) {
                    this._rfkillProxy = null;
                }
                this._onHardwareTopologyChanged();
            }
        );
    }

    _syncBluetoothUI() {
        const hasAdapter = this._hasBluetoothHardware();
        if (!hasAdapter) {
            this._updateTileVisual('bluetooth', {
                active: false,
                disabled: true,
                icon: 'bluetooth-disabled-symbolic',
                title: 'Bluetooth',
                sub: 'No disponible',
            });
            return;
        }

        const airplane = Boolean(unpackVariant(this._rfkillProxy?.get_cached_property('BluetoothAirplaneMode')));
        const powered = this._btClient ? Boolean(this._btClient.default_adapter_powered) : !airplane;
        const active = powered && !airplane;

        this._updateTileVisual('bluetooth', {
            active,
            disabled: false,
            icon: active ? 'bluetooth-active-symbolic' : 'bluetooth-disabled-symbolic',
            title: 'Bluetooth',
            sub: active ? 'Activado' : 'Desactivado',
        });
    }

    _onBluetoothClicked() {
        if (!this._rfkillProxy || !this._rfkillProxy.get_name_owner()) {
            this.close();
            tryOpenSettingsPanel('bluetooth');
            return;
        }
        const cur = Boolean(unpackVariant(this._rfkillProxy.get_cached_property('BluetoothAirplaneMode')));
        this._setRfkillProperty('BluetoothAirplaneMode', !cur);
    }

    _syncAirplaneUI() {
        const hasRadio = this._hasAirplaneHardware();
        const active = Boolean(unpackVariant(this._rfkillProxy?.get_cached_property('AirplaneMode')));
        this._updateTileVisual('airplane', {
            active,
            disabled: !hasRadio,
            icon: 'airplane-mode-symbolic',
            title: 'Modo avión',
            sub: !hasRadio ? 'Sin radio' : (active ? 'Activado' : 'Desactivado'),
        });
    }

    _toggleAirplaneMode() {
        if (!this._rfkillProxy || !this._rfkillProxy.get_name_owner()) {
            this.close();
            tryOpenSettingsPanel('network');
            return;
        }
        const cur = Boolean(unpackVariant(this._rfkillProxy.get_cached_property('AirplaneMode')));
        this._setRfkillProperty('AirplaneMode', !cur);
    }

    _setRfkillProperty(propName, boolVal) {
        Gio.DBus.session.call(
            RFKILL_BUS,
            RFKILL_PATH,
            'org.freedesktop.DBus.Properties',
            'Set',
            new GLib.Variant('(ssv)', [
                RFKILL_IFACE,
                propName,
                new GLib.Variant('b', boolVal),
            ]),
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            this._cancellable,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (_e) {
                    // Ignorar.
                }
            }
        );
    }

    // ---------- Ahorro de batería (power-profiles-daemon) ----------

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
                    this._syncBatterySaverUI();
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
            this._hasPowerSaver = profiles.some(p => p && p.Profile === 'power-saver');
        }
        this._syncBatterySaverUI();
    }

    _syncBatterySaverUI() {
        const available = Boolean(this._powerProfilesProxy && this._hasPowerSaver);
        const active = available && this._activePowerProfile === 'power-saver';
        this._updateTileVisual('saver', {
            active,
            disabled: !available,
            icon: 'power-profile-power-saver-symbolic',
            title: 'Ahorro',
            sub: !available ? 'No disponible' : (active ? 'Activado' : 'Desactivado'),
        });
    }

    _toggleBatterySaver() {
        if (!this._powerProfilesProxy || !this._hasPowerSaver)
            return;
        const next = this._activePowerProfile === 'power-saver' ? 'balanced' : 'power-saver';
        Gio.DBus.system.call(
            POWER_PROFILES_BUS,
            POWER_PROFILES_PATH,
            'org.freedesktop.DBus.Properties',
            'Set',
            new GLib.Variant('(ssv)', [
                POWER_PROFILES_IFACE,
                'ActiveProfile',
                new GLib.Variant('s', next),
            ]),
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            this._cancellable,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                    this._activePowerProfile = next;
                    this._syncBatterySaverUI();
                } catch (_e) {
                    // Ignorar.
                }
            }
        );
    }

    // ---------- Volumen (Gvc.MixerControl) ----------

    _initVolume() {
        try {
            this._mixer = Volume.getMixerControl();
            this._mixerSignals.push(
                this._mixer.connect('default-sink-changed', () => this._attachDefaultSink()),
                this._mixer.connect('state-changed', () => this._attachDefaultSink())
            );
            this._attachDefaultSink();
        } catch (e) {
            this._logDebug(`MixerControl no disponible: ${e.message}`);
        }
    }

    _detachDefaultSink() {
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

    _attachDefaultSink() {
        this._detachDefaultSink();
        if (!this._mixer)
            return;
        const sink = this._mixer.get_default_sink();
        if (!sink) {
            this._syncVolumeUI();
            return;
        }
        this._mixerSink = sink;
        this._sinkSignals.push(
            sink.connect('notify::volume', () => this._syncVolumeUI()),
            sink.connect('notify::is-muted', () => this._syncVolumeUI())
        );
        this._syncVolumeUI();
    }

    _syncVolumeUI() {
        if (!this._volumeSlider || !this._volumePctLabel || !this._volumeMuteIcon)
            return;
        if (!this._mixer || !this._mixerSink) {
            this._volumeMuteIcon.icon_name = 'audio-volume-muted-symbolic';
            this._volumePctLabel.text = 'Sin salida';
            this._volumeSlider.reactive = false;
            return;
        }

        const maxNorm = this._mixer.get_vol_max_norm() || 65536;
        const muted = Boolean(this._mixerSink.is_muted);
        const ratio = muted ? 0 : clamp(this._mixerSink.volume / maxNorm, 0, 1);
        const pct = Math.round(ratio * 100);

        this._volumeSlider.reactive = true;
        this._volumePctLabel.text = muted ? 'Silencio' : `${pct} %`;
        this._volumeMuteIcon.icon_name = muted || ratio <= 0.001
            ? 'audio-volume-muted-symbolic'
            : (ratio < 0.34 ? 'audio-volume-low-symbolic' : (ratio < 0.67 ? 'audio-volume-medium-symbolic' : 'audio-volume-high-symbolic'));

        if (!this._draggingVolume) {
            this._syncingVolume = true;
            try {
                this._volumeSlider.value = ratio;
            } finally {
                this._syncingVolume = false;
            }
        }
    }

    _applyVolumeValue(value) {
        if (!this._mixer || !this._mixerSink)
            return;
        const maxNorm = this._mixer.get_vol_max_norm() || 65536;
        const raw = Math.round(clamp(value, 0, 1) * maxNorm);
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

    // ---------- Brillo (Main.brightnessManager) ----------

    _initBrightness() {
        try {
            this._brightnessManager = Main.brightnessManager ?? null;
            if (this._brightnessManager) {
                this._brightnessChangedId = this._brightnessManager.connect('changed', () => {
                    this._bindBrightnessScale();
                    this._onHardwareTopologyChanged();
                });
            }
        } catch (_e) {
            this._brightnessManager = null;
        }
        this._bindBrightnessScale();
    }

    _detachBrightnessScale() {
        if (this._brightnessScale && this._brightnessScaleId) {
            try {
                this._brightnessScale.disconnect(this._brightnessScaleId);
            } catch (_e) {
                // Ignorar.
            }
        }
        this._brightnessScale = null;
        this._brightnessScaleId = 0;
    }

    _bindBrightnessScale() {
        this._detachBrightnessScale();
        const scale = this._brightnessManager?.globalScale ?? null;
        if (!scale)
            return;
        this._brightnessScale = scale;
        this._brightnessScaleId = scale.connect('notify::value', () => this._syncBrightnessValue());
    }

    _syncBrightnessValue() {
        if (!this._brightnessSlider || !this._brightnessValueLabel)
            return;
        if (!this._brightnessScale) {
            this._brightnessSlider.reactive = false;
            this._brightnessValueLabel.text = 'No disponible';
            this._syncingBrightness = true;
            try {
                this._brightnessSlider.value = 0.75;
            } finally {
                this._syncingBrightness = false;
            }
            return;
        }
        const val = clamp(this._brightnessScale.value, 0, 1);
        this._brightnessSlider.reactive = true;
        this._brightnessValueLabel.text = `${Math.round(val * 100)} %`;
        this._syncingBrightness = true;
        try {
            this._brightnessSlider.value = val;
        } finally {
            this._syncingBrightness = false;
        }
    }

    // ---------- Multimedia (MPRIS2 compartido) ----------

    _initMpris() {
        if (!this._mpris)
            return;
        this._unsubMpris = this._mpris.subscribe(snap => {
            this._mediaSnap = snap;
            this._syncMediaUI(snap);
        });
        this._mediaSnap = this._mpris.getActivePlayer();
    }

    _syncMediaUI(snap) {
        const m = this._mediaRefs;
        if (!m)
            return;
        if (!snap) {
            m.artIcon.gicon = null;
            m.artIcon.icon_name = 'audio-x-generic-symbolic';
            m.artIcon.icon_size = 20;
            m.titleLabel.text = 'En reproducción';
            m.artistLabel.text = 'Sin multimedia activa';
            m.playIcon.icon_name = 'media-playback-start-symbolic';
            m.prevBtn.reactive = false;
            m.playBtn.reactive = false;
            m.nextBtn.reactive = false;
            m.prevBtn.opacity = 100;
            m.playBtn.opacity = 120;
            m.nextBtn.opacity = 100;
            return;
        }
        if (snap.artFile) {
            m.artIcon.gicon = new Gio.FileIcon({file: snap.artFile});
            m.artIcon.icon_size = 40;
        } else {
            m.artIcon.gicon = null;
            m.artIcon.icon_name = 'audio-x-generic-symbolic';
            m.artIcon.icon_size = 20;
        }
        m.titleLabel.text = snap.title || snap.identity;
        m.artistLabel.text = snap.artist || snap.identity;
        m.playIcon.icon_name = snap.isPlaying ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        m.prevBtn.reactive = snap.canGoPrevious;
        m.playBtn.reactive = snap.canPlay || snap.canPause;
        m.nextBtn.reactive = snap.canGoNext;
        m.prevBtn.opacity = snap.canGoPrevious ? 255 : 100;
        m.playBtn.opacity = 255;
        m.nextBtn.opacity = snap.canGoNext ? 255 : 100;
    }

    // ---------- Ciclo de apertura, cierre y configuración ----------

    _onHardwareTopologyChanged() {
        if (this._isOpen)
            this._rebuildAndLayout();
    }

    _connectShellSignals() {
        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('showing', () => this.close()),
        });
        this._signals.push({
            obj: Main.layoutManager,
            id: Main.layoutManager.connect('monitors-changed', () => {
                if (this._isOpen)
                    this._rebuildAndLayout();
            }),
        });
    }

    _registerKeybinding() {
        try {
            Main.wm.addKeybinding(
                'toggle-control-center',
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL,
                () => this.toggle()
            );
            this._keybindingAdded = true;
        } catch (e) {
            this._logDebug(`No se pudo registrar el atajo del Centro de Control: ${e.message}`);
        }
    }

    applySettings() {
        if (!this._enabled || !this._settings)
            return;
        if (!this._settings.get_boolean('control-center-enabled')) {
            this.close();
            return;
        }
        if (this._isOpen)
            this._rebuildAndLayout();
    }

    toggle() {
        if (!this._enabled || !this._settings?.get_boolean('control-center-enabled'))
            return;
        if (this._isOpen)
            this.close();
        else
            this.open();
    }

    open() {
        if (!this._enabled || !this._settings?.get_boolean('control-center-enabled') || Main.overview.visible)
            return;

        this._callbacks.closeIsland?.();
        this._callbacks.closeCalendar?.();
        this._editMode = false;
        this._setMediaPolling(true);
        this._rebuildAndLayout();

        Main.uiGroup.set_child_above_sibling(this._backdrop, null);
        this._backdrop.show();
        Main.uiGroup.set_child_above_sibling(this._stage, this._backdrop);

        const reduceMotion = this._settings.get_boolean('reduce-motion');
        this._stage.remove_all_transitions();
        this._stage.set_pivot_point(0.95, 0.0);
        if (reduceMotion) {
            this._stage.opacity = 255;
            this._stage.set_scale(1.0, 1.0);
            this._stage.show();
        } else {
            this._stage.opacity = 0;
            this._stage.set_scale(DURATIONS.popFrom, DURATIONS.popFrom);
            this._stage.show();
            this._stage.ease({
                opacity: 255,
                scale_x: 1.0,
                scale_y: 1.0,
                duration: DURATIONS.popOpenMs,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }

        this._isOpen = true;
        this._stage?.grab_key_focus();
    }

    close() {
        if (!this._isOpen)
            return;
        this._isOpen = false;
        this._editMode = false;
        this._setMediaPolling(false);
        this._backdrop?.hide();

        if (!this._stage)
            return;
        this._stage.remove_all_transitions();
        this._stage.hide();
        this._stage.opacity = 255;
        this._stage.set_scale(1.0, 1.0);
    }

    _setMediaPolling(active) {
        if (this._pollingMedia === active)
            return;
        this._pollingMedia = active;
        this._mpris?.setPositionPolling(active);
    }

    destroy() {
        this._enabled = false;
        this.close();

        if (this._keybindingAdded) {
            try {
                Main.wm.removeKeybinding('toggle-control-center');
            } catch (_e) {
                // Ignorar.
            }
            this._keybindingAdded = false;
        }

        if (this._unsubMpris) {
            this._unsubMpris();
            this._unsubMpris = null;
        }

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        for (const {obj, id} of this._systemGSettingsSignals) {
            if (obj && id) {
                try {
                    obj.disconnect(id);
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._systemGSettingsSignals = [];
        this._interfaceSettings = null;
        this._notifSettings = null;
        this._colorSettings = null;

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

        if (this._btClient) {
            for (const id of this._btSignals) {
                try {
                    this._btClient.disconnect(id);
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._btSignals = [];
        this._btClient = null;

        if (this._rfkillProxy && this._rfkillChangedId) {
            this._rfkillProxy.disconnect(this._rfkillChangedId);
            this._rfkillChangedId = 0;
        }
        this._rfkillProxy = null;

        if (this._powerProfilesProxy && this._powerProfilesChangedId) {
            this._powerProfilesProxy.disconnect(this._powerProfilesChangedId);
            this._powerProfilesChangedId = 0;
        }
        this._powerProfilesProxy = null;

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

        this._detachBrightnessScale();
        if (this._brightnessManager && this._brightnessChangedId) {
            try {
                this._brightnessManager.disconnect(this._brightnessChangedId);
            } catch (_e) {
                // Ignorar.
            }
            this._brightnessChangedId = 0;
        }
        this._brightnessManager = null;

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

        this._clearFloatingCards();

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

        this._mpris = null;
        this._callbacks = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
