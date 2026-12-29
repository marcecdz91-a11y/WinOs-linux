import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {WinOsDock} from './src/modules/dock.js';
import {WinOsTopBar} from './src/modules/topBar.js';
import {UbuntuDockCompat} from './src/modules/ubuntuDockCompat.js';

const TOPBAR_KEYS = new Set([
    'show-indicator',
    'topbar-enabled',
    'topbar-floating',
    'topbar-height',
    'topbar-opacity',
    'topbar-show-app-title',
    'glass-accent-style',
    'glass-style-mode',
    'glass-live-blur',
    'glass-blur-strength',
    'glass-rim-enabled',
    'dock-enabled',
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

const COMPAT_KEYS = new Set([
    'dock-enabled',
    'hide-ubuntu-dock',
]);

export default class WinOsLinuxExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._settingsChangedId = 0;

        const logDebug = message => this._logDebug(message);

        this._ubuntuDockCompat = new UbuntuDockCompat(this._settings, logDebug);
        this._topBar = new WinOsTopBar(this, this._settings, logDebug);
        this._dock = new WinOsDock(this, this._settings, logDebug);

        this._topBar.enable();
        this._dock.enable();
        this._ubuntuDockCompat.sync();

        this._settingsChangedId = this._settings.connect('changed', (_settings, key) => {
            this._onSettingChanged(key);
        });

        this._logDebug('WinOs-linux habilitada correctamente (Fase 1).');
    }

    disable() {
        this._logDebug('Deshabilitando WinOs-linux (Fase 1).');

        if (this._settings && this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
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
    }

    _logDebug(message) {
        if (this._settings && this._settings.get_boolean('debug-logging'))
            console.log(`[WinOs-linux] ${message}`);
    }
}
