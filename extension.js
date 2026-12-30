import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {MprisController} from './src/core/mpris.js';
import {WinOsCalendarPopover} from './src/modules/calendarPopover.js';
import {WinOsControlCenter} from './src/modules/controlCenter.js';
import {WinOsDock} from './src/modules/dock.js';
import {WinOsDynamicIsland} from './src/modules/dynamicIsland.js';
import {WinOsTopBar} from './src/modules/topBar.js';
import {UbuntuDockCompat} from './src/modules/ubuntuDockCompat.js';
import {WinOsDesktopWidgets} from './src/modules/widgets.js';

const TOPBAR_KEYS = new Set([
    'show-indicator',
    'topbar-enabled',
    'topbar-floating',
    'topbar-height',
    'topbar-opacity',
    'topbar-show-app-title',
    'topbar-enabled-items',
    'topbar-autohide',
    'topbar-lock-icons',
    'compact-calendar-enabled',
    'glass-accent-style',
    'glass-style-mode',
    'glass-live-blur',
    'glass-blur-strength',
    'glass-rim-enabled',
    'dock-enabled',
    'island-enabled',
    'island-reposition-clock',
    'control-center-enabled',
]);

const DOCK_KEYS = new Set([
    'dock-enabled',
    'dock-position',
    'dock-icon-size',
    'dock-max-scale',
    'dock-bottom-margin',
    'dock-hide-mode',
    'dock-autohide',
    'dock-show-start',
    'dock-start-action',
    'dock-show-apps-button',
    'dock-show-trash',
    'reduce-motion',
    'glass-style-mode',
    'glass-live-blur',
    'glass-blur-strength',
    'glass-opacity',
    'glass-border-radius',
    'glass-rim-enabled',
]);

const ISLAND_KEYS = new Set([
    'island-enabled',
    'island-size',
    'island-reposition-clock',
    'island-show-media',
    'island-show-notifications',
    'island-show-power',
    'island-show-volume',
    'island-show-clipboard',
    'topbar-enabled',
    'topbar-height',
    'reduce-motion',
    'glass-style-mode',
    'glass-live-blur',
    'glass-blur-strength',
    'glass-opacity',
    'glass-rim-enabled',
]);

const CC_KEYS = new Set([
    'control-center-enabled',
    'cc-hide-unavailable-hardware',
    'cc-enabled-controls',
    'topbar-enabled',
    'topbar-height',
    'dock-enabled',
    'reduce-motion',
    'glass-style-mode',
    'glass-live-blur',
    'glass-blur-strength',
    'glass-opacity',
    'glass-rim-enabled',
]);

const WIDGETS_KEYS = new Set([
    'widgets-enabled',
    'widgets-hidden',
    'widgets-layout',
    'widget-clock-enabled',
    'widget-clock-24h',
    'widget-system-enabled',
    'widget-quick-note-text',
    'topbar-enabled',
    'topbar-height',
    'dock-enabled',
    'glass-style-mode',
    'glass-live-blur',
    'glass-blur-strength',
    'glass-opacity',
    'glass-rim-enabled',
]);

const CALENDAR_KEYS = new Set([
    'compact-calendar-enabled',
    'topbar-enabled',
    'topbar-height',
    'island-enabled',
    'island-reposition-clock',
    'reduce-motion',
    'glass-style-mode',
    'glass-live-blur',
    'glass-blur-strength',
    'glass-opacity',
    'glass-rim-enabled',
]);

const COMPAT_KEYS = new Set([
    'dock-enabled',
    'hide-ubuntu-dock',
]);

export default class WinOsLinuxExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._settingsChangedId = 0;

        const logDebug = message => this._logDebug(message);

        this._mpris = new MprisController(logDebug);
        this._ubuntuDockCompat = new UbuntuDockCompat(this._settings, logDebug);

        const callbacks = {
            toggleControlCenter: () => this._controlCenter?.toggle(),
            openControlCenter: () => this._controlCenter?.open(),
            closeControlCenter: () => this._controlCenter?.close(),
            toggleIsland: () => this._island?.toggle(),
            closeIsland: () => this._island?.collapse(),
            toggleCalendar: () => this._calendar?.toggle(),
            closeCalendar: () => this._calendar?.close(),
            toggleStartLauncher: () => this._dock?.toggleStartLauncher?.(),
            playPauseMedia: () => this._mpris?.playPause?.(),
            getClockAnchorRect: () => this._topBar?.getClockAnchorRect?.() ?? null,
            openNativeNotifications: () => this._topBar?.openNativeDateMenu(),
            openWidgetsEditor: () => this._widgets?.enterEditMode?.(),
            toggleWidgetsHidden: () => this._widgets?.toggleHidden?.(),
            areWidgetsHidden: () => this._widgets?.isHidden ?? false,
        };

        this._topBar = new WinOsTopBar(this, this._settings, callbacks, logDebug);
        this._dock = new WinOsDock(this, this._settings, logDebug);
        this._island = new WinOsDynamicIsland(this, this._settings, this._mpris, callbacks, logDebug);
        this._controlCenter = new WinOsControlCenter(this, this._settings, this._mpris, callbacks, logDebug);
        this._calendar = new WinOsCalendarPopover(this, this._settings, callbacks, logDebug);
        this._widgets = new WinOsDesktopWidgets(this, this._settings, this._mpris, callbacks, logDebug);

        this._topBar.enable();
        this._dock.enable();
        this._island.enable();
        this._controlCenter.enable();
        this._calendar.enable();
        this._widgets.enable();
        this._ubuntuDockCompat.sync();

        this._settingsChangedId = this._settings.connect('changed', (_settings, key) => {
            this._onSettingChanged(key);
        });

        this._logDebug('WinOs-linux habilitada correctamente (Fase 3).');
    }

    disable() {
        this._logDebug('Deshabilitando WinOs-linux (Fase 3).');

        if (this._settings && this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        if (this._widgets) {
            this._widgets.destroy();
            this._widgets = null;
        }

        if (this._calendar) {
            this._calendar.destroy();
            this._calendar = null;
        }

        if (this._controlCenter) {
            this._controlCenter.destroy();
            this._controlCenter = null;
        }

        if (this._island) {
            this._island.destroy();
            this._island = null;
        }

        if (this._dock) {
            this._dock.destroy();
            this._dock = null;
        }

        if (this._topBar) {
            this._topBar.destroy();
            this._topBar = null;
        }

        if (this._ubuntuDockCompat) {
            this._ubuntuDockCompat.destroy();
            this._ubuntuDockCompat = null;
        }

        if (this._mpris) {
            this._mpris.destroy();
            this._mpris = null;
        }

        this._settings = null;
    }

    _onSettingChanged(key) {
        if (!this._settings)
            return;

        if (COMPAT_KEYS.has(key))
            this._ubuntuDockCompat?.sync();

        if (TOPBAR_KEYS.has(key))
            this._topBar?.applySettings();

        if (DOCK_KEYS.has(key))
            this._dock?.applySettings();

        if (ISLAND_KEYS.has(key))
            this._island?.applySettings();

        if (CC_KEYS.has(key))
            this._controlCenter?.applySettings();

        if (CALENDAR_KEYS.has(key))
            this._calendar?.applySettings();

        if (WIDGETS_KEYS.has(key))
            this._widgets?.applySettings(key);
    }

    _logDebug(message) {
        if (this._settings && this._settings.get_boolean('debug-logging'))
            console.log(`[WinOs-linux] ${message}`);
    }
}
