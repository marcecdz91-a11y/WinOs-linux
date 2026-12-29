// Barra superior WinOs (Fase 1): adapta Main.panel de forma 100 % reversible,
// conserva reloj/calendario, red, audio y batería, muestra la aplicación activa
// e integra el indicador/menú rápido WinOs con estilo Liquid Glass.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {clearLiveBlur, setLiveBlur, stylePopupMenu} from '../core/glass.js';
import {TOPBAR, clamp, fontFamilyCss, rgba} from '../core/tokens.js';

const ACCENT_CLASSES = [
    'winos-accent-auto',
    'winos-accent-ice',
    'winos-accent-aurora',
    'winos-accent-graphite',
];

const WinOsAppTitleButton = GObject.registerClass(
class WinOsAppTitleButton extends PanelMenu.Button {
    _init(extension, settings) {
        super._init(0.0, 'Aplicación activa de WinOs');

        this._extension = extension;
        this._settings = settings;
        this.add_style_class_name('winos-topbar-app-button');

        this._box = new St.BoxLayout({
            style_class: 'winos-topbar-app-pill',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._label = new St.Label({
            text: 'Escritorio',
            style_class: 'winos-topbar-app-label',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._box.add_child(this._label);
        this.add_child(this._box);

        this._menuSignalIds = [];
        this._buildMenu();

        this._openChangedId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                stylePopupMenu(this.menu, this._settings);
        });
    }

    _buildMenu() {
        const headerItem = new PopupMenu.PopupMenuItem('Entorno WinOs-linux', {reactive: false});
        headerItem.add_style_class_name('winos-menu-header');
        this.menu.addMenuItem(headerItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const overviewItem = new PopupMenu.PopupMenuItem('Vista de actividades');
        overviewItem.add_style_class_name('winos-menu-item');
        this._menuSignalIds.push({
            obj: overviewItem,
            id: overviewItem.connect('activate', () => Main.overview.toggle()),
        });
        this.menu.addMenuItem(overviewItem);

        const appsItem = new PopupMenu.PopupMenuItem('Todas las aplicaciones');
        appsItem.add_style_class_name('winos-menu-item');
        this._menuSignalIds.push({
            obj: appsItem,
            id: appsItem.connect('activate', () => Main.overview.showApps()),
        });
        this.menu.addMenuItem(appsItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem('Preferencias de WinOs-linux…');
        prefsItem.add_style_class_name('winos-menu-item');
        this._menuSignalIds.push({
            obj: prefsItem,
            id: prefsItem.connect('activate', () => {
                if (this._extension)
                    this._extension.openPreferences();
            }),
        });
        this.menu.addMenuItem(prefsItem);
    }

    setAppTitle(title) {
        if (!this._label)
            return;
        const clean = title && title.trim().length > 0 ? title.trim() : 'Escritorio';
        this._label.text = clean.length > 28 ? `${clean.slice(0, 27)}…` : clean;
    }

    destroy() {
        if (this._openChangedId && this.menu) {
            this.menu.disconnect(this._openChangedId);
            this._openChangedId = 0;
        }
        for (const {obj, id} of this._menuSignalIds) {
            if (obj && id)
                obj.disconnect(id);
        }
        this._menuSignalIds = [];
        if (this.menu?.box)
            clearLiveBlur(this.menu.box);
        this._label = null;
        this._box = null;
        this._settings = null;
        this._extension = null;
        super.destroy();
    }
});

const WinOsIndicator = GObject.registerClass(
class WinOsIndicator extends PanelMenu.Button {
    _init(extension, settings) {
        super._init(0.5, 'WinOs-linux');

        this._extension = extension;
        this._settings = settings;
        this._menuSignalIds = [];
        this._syncingMenu = false;

        this.add_style_class_name('winos-indicator-button');

        this._pill = new St.BoxLayout({
            style_class: 'winos-indicator-pill',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._dot = new St.Widget({
            style_class: 'winos-indicator-dot',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._label = new St.Label({
            text: 'WinOs',
            style_class: 'winos-indicator-label',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._pill.add_child(this._dot);
        this._pill.add_child(this._label);
        this.add_child(this._pill);

        this._buildMenu();

        this._openChangedId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen) {
                this.syncMenuSwitches();
                stylePopupMenu(this.menu, this._settings);
            }
        });
    }

    _buildMenu() {
        this._statusItem = new PopupMenu.PopupMenuItem('WinOs-linux · Fase 1 activa', {reactive: false});
        this._statusItem.add_style_class_name('winos-menu-header');
        this.menu.addMenuItem(this._statusItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._dockSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Dock flotante',
            this._settings.get_boolean('dock-enabled')
        );
        this._dockSwitch.add_style_class_name('winos-menu-item');
        this._menuSignalIds.push({
            obj: this._dockSwitch,
            id: this._dockSwitch.connect('toggled', (_item, state) => {
                if (!this._syncingMenu && this._settings)
                    this._settings.set_boolean('dock-enabled', state);
            }),
        });
        this.menu.addMenuItem(this._dockSwitch);

        this._clearSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Cristal transparente (Clear)',
            this._settings.get_string('glass-style-mode') !== 'default'
        );
        this._clearSwitch.add_style_class_name('winos-menu-item');
        this._menuSignalIds.push({
            obj: this._clearSwitch,
            id: this._clearSwitch.connect('toggled', (_item, state) => {
                if (!this._syncingMenu && this._settings)
                    this._settings.set_string('glass-style-mode', state ? 'clear' : 'default');
            }),
        });
        this.menu.addMenuItem(this._clearSwitch);

        this._blurSwitch = new PopupMenu.PopupSwitchMenuItem(
            'Desenfoque en vivo',
            this._settings.get_boolean('glass-live-blur')
        );
        this._blurSwitch.add_style_class_name('winos-menu-item');
        this._menuSignalIds.push({
            obj: this._blurSwitch,
            id: this._blurSwitch.connect('toggled', (_item, state) => {
                if (!this._syncingMenu && this._settings)
                    this._settings.set_boolean('glass-live-blur', state);
            }),
        });
        this.menu.addMenuItem(this._blurSwitch);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._prefsItem = new PopupMenu.PopupMenuItem('Preferencias de WinOs-linux…');
        this._prefsItem.add_style_class_name('winos-menu-item');
        this._menuSignalIds.push({
            obj: this._prefsItem,
            id: this._prefsItem.connect('activate', () => {
                if (this._extension)
                    this._extension.openPreferences();
            }),
        });
        this.menu.addMenuItem(this._prefsItem);
    }

    syncMenuSwitches() {
        if (!this._settings)
            return;
        this._syncingMenu = true;
        try {
            if (this._dockSwitch)
                this._dockSwitch.setToggleState(this._settings.get_boolean('dock-enabled'));
            if (this._clearSwitch)
                this._clearSwitch.setToggleState(this._settings.get_string('glass-style-mode') !== 'default');
            if (this._blurSwitch)
                this._blurSwitch.setToggleState(this._settings.get_boolean('glass-live-blur'));
        } finally {
            this._syncingMenu = false;
        }
    }

    setAccentStyle(styleName) {
        for (const cls of ACCENT_CLASSES)
            this.remove_style_class_name(cls);

        const targetClass = `winos-accent-${styleName}`;
        if (ACCENT_CLASSES.includes(targetClass))
            this.add_style_class_name(targetClass);
        else
            this.add_style_class_name('winos-accent-ice');
    }

    destroy() {
        if (this._openChangedId && this.menu) {
            this.menu.disconnect(this._openChangedId);
            this._openChangedId = 0;
        }
        for (const {obj, id} of this._menuSignalIds) {
            if (obj && id)
                obj.disconnect(id);
        }
        this._menuSignalIds = [];
        if (this.menu?.box)
            clearLiveBlur(this.menu.box);
        this._prefsItem = null;
        this._blurSwitch = null;
        this._clearSwitch = null;
        this._dockSwitch = null;
        this._statusItem = null;
        this._label = null;
        this._dot = null;
        this._pill = null;
        this._settings = null;
        this._extension = null;
        super.destroy();
    }
});

export class WinOsTopBar {
    constructor(extension, settings, logDebug) {
        this._extension = extension;
        this._settings = settings;
        this._logDebug = logDebug ?? (() => {});

        this._savedPanelStyle = null;
        this._savedPanelHeight = -1;
        this._savedActivitiesStyle = null;
        this._panelStyled = false;

        this._indicator = null;
        this._appTitleButton = null;
        this._tracker = null;
        this._focusAppSignalId = 0;
        this._displayFocusSignalId = 0;
    }

    enable() {
        const panel = Main.panel;
        this._savedPanelStyle = panel.get_style();
        this._savedPanelHeight = panel.height;
        const activities = panel.statusArea?.activities;
        if (activities)
            this._savedActivitiesStyle = activities.get_style();

        this._appTitleButton = new WinOsAppTitleButton(this._extension, this._settings);
        panel.addToStatusArea(`${this._extension.uuid}-app-title`, this._appTitleButton, 1, 'left');

        this._indicator = new WinOsIndicator(this._extension, this._settings);
        panel.addToStatusArea(this._extension.uuid, this._indicator, 1, 'right');

        this._tracker = Shell.WindowTracker.get_default();
        this._focusAppSignalId = this._tracker.connect('notify::focus-app', () => {
            this._syncFocusedApp();
        });
        this._displayFocusSignalId = global.display.connect('notify::focus-window', () => {
            this._syncFocusedApp();
        });

        this.applySettings();
        this._syncFocusedApp();
        this._logDebug('Barra superior WinOs habilitada.');
    }

    applySettings() {
        if (!this._settings)
            return;

        const enabled = this._settings.get_boolean('topbar-enabled');
        const showIndicator = this._settings.get_boolean('show-indicator');
        const showAppTitle = this._settings.get_boolean('topbar-show-app-title');
        const accent = this._settings.get_string('glass-accent-style');

        if (this._indicator) {
            this._indicator.visible = showIndicator;
            this._indicator.setAccentStyle(accent);
            this._indicator.syncMenuSwitches();
        }

        if (this._appTitleButton)
            this._appTitleButton.visible = enabled && showAppTitle;

        if (!enabled) {
            this._restorePanelLook();
            return;
        }

        const panel = Main.panel;
        const height = clamp(this._settings.get_int('topbar-height'), TOPBAR.minHeight, TOPBAR.maxHeight);
        const opacityPct = clamp(this._settings.get_int('topbar-opacity'), 15, 95);
        const floating = this._settings.get_boolean('topbar-floating');
        const styleMode = this._settings.get_string('glass-style-mode');
        const liveBlurWanted = this._settings.get_boolean('glass-live-blur');
        const blurStrength = this._settings.get_int('glass-blur-strength');

        // Aplicar blur en vivo sobre Main.panel con protección try/catch.
        const blurActive = setLiveBlur(panel, liveBlurWanted, Math.min(blurStrength, 20), 0.90);

        // 39 % es la opacidad superior exacta de WinOs (100/255 -> 80/255).
        const topRatio = opacityPct / 100.0;
        const modeBoost = styleMode === 'default' ? 0.14 : (blurActive ? 0.0 : 0.10);
        const topAlpha = clamp(topRatio + modeBoost, 0.15, 0.94);
        const bottomAlpha = clamp(topAlpha * (TOPBAR.bottomAlpha / TOPBAR.topAlpha), 0.12, 0.92);

        const styles = [
            `height: ${height}px;`,
            fontFamilyCss(),
            'background-gradient-direction: vertical;',
            `background-gradient-start: ${rgba(TOPBAR.rgb, topAlpha)};`,
            `background-gradient-end: ${rgba(TOPBAR.rgb, bottomAlpha)};`,
            `border-bottom: 1px solid rgba(255, 255, 255, ${TOPBAR.bottomLineAlpha.toFixed(3)});`,
            'color: rgba(255, 255, 255, 0.94);',
        ];

        if (floating) {
            styles.push(
                'margin: 4px 10px 0 10px;',
                'border-radius: 12px;',
                'border: 1px solid rgba(255, 255, 255, 0.16);',
                'box-shadow: 0 4px 16px 0 rgba(0, 0, 0, 0.26);'
            );
            panel.add_style_class_name('winos-topbar-floating');
        } else {
            panel.remove_style_class_name('winos-topbar-floating');
        }

        panel.add_style_class_name('winos-topbar');
        panel.set_height(height);
        panel.set_style(styles.join(' '));

        const activities = panel.statusArea?.activities;
        if (activities)
            activities.add_style_class_name('winos-topbar-activities');

        this._panelStyled = true;
    }

    _syncFocusedApp() {
        if (!this._appTitleButton || !this._tracker)
            return;

        const focusWin = global.display.focus_window;
        if (
            !focusWin ||
            focusWin.skip_taskbar ||
            focusWin.get_window_type() === Meta.WindowType.DESKTOP
        ) {
            this._appTitleButton.setAppTitle('Escritorio');
            return;
        }

        const app = this._tracker.focus_app ?? this._tracker.get_window_app(focusWin);
        const appName = app ? app.get_name() : focusWin.get_title();
        this._appTitleButton.setAppTitle(appName || 'Escritorio');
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

        const activities = panel.statusArea?.activities;
        if (activities) {
            activities.remove_style_class_name('winos-topbar-activities');
            activities.set_style(this._savedActivitiesStyle);
        }

        this._panelStyled = false;
    }

    destroy() {
        if (this._tracker && this._focusAppSignalId) {
            this._tracker.disconnect(this._focusAppSignalId);
            this._focusAppSignalId = 0;
        }
        if (this._displayFocusSignalId) {
            global.display.disconnect(this._displayFocusSignalId);
            this._displayFocusSignalId = 0;
        }
        this._tracker = null;

        this._restorePanelLook();

        if (this._appTitleButton) {
            this._appTitleButton.destroy();
            this._appTitleButton = null;
        }
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }

        this._savedPanelStyle = null;
        this._savedActivitiesStyle = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
