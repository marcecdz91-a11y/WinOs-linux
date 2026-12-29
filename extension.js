import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const ACCENT_CLASSES = [
    'winos-accent-auto',
    'winos-accent-ice',
    'winos-accent-aurora',
    'winos-accent-graphite',
];

const WinOsIndicator = GObject.registerClass(
class WinOsIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'WinOs-linux');

        this._extension = extension;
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

        this._statusItem = new PopupMenu.PopupMenuItem(
            'WinOs-linux · Fase 0 activa',
            {reactive: false}
        );
        this.menu.addMenuItem(this._statusItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._prefsItem = new PopupMenu.PopupMenuItem('Preferencias de WinOs-linux…');
        this._prefsActivateId = this._prefsItem.connect('activate', () => {
            if (this._extension)
                this._extension.openPreferences();
        });
        this.menu.addMenuItem(this._prefsItem);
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
        if (this._prefsItem && this._prefsActivateId) {
            this._prefsItem.disconnect(this._prefsActivateId);
            this._prefsActivateId = 0;
        }
        this._prefsItem = null;
        this._statusItem = null;
        this._label = null;
        this._dot = null;
        this._pill = null;
        this._extension = null;
        super.destroy();
    }
});

export default class WinOsLinuxExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._settingsSignalIds = [];
        this._indicator = new WinOsIndicator(this);

        Main.panel.addToStatusArea(this.uuid, this._indicator, 1, 'right');

        this._syncIndicatorState();

        this._settingsSignalIds.push(
            this._settings.connect('changed::show-indicator', () => {
                this._syncIndicatorState();
            }),
            this._settings.connect('changed::glass-accent-style', () => {
                this._syncIndicatorState();
            })
        );

        this._logDebug('Extensión habilitada correctamente (Fase 0).');
    }

    disable() {
        this._logDebug('Deshabilitando extensión WinOs-linux.');

        if (this._settings && this._settingsSignalIds) {
            for (const signalId of this._settingsSignalIds)
                this._settings.disconnect(signalId);
        }
        this._settingsSignalIds = null;

        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }

        this._settings = null;
    }

    _syncIndicatorState() {
        if (!this._indicator || !this._settings)
            return;

        this._indicator.visible = this._settings.get_boolean('show-indicator');
        this._indicator.setAccentStyle(this._settings.get_string('glass-accent-style'));
    }

    _logDebug(message) {
        if (this._settings && this._settings.get_boolean('debug-logging'))
            console.log(`[WinOs-linux] ${message}`);
    }
}
