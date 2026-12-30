// Centro de Control Liquid Glass de WinOs-linux (Fase 2).
// Cuadrícula de 4 columnas (64 px por unidad, 12 px de separación, 292 px de rejilla interior,
// CardRadius = 26 px) con RoundedBlurBackdrop + GlassRimOverlay (Soft = 0.35),
// conectado a NetworkManager, GnomeBluetooth/Rfkill, GSettings del sistema,
// Volume.getMixerControl(), Main.brightnessManager, MprisController y SystemActions.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import NM from 'gi://NM';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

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
        // Usar respaldo por comando si la acción D-Bus no está disponible.
    }
    try {
        const argv = panelName ? ['gnome-control-center', panelName] : ['gnome-control-center'];
        GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
    } catch (_e) {
        // Ignorar si gnome-control-center no está instalado.
    }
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

        this._systemActions = null;
        this._unsubMpris = null;
        this._pollingMedia = false;

        // Actores
        this._backdrop = null;
        this._shellContainer = null;
        this._blurBackdrop = null;
        this._panel = null;
        this._rim = null;
        this._scrollView = null;
        this._grid = null;

        // Tiles y controles
        this._wifiTile = null;
        this._btTile = null;
        this._darkTile = null;
        this._dndTile = null;
        this._nightTile = null;
        this._glassTile = null;

        this._brightnessCard = null;
        this._brightnessSlider = null;
        this._brightnessStatusLabel = null;

        this._volumeIcon = null;
        this._volumeSlider = null;
        this._volumePctLabel = null;

        this._mediaArtIcon = null;
        this._mediaTitleLabel = null;
        this._mediaArtistLabel = null;
        this._mediaPrevBtn = null;
        this._mediaPlayBtn = null;
        this._mediaPlayIcon = null;
        this._mediaNextBtn = null;

        this._blurChipBtn = null;
        this._powerButtons = {};
    }

    get isOpen() {
        return this._isOpen;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;
        this._cancellable = new Gio.Cancellable();

        this._buildActors();
        this._initSystemGSettings();
        this._initNetworkManager();
        this._initBluetooth();
        this._initVolume();
        this._initBrightness();
        this._initMpris();
        this._initSystemActions();
        this._connectShellSignals();
        this._registerKeybinding();

        this.applySettings();
        this._logDebug('Centro de Control WinOs habilitado.');
    }

    _buildActors() {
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

        this._shellContainer = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            visible: false,
            clip_to_allocation: false,
        });
        this._signals.push({
            obj: this._shellContainer,
            id: this._shellContainer.connect('destroy', () => {
                this._enabled = false;
                this._isOpen = false;
                this._shellContainer = null;
                this._panel = null;
                this._grid = null;
                this._wifiTile = null;
                this._btTile = null;
                this._darkTile = null;
                this._dndTile = null;
                this._nightTile = null;
                this._glassTile = null;
            }),
        });

        this._blurBackdrop = new RoundedBlurBackdrop();
        this._shellContainer.add_child(this._blurBackdrop.actor);

        this._panel = new St.BoxLayout({
            vertical: true,
            reactive: true,
            can_focus: true,
            style_class: 'winos-cc-panel',
        });
        this._signals.push({
            obj: this._panel,
            id: this._panel.connect('key-press-event', (_actor, event) => {
                if (event.get_key_symbol() === Clutter.KEY_Escape) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._shellContainer.add_child(this._panel);

        this._rim = attachGlassRim(this._shellContainer, this._panel, {
            radius: CONTROL_CENTER.cardRadius,
            opacity: CONTROL_CENTER.rimSoft,
            enabled: true,
        });

        this._scrollView = new St.ScrollView({
            style_class: 'winos-cc-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            y_expand: true,
        });

        this._grid = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-cc-grid',
            x_expand: true,
        });
        this._scrollView.set_child(this._grid);
        this._panel.add_child(this._scrollView);

        this._buildGridContent();

        Main.uiGroup.add_child(this._shellContainer);
        this._shellContainer.hide();
    }

    _createToggleTile({iconName, title, subtitle, whiteWhenActive = false, onClick}) {
        const btn = new St.Button({
            style_class: 'winos-cc-tile',
            can_focus: false,
            x_expand: true,
            height: 54,
        });

        const row = new St.BoxLayout({
            style_class: 'winos-cc-tile-inner',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const badge = new St.Bin({
            style_class: 'winos-cc-tile-badge',
            width: 30,
            height: 30,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_name: iconName,
            icon_size: 15,
            style_class: 'winos-cc-tile-icon',
        });
        badge.set_child(icon);

        const col = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'winos-cc-tile-text',
        });
        const titleLabel = new St.Label({
            text: title,
            style_class: 'winos-cc-tile-title',
        });
        titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const subLabel = new St.Label({
            text: subtitle,
            style_class: 'winos-cc-tile-sub',
        });
        subLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        col.add_child(titleLabel);
        col.add_child(subLabel);
        row.add_child(badge);
        row.add_child(col);
        btn.set_child(row);

        this._signals.push({
            obj: btn,
            id: btn.connect('clicked', () => onClick?.()),
        });

        let tileDestroyed = false;
        this._signals.push({
            obj: btn,
            id: btn.connect('destroy', () => {
                tileDestroyed = true;
            }),
        });

        const setVisual = ({active = false, disabled = false, icon: newIcon = null, title: newTitle = null, sub: newSub = null}) => {
            if (tileDestroyed || !this._enabled)
                return;
            if (newIcon)
                icon.icon_name = newIcon;
            if (newTitle !== null)
                titleLabel.text = newTitle;
            if (newSub !== null)
                subLabel.text = newSub;

            btn.reactive = !disabled;
            btn.opacity = disabled ? 140 : 255;

            btn.remove_style_class_name('winos-cc-tile-active');
            btn.remove_style_class_name('winos-cc-tile-white');
            badge.remove_style_class_name('winos-cc-badge-active');
            badge.remove_style_class_name('winos-cc-badge-dark');

            if (active && whiteWhenActive) {
                btn.add_style_class_name('winos-cc-tile-white');
                badge.add_style_class_name('winos-cc-badge-dark');
            } else if (active) {
                btn.add_style_class_name('winos-cc-tile-active');
                badge.add_style_class_name('winos-cc-badge-active');
            }
        };

        return {button: btn, setVisual};
    }

    _buildGridContent() {
        // Fila 1 (2×1 + 2×1): Red / Wi-Fi y Bluetooth
        const row1 = new St.BoxLayout({
            style_class: 'winos-cc-row',
            x_expand: true,
        });
        this._wifiTile = this._createToggleTile({
            iconName: 'network-wireless-signal-excellent-symbolic',
            title: 'Red',
            subtitle: 'Comprobando…',
            onClick: () => this._onWifiClicked(),
        });
        this._btTile = this._createToggleTile({
            iconName: 'bluetooth-active-symbolic',
            title: 'Bluetooth',
            subtitle: 'No disponible',
            onClick: () => this._onBluetoothClicked(),
        });
        row1.add_child(this._wifiTile.button);
        row1.add_child(this._btTile.button);
        this._grid.add_child(row1);

        // Fila 2 (2×1 + 2×1): Modo oscuro y No molestar
        const row2 = new St.BoxLayout({
            style_class: 'winos-cc-row',
            x_expand: true,
        });
        this._darkTile = this._createToggleTile({
            iconName: 'dark-mode-symbolic',
            title: 'Modo oscuro',
            subtitle: 'Desactivado',
            whiteWhenActive: true,
            onClick: () => this._toggleDarkMode(),
        });
        this._dndTile = this._createToggleTile({
            iconName: 'notifications-disabled-symbolic',
            title: 'No molestar',
            subtitle: 'Desactivado',
            onClick: () => this._toggleDoNotDisturb(),
        });
        row2.add_child(this._darkTile.button);
        row2.add_child(this._dndTile.button);
        this._grid.add_child(row2);

        // Fila 3 (2×1 + 2×1): Luz nocturna y Cristal WinOs (Clear/Default)
        const row3 = new St.BoxLayout({
            style_class: 'winos-cc-row',
            x_expand: true,
        });
        this._nightTile = this._createToggleTile({
            iconName: 'night-light-symbolic',
            title: 'Luz nocturna',
            subtitle: 'Desactivada',
            onClick: () => this._toggleNightLight(),
        });
        this._glassTile = this._createToggleTile({
            iconName: 'applications-graphics-symbolic',
            title: 'Cristal Clear',
            subtitle: 'Transparente',
            onClick: () => this._toggleGlassMode(),
        });
        row3.add_child(this._nightTile.button);
        row3.add_child(this._glassTile.button);
        this._grid.add_child(row3);

        // Fila 4 (4×1): Deslizador de Brillo
        this._brightnessCard = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-cc-card',
            x_expand: true,
        });
        const brightHeader = new St.BoxLayout({
            style_class: 'winos-cc-card-header',
            x_expand: true,
        });
        const brightTitle = new St.Label({
            text: 'Brillo',
            style_class: 'winos-cc-card-title',
            x_expand: true,
        });
        this._brightnessStatusLabel = new St.Label({
            text: 'No disponible',
            style_class: 'winos-cc-card-value',
        });
        brightHeader.add_child(brightTitle);
        brightHeader.add_child(this._brightnessStatusLabel);

        const brightRow = new St.BoxLayout({
            style_class: 'winos-cc-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const brightIcon = new St.Icon({
            icon_name: 'display-brightness-symbolic',
            icon_size: 15,
            style_class: 'winos-cc-slider-icon',
        });
        this._brightnessSlider = new Slider(0.75);
        this._brightnessSlider.add_style_class_name('winos-cc-slider');
        this._brightnessSlider.x_expand = true;
        this._brightnessSlider.y_align = Clutter.ActorAlign.CENTER;
        this._signals.push({
            obj: this._brightnessSlider,
            id: this._brightnessSlider.connect('notify::value', () => {
                if (this._syncingBrightness || !this._brightnessScale)
                    return;
                this._brightnessScale.value = clamp(this._brightnessSlider.value, 0, 1);
            }),
        });
        brightRow.add_child(brightIcon);
        brightRow.add_child(this._brightnessSlider);
        this._brightnessCard.add_child(brightHeader);
        this._brightnessCard.add_child(brightRow);
        this._grid.add_child(this._brightnessCard);

        // Fila 5 (4×1): Deslizador de Sonido (Gvc.MixerControl)
        const soundCard = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-cc-card',
            x_expand: true,
        });
        const soundHeader = new St.BoxLayout({
            style_class: 'winos-cc-card-header',
            x_expand: true,
        });
        const soundTitle = new St.Label({
            text: 'Sonido',
            style_class: 'winos-cc-card-title',
            x_expand: true,
        });
        this._volumePctLabel = new St.Label({
            text: '0 %',
            style_class: 'winos-cc-card-value',
        });
        soundHeader.add_child(soundTitle);
        soundHeader.add_child(this._volumePctLabel);

        const soundRow = new St.BoxLayout({
            style_class: 'winos-cc-slider-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const muteBtn = new St.Button({
            style_class: 'winos-cc-icon-btn',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._volumeIcon = new St.Icon({
            icon_name: 'audio-volume-medium-symbolic',
            icon_size: 16,
            style_class: 'winos-cc-slider-icon',
        });
        muteBtn.set_child(this._volumeIcon);
        this._signals.push({
            obj: muteBtn,
            id: muteBtn.connect('clicked', () => this._toggleMute()),
        });

        this._volumeSlider = new Slider(0.5);
        this._volumeSlider.add_style_class_name('winos-cc-slider');
        this._volumeSlider.x_expand = true;
        this._volumeSlider.y_align = Clutter.ActorAlign.CENTER;
        this._signals.push({
            obj: this._volumeSlider,
            id: this._volumeSlider.connect('drag-begin', () => {
                this._draggingVolume = true;
            }),
        });
        this._signals.push({
            obj: this._volumeSlider,
            id: this._volumeSlider.connect('drag-end', () => {
                this._draggingVolume = false;
            }),
        });
        this._signals.push({
            obj: this._volumeSlider,
            id: this._volumeSlider.connect('notify::value', () => {
                if (this._syncingVolume)
                    return;
                this._applyVolumeValue(this._volumeSlider.value);
            }),
        });

        soundRow.add_child(muteBtn);
        soundRow.add_child(this._volumeSlider);
        soundCard.add_child(soundHeader);
        soundCard.add_child(soundRow);
        this._grid.add_child(soundCard);

        // Fila 6 (4×1): Tarjeta multimedia compacta sincronizada con MprisController
        const mediaCard = new St.BoxLayout({
            style_class: 'winos-cc-card winos-cc-media-card',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const artBin = new St.Bin({
            style_class: 'winos-island-media-art',
            width: 38,
            height: 38,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._mediaArtIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 18,
            style_class: 'winos-island-media-art-icon',
        });
        artBin.set_child(this._mediaArtIcon);

        const mediaMeta = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'winos-cc-media-meta',
        });
        this._mediaTitleLabel = new St.Label({
            text: 'En reproducción',
            style_class: 'winos-cc-tile-title',
        });
        this._mediaTitleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._mediaArtistLabel = new St.Label({
            text: 'Sin multimedia activa',
            style_class: 'winos-cc-tile-sub',
        });
        this._mediaArtistLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        mediaMeta.add_child(this._mediaTitleLabel);
        mediaMeta.add_child(this._mediaArtistLabel);

        const mediaBtns = new St.BoxLayout({
            style_class: 'winos-cc-media-btns',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._mediaPrevBtn = new St.Button({
            style_class: 'winos-cc-media-btn',
            can_focus: false,
        });
        this._mediaPrevBtn.set_child(new St.Icon({
            icon_name: 'media-skip-backward-symbolic',
            icon_size: 14,
            style_class: 'winos-cc-slider-icon',
        }));
        this._signals.push({
            obj: this._mediaPrevBtn,
            id: this._mediaPrevBtn.connect('clicked', () => this._mpris?.previous()),
        });

        this._mediaPlayBtn = new St.Button({
            style_class: 'winos-cc-media-play-btn',
            can_focus: false,
        });
        this._mediaPlayIcon = new St.Icon({
            icon_name: 'media-playback-start-symbolic',
            icon_size: 15,
            style_class: 'winos-cc-slider-icon',
        });
        this._mediaPlayBtn.set_child(this._mediaPlayIcon);
        this._signals.push({
            obj: this._mediaPlayBtn,
            id: this._mediaPlayBtn.connect('clicked', () => this._mpris?.playPause()),
        });

        this._mediaNextBtn = new St.Button({
            style_class: 'winos-cc-media-btn',
            can_focus: false,
        });
        this._mediaNextBtn.set_child(new St.Icon({
            icon_name: 'media-skip-forward-symbolic',
            icon_size: 14,
            style_class: 'winos-cc-slider-icon',
        }));
        this._signals.push({
            obj: this._mediaNextBtn,
            id: this._mediaNextBtn.connect('clicked', () => this._mpris?.next()),
        });

        mediaBtns.add_child(this._mediaPrevBtn);
        mediaBtns.add_child(this._mediaPlayBtn);
        mediaBtns.add_child(this._mediaNextBtn);

        mediaCard.add_child(artBin);
        mediaCard.add_child(mediaMeta);
        mediaCard.add_child(mediaBtns);
        this._grid.add_child(mediaCard);

        // Fila 7: Accesos rápidos WinOs (Desenfoque en vivo + Preferencias)
        const winosRow = new St.BoxLayout({
            style_class: 'winos-cc-footer-row',
            x_expand: true,
        });

        this._blurChipBtn = new St.Button({
            label: 'Desenfoque',
            style_class: 'winos-cc-chip-btn',
            can_focus: false,
            x_expand: true,
        });
        this._signals.push({
            obj: this._blurChipBtn,
            id: this._blurChipBtn.connect('clicked', () => {
                if (!this._settings)
                    return;
                const cur = this._settings.get_boolean('glass-live-blur');
                this._settings.set_boolean('glass-live-blur', !cur);
            }),
        });

        const prefsChipBtn = new St.Button({
            label: 'Preferencias',
            style_class: 'winos-cc-chip-btn',
            can_focus: false,
            x_expand: true,
        });
        this._signals.push({
            obj: prefsChipBtn,
            id: prefsChipBtn.connect('clicked', () => {
                this.close();
                this._extension?.openPreferences();
            }),
        });

        winosRow.add_child(this._blurChipBtn);
        winosRow.add_child(prefsChipBtn);
        this._grid.add_child(winosRow);

        // Fila 8: Acciones de energía y sesión (SystemActions)
        const powerRow = new St.BoxLayout({
            style_class: 'winos-cc-power-row',
            x_expand: true,
        });

        const powerSpecs = [
            {id: 'lock', icon: 'system-lock-screen-symbolic', label: 'Bloquear', action: () => this._runSystemAction('lock')},
            {id: 'logout', icon: 'system-log-out-symbolic', label: 'Salir', action: () => this._runSystemAction('logout')},
            {id: 'restart', icon: 'system-reboot-symbolic', label: 'Reiniciar', action: () => this._runSystemAction('restart')},
            {id: 'poweroff', icon: 'system-shutdown-symbolic', label: 'Apagar', action: () => this._runSystemAction('poweroff')},
        ];

        for (const spec of powerSpecs) {
            const btn = new St.Button({
                style_class: 'winos-cc-power-btn',
                can_focus: false,
                x_expand: true,
            });
            const box = new St.BoxLayout({
                vertical: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'winos-cc-power-btn-inner',
            });
            box.add_child(new St.Icon({
                icon_name: spec.icon,
                icon_size: 15,
                style_class: 'winos-cc-slider-icon',
            }));
            box.add_child(new St.Label({
                text: spec.label,
                style_class: 'winos-cc-power-label',
                x_align: Clutter.ActorAlign.CENTER,
            }));
            btn.set_child(box);
            this._signals.push({
                obj: btn,
                id: btn.connect('clicked', spec.action),
            });
            this._powerButtons[spec.id] = btn;
            powerRow.add_child(btn);
        }
        this._grid.add_child(powerRow);
    }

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

        this._syncDarkModeUI();
        this._syncDndUI();
        this._syncNightLightUI();
    }

    _syncDarkModeUI() {
        if (!this._darkTile)
            return;
        if (!this._interfaceSettings) {
            this._darkTile.setVisual({active: false, disabled: true, sub: 'No disponible'});
            return;
        }
        const scheme = this._interfaceSettings.get_string('color-scheme');
        const active = scheme === 'prefer-dark';
        this._darkTile.setVisual({
            active,
            disabled: false,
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
        if (!this._dndTile)
            return;
        if (!this._notifSettings) {
            this._dndTile.setVisual({active: false, disabled: true, sub: 'No disponible'});
            return;
        }
        const dndActive = !this._notifSettings.get_boolean('show-banners');
        this._dndTile.setVisual({
            active: dndActive,
            disabled: false,
            sub: dndActive ? 'Activado' : 'Desactivado',
        });
    }

    _toggleDoNotDisturb() {
        if (!this._notifSettings)
            return;
        const showBanners = this._notifSettings.get_boolean('show-banners');
        this._notifSettings.set_boolean('show-banners', !showBanners);
    }

    _syncNightLightUI() {
        if (!this._nightTile)
            return;
        if (!this._colorSettings) {
            this._nightTile.setVisual({active: false, disabled: true, sub: 'No disponible'});
            return;
        }
        const active = this._colorSettings.get_boolean('night-light-enabled');
        this._nightTile.setVisual({
            active,
            disabled: false,
            sub: active ? 'Activada' : 'Desactivada',
        });
    }

    _toggleNightLight() {
        if (!this._colorSettings)
            return;
        const active = this._colorSettings.get_boolean('night-light-enabled');
        this._colorSettings.set_boolean('night-light-enabled', !active);
    }

    _syncGlassModeUI() {
        if (!this._settings)
            return;
        const isClear = this._settings.get_string('glass-style-mode') !== 'default';
        this._glassTile?.setVisual({
            active: isClear,
            disabled: false,
            title: isClear ? 'Cristal Clear' : 'Cristal sólido',
            sub: isClear ? 'Transparente' : 'Predeterminado',
        });
        const blurOn = this._settings.get_boolean('glass-live-blur');
        if (this._blurChipBtn) {
            this._blurChipBtn.label = blurOn ? 'Desenfoque: Sí' : 'Desenfoque: No';
            if (blurOn)
                this._blurChipBtn.add_style_class_name('winos-cc-chip-active');
            else
                this._blurChipBtn.remove_style_class_name('winos-cc-chip-active');
        }
    }

    _toggleGlassMode() {
        if (!this._settings)
            return;
        const isClear = this._settings.get_string('glass-style-mode') !== 'default';
        this._settings.set_string('glass-style-mode', isClear ? 'default' : 'clear');
    }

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
                        this._nmClient.connect('device-added', () => this._syncNetworkUI()),
                        this._nmClient.connect('device-removed', () => this._syncNetworkUI())
                    );
                    this._syncNetworkUI();
                } catch (e) {
                    this._logDebug(`NetworkManager no disponible: ${e.message}`);
                    this._wifiTile?.setVisual({active: false, disabled: true, title: 'Red', sub: 'No disponible'});
                }
            });
        } catch (e) {
            this._logDebug(`Error al iniciar NM.Client: ${e.message}`);
        }
    }

    _hasWifiDevice() {
        if (!this._nmClient)
            return false;
        const devices = this._nmClient.get_devices() || [];
        return devices.some(d => d.get_device_type() === NM.DeviceType.WIFI);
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
        if (!this._wifiTile || !this._nmClient)
            return;

        const hasWifi = this._hasWifiDevice();
        const primary = this._nmClient.get_primary_connection();
        const primaryType = primary ? primary.get_connection_type() : '';
        const primaryId = primary ? primary.get_id() : '';

        if (hasWifi) {
            const on = Boolean(this._nmClient.wireless_enabled && this._nmClient.wireless_hardware_enabled);
            let sub = on ? 'Activado' : 'Desactivado';
            if (on && primaryType === '802-11-wireless' && primaryId)
                sub = primaryId;
            this._wifiTile.setVisual({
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
        this._wifiTile.setVisual({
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

    async _initBluetooth() {
        try {
            const mod = await import('gi://GnomeBluetooth?version=3.0');
            if (!this._enabled)
                return;
            const GnomeBluetooth = mod.default;
            this._btClient = new GnomeBluetooth.Client();
            this._btSignals.push(
                this._btClient.connect('notify::default-adapter', () => this._syncBluetoothUI()),
                this._btClient.connect('notify::default-adapter-powered', () => this._syncBluetoothUI()),
                this._btClient.connect('notify::default-adapter-state', () => this._syncBluetoothUI())
            );
        } catch (e) {
            this._logDebug(`GnomeBluetooth no disponible: ${e.message}`);
        }

        // Proxy Rfkill con DO_NOT_AUTO_START para no bloquear si el servicio no corre.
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
                    });
                } catch (_e) {
                    this._rfkillProxy = null;
                }
                this._syncBluetoothUI();
            }
        );

        this._syncBluetoothUI();
    }

    _syncBluetoothUI() {
        if (!this._btTile)
            return;

        const hasAdapter = Boolean(
            (this._btClient && this._btClient.default_adapter) ||
            Boolean(unpackVariant(this._rfkillProxy?.get_cached_property('BluetoothHasAirplaneMode')))
        );

        const hideUnavailable = this._settings?.get_boolean('cc-hide-unavailable-hardware') ?? false;
        this._btTile.button.visible = hasAdapter || !hideUnavailable;

        if (!hasAdapter) {
            this._btTile.setVisual({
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

        this._btTile.setVisual({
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
        const curAirplane = Boolean(unpackVariant(this._rfkillProxy.get_cached_property('BluetoothAirplaneMode')));
        Gio.DBus.session.call(
            RFKILL_BUS,
            RFKILL_PATH,
            'org.freedesktop.DBus.Properties',
            'Set',
            new GLib.Variant('(ssv)', [
                RFKILL_IFACE,
                'BluetoothAirplaneMode',
                new GLib.Variant('b', !curAirplane),
            ]),
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            this._cancellable,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (e) {
                    this._logDebug(`No se pudo alternar Bluetooth vía Rfkill: ${e.message}`);
                }
            }
        );
    }

    _initVolume() {
        try {
            this._mixer = Volume.getMixerControl();
            this._mixerSignals.push(
                this._mixer.connect('default-sink-changed', () => this._attachDefaultSink()),
                this._mixer.connect('state-changed', () => this._attachDefaultSink())
            );
            this._attachDefaultSink();
        } catch (e) {
            this._logDebug(`MixerControl no disponible en Centro de Control: ${e.message}`);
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
        if (!this._volumeSlider || !this._volumeIcon || !this._volumePctLabel)
            return;
        if (!this._mixer || !this._mixerSink) {
            this._volumeIcon.icon_name = 'audio-volume-muted-symbolic';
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
        if (muted || ratio <= 0.001)
            this._volumeIcon.icon_name = 'audio-volume-muted-symbolic';
        else if (ratio < 0.34)
            this._volumeIcon.icon_name = 'audio-volume-low-symbolic';
        else if (ratio < 0.67)
            this._volumeIcon.icon_name = 'audio-volume-medium-symbolic';
        else
            this._volumeIcon.icon_name = 'audio-volume-high-symbolic';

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

    _initBrightness() {
        try {
            this._brightnessManager = Main.brightnessManager ?? null;
            if (this._brightnessManager) {
                this._brightnessChangedId = this._brightnessManager.connect('changed', () => {
                    this._syncBrightnessBinding();
                });
            }
        } catch (e) {
            this._logDebug(`Main.brightnessManager no disponible: ${e.message}`);
            this._brightnessManager = null;
        }
        this._syncBrightnessBinding();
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

    _syncBrightnessBinding() {
        this._detachBrightnessScale();
        const scale = this._brightnessManager?.globalScale ?? null;
        const hideUnavailable = this._settings?.get_boolean('cc-hide-unavailable-hardware') ?? false;

        if (!this._brightnessCard || !this._brightnessSlider || !this._brightnessStatusLabel)
            return;

        if (!scale) {
            this._brightnessCard.visible = !hideUnavailable;
            this._brightnessCard.opacity = 150;
            this._brightnessSlider.reactive = false;
            this._brightnessStatusLabel.text = 'Sin control de brillo';
            this._syncingBrightness = true;
            try {
                this._brightnessSlider.value = 0.75;
            } finally {
                this._syncingBrightness = false;
            }
            return;
        }

        this._brightnessCard.visible = true;
        this._brightnessCard.opacity = 255;
        this._brightnessSlider.reactive = true;
        this._brightnessScale = scale;
        this._brightnessScaleId = scale.connect('notify::value', () => {
            this._syncBrightnessValue();
        });
        this._syncBrightnessValue();
    }

    _syncBrightnessValue() {
        if (!this._brightnessScale || !this._brightnessSlider || !this._brightnessStatusLabel)
            return;
        const val = clamp(this._brightnessScale.value, 0, 1);
        this._brightnessStatusLabel.text = `${Math.round(val * 100)} %`;
        this._syncingBrightness = true;
        try {
            this._brightnessSlider.value = val;
        } finally {
            this._syncingBrightness = false;
        }
    }

    _initMpris() {
        if (!this._mpris)
            return;
        this._unsubMpris = this._mpris.subscribe(snap => this._syncMediaUI(snap));
        this._syncMediaUI(this._mpris.getActivePlayer());
    }

    _syncMediaUI(snap) {
        if (!this._mediaTitleLabel)
            return;

        if (!snap) {
            this._mediaArtIcon.gicon = null;
            this._mediaArtIcon.icon_name = 'audio-x-generic-symbolic';
            this._mediaArtIcon.icon_size = 18;
            this._mediaTitleLabel.text = 'En reproducción';
            this._mediaArtistLabel.text = 'Sin multimedia activa';
            this._mediaPlayIcon.icon_name = 'media-playback-start-symbolic';
            this._mediaPrevBtn.reactive = false;
            this._mediaPlayBtn.reactive = false;
            this._mediaNextBtn.reactive = false;
            this._mediaPrevBtn.opacity = 100;
            this._mediaPlayBtn.opacity = 120;
            this._mediaNextBtn.opacity = 100;
            return;
        }

        if (snap.artFile) {
            this._mediaArtIcon.gicon = new Gio.FileIcon({file: snap.artFile});
            this._mediaArtIcon.icon_size = 36;
        } else {
            this._mediaArtIcon.gicon = null;
            this._mediaArtIcon.icon_name = 'audio-x-generic-symbolic';
            this._mediaArtIcon.icon_size = 18;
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
    }

    _initSystemActions() {
        try {
            this._systemActions = SystemActions.getDefault();
            this._syncSystemActionsUI();
        } catch (e) {
            this._logDebug(`SystemActions no disponible: ${e.message}`);
        }
    }

    _syncSystemActionsUI() {
        if (!this._systemActions)
            return;
        const setCap = (id, allowed) => {
            const btn = this._powerButtons[id];
            if (!btn)
                return;
            btn.reactive = Boolean(allowed);
            btn.opacity = allowed ? 255 : 110;
        };
        setCap('lock', this._systemActions.canLockScreen);
        setCap('logout', this._systemActions.canLogout);
        setCap('restart', this._systemActions.canRestart);
        setCap('poweroff', this._systemActions.canPowerOff);
    }

    _runSystemAction(id) {
        if (!this._systemActions)
            return;
        this.close();
        try {
            if (id === 'lock')
                this._systemActions.activateLockScreen();
            else if (id === 'logout')
                this._systemActions.activateLogout();
            else if (id === 'restart')
                this._systemActions.activateRestart();
            else if (id === 'poweroff')
                this._systemActions.activatePowerOff();
        } catch (e) {
            this._logDebug(`Error al ejecutar acción de sesión (${id}): ${e.message}`);
        }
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
                    this._layoutPanel();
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

        const styleMode = this._settings.get_string('glass-style-mode') || 'clear';
        const opacityPct = this._settings.get_int('glass-opacity');
        const liveBlurWanted = this._settings.get_boolean('glass-live-blur');
        const blurStrength = this._settings.get_int('glass-blur-strength');
        const rimEnabled = this._settings.get_boolean('glass-rim-enabled');

        const blurActive = this._blurBackdrop
            ? this._blurBackdrop.configure({
                enabled: liveBlurWanted,
                blurRadius: blurStrength,
                brightness: styleMode === 'default' ? 0.94 : 1.0,
                cornerRadius: CONTROL_CENTER.cardRadius,
            })
            : false;

        const css = buildGlassSurfaceStyle({
            variant: 'controlCenter',
            styleMode,
            opacityPct,
            radius: CONTROL_CENTER.cardRadius,
            liveBlurActive: blurActive,
            rimEnabled,
        });
        this._panel?.set_style(`${css} ${fontFamilyCss()}`);
        this._rim?.configure({
            radius: CONTROL_CENTER.cardRadius,
            opacity: CONTROL_CENTER.rimSoft,
            enabled: rimEnabled,
        });

        this._syncGlassModeUI();
        this._syncBluetoothUI();
        this._syncBrightnessBinding();
        if (this._isOpen)
            this._layoutPanel();
    }

    toggle() {
        if (!this._enabled || !this._settings?.get_boolean('control-center-enabled'))
            return;
        if (this._isOpen)
            this.close();
        else
            this.open();
    }

    _layoutPanel() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._panel || !this._shellContainer)
            return;

        const topbarEnabled = this._settings?.get_boolean('topbar-enabled') ?? true;
        const topbarH = topbarEnabled
            ? clamp(this._settings.get_int('topbar-height'), TOPBAR.minHeight, TOPBAR.maxHeight)
            : TOPBAR.baseHeight;
        const dockReserve = this._settings?.get_boolean('dock-enabled') ? 80 : 16;

        // 292 px de rejilla interior (4 × 64 + 3 × 12) + 24 px de padding horizontal = 316 px.
        const panelW = Math.min(CONTROL_CENTER.width + 24, monitor.width - 20);
        const [, natH] = this._grid.get_preferred_height(panelW - 24);
        const maxH = Math.max(240, monitor.height - topbarH - dockReserve - 16);
        const panelH = clamp(Math.round(natH + 24), 240, maxH);

        const x = monitor.x + monitor.width - panelW - CONTROL_CENTER.marginRight;
        const y = monitor.y + topbarH + CONTROL_CENTER.marginTop;

        this._backdrop.set_position(monitor.x, monitor.y);
        this._backdrop.set_size(monitor.width, monitor.height);

        this._panel.set_size(panelW, panelH);
        this._shellContainer.set_position(x, y);
        this._shellContainer.set_size(panelW, panelH);
        this._blurBackdrop?.syncBounds(0, 0, panelW, panelH, x, y, CONTROL_CENTER.cardRadius);
        this._rim?.queue_repaint();
    }

    open() {
        if (!this._enabled || !this._settings?.get_boolean('control-center-enabled') || Main.overview.visible)
            return;

        this._callbacks.closeIsland?.();
        this._callbacks.closeCalendar?.();
        this._syncNetworkUI();
        this._syncBluetoothUI();
        this._syncDarkModeUI();
        this._syncDndUI();
        this._syncNightLightUI();
        this._syncGlassModeUI();
        this._syncVolumeUI();
        this._syncBrightnessBinding();
        this._syncSystemActionsUI();
        this._syncMediaUI(this._mpris?.getActivePlayer() ?? null);
        this._setMediaPolling(true);

        this.applySettings();
        this._layoutPanel();

        Main.uiGroup.set_child_above_sibling(this._backdrop, null);
        this._backdrop.show();
        Main.uiGroup.set_child_above_sibling(this._shellContainer, this._backdrop);

        const reduceMotion = this._settings.get_boolean('reduce-motion');
        this._shellContainer.remove_all_transitions();
        this._shellContainer.set_pivot_point(0.95, 0.0);
        if (reduceMotion) {
            this._shellContainer.opacity = 255;
            this._shellContainer.set_scale(1.0, 1.0);
            this._shellContainer.show();
        } else {
            this._shellContainer.opacity = 0;
            this._shellContainer.set_scale(DURATIONS.popFrom, DURATIONS.popFrom);
            this._shellContainer.show();
            this._shellContainer.ease({
                opacity: 255,
                scale_x: 1.0,
                scale_y: 1.0,
                duration: DURATIONS.popOpenMs,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }

        this._isOpen = true;
        this._panel?.grab_key_focus();
    }

    close() {
        if (!this._isOpen)
            return;
        this._isOpen = false;
        this._setMediaPolling(false);
        this._backdrop?.hide();

        if (!this._shellContainer)
            return;
        this._shellContainer.remove_all_transitions();
        this._shellContainer.hide();
        this._shellContainer.opacity = 255;
        this._shellContainer.set_scale(1.0, 1.0);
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

        if (this._blurBackdrop) {
            this._blurBackdrop.destroy();
            this._blurBackdrop = null;
        }

        if (this._shellContainer) {
            if (this._shellContainer.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._shellContainer);
            this._shellContainer.destroy();
            this._shellContainer = null;
        }
        if (this._backdrop) {
            if (this._backdrop.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
        }

        this._rim = null;
        this._panel = null;
        this._scrollView = null;
        this._grid = null;
        this._wifiTile = null;
        this._btTile = null;
        this._darkTile = null;
        this._dndTile = null;
        this._nightTile = null;
        this._glassTile = null;
        this._brightnessCard = null;
        this._brightnessSlider = null;
        this._brightnessStatusLabel = null;
        this._volumeIcon = null;
        this._volumeSlider = null;
        this._volumePctLabel = null;
        this._mediaArtIcon = null;
        this._mediaTitleLabel = null;
        this._mediaArtistLabel = null;
        this._blurChipBtn = null;
        this._powerButtons = {};
        this._systemActions = null;
        this._mpris = null;
        this._callbacks = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
