// Coexistencia reversible con Ubuntu Dock / Dash-to-Dock.
// Desactiva temporalmente el dock nativo solo cuando estaba activo antes de WinOs-linux,
// evita bucles de rebase al cambiar disabled-extensions y restaura exactamente su estado
// original al desactivar la extensión, cambiar la preferencia o desinstalar.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';

import {UUID} from '../core/tokens.js';

const NATIVE_DOCK_UUIDS = [
    'ubuntu-dock@ubuntu.com',
    'dash-to-dock@micxgx.gmail.com',
];

let _pendingDeferredRestoreId = 0;

function _cancelPendingDeferredRestore() {
    if (_pendingDeferredRestoreId) {
        GLib.source_remove(_pendingDeferredRestoreId);
        _pendingDeferredRestoreId = 0;
    }
}

// En GNOME Shell 50, ExtensionManager.disableExtension() lee disabled-extensions
// antes de actualizar enabled-extensions y lo vuelve a escribir tras ejecutar
// disable(), sobrescribiendo cualquier cambio sincrono hecho dentro de disable().
// Esta limpieza puntual de un unico tick (sin referencias a la extension) elimina
// el dock nativo de disabled-extensions justo al terminar disableExtension().
function _scheduleDeferredDockRestore(uuids) {
    if (!Array.isArray(uuids) || uuids.length === 0)
        return;

    _cancelPendingDeferredRestore();
    const targetUuids = [...uuids];

    _pendingDeferredRestoreId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        _pendingDeferredRestoreId = 0;
        try {
            const shellSettings = new Gio.Settings({schema_id: 'org.gnome.shell'});
            const enabled = shellSettings.get_strv('enabled-extensions');
            const disabled = shellSettings.get_strv('disabled-extensions');
            const winOsActive = !shellSettings.get_boolean('disable-user-extensions') &&
                enabled.includes(UUID) && !disabled.includes(UUID);
            if (winOsActive)
                return GLib.SOURCE_REMOVE;

            const filteredDisabled = disabled.filter(id => !targetUuids.includes(id));
            if (filteredDisabled.length !== disabled.length)
                shellSettings.set_strv('disabled-extensions', filteredDisabled);

            for (const dockUuid of targetUuids) {
                try {
                    const ext = Main.extensionManager?.lookup(dockUuid);
                    if (ext && ext.state !== ExtensionState.ACTIVE && ext.state !== ExtensionState.ENABLED)
                        Main.extensionManager.enableExtension(dockUuid);
                } catch (_e) {
                    // Ignorar si la extension nativa no esta disponible.
                }
            }
        } catch (_e) {
            // Ignorar durante cierre de sesion.
        }
        return GLib.SOURCE_REMOVE;
    });
}

export class UbuntuDockCompat {
    constructor(settings, logDebug) {
        _cancelPendingDeferredRestore();
        this._settings = settings;
        this._shellSettings = new Gio.Settings({schema_id: 'org.gnome.shell'});
        this._logDebug = logDebug ?? (() => {});
        this._idleId = 0;
        this._extStateSignalId = 0;
        this._restoring = false;
        this._destroyed = false;
        this._managedHidden = new Set();
    }

    _log(message) {
        if (typeof this._logDebug === 'function')
            this._logDebug(message);
    }

    _shouldHide() {
        return Boolean(
            !this._destroyed &&
            this._settings &&
            this._settings.get_boolean('dock-enabled') &&
            this._settings.get_boolean('hide-ubuntu-dock')
        );
    }

    _isExtensionStillEnabledInShell() {
        if (!this._shellSettings)
            return false;
        try {
            if (this._shellSettings.get_boolean('disable-user-extensions'))
                return false;
            const enabled = this._shellSettings.get_strv('enabled-extensions');
            const disabled = this._shellSettings.get_strv('disabled-extensions');
            return enabled.includes(UUID) && !disabled.includes(UUID);
        } catch (_e) {
            return false;
        }
    }

    sync() {
        if (this._shouldHide()) {
            this._ensureWatcher();
            this._scheduleHide();
        } else {
            this._disconnectWatcher();
            this.restore();
        }
    }

    _ensureWatcher() {
        if (this._extStateSignalId || !Main.extensionManager)
            return;

        this._extStateSignalId = Main.extensionManager.connect(
            'extension-state-changed',
            (_manager, ext) => {
                if (this._destroyed || this._restoring || !this._shouldHide())
                    return;
                if (!ext || !NATIVE_DOCK_UUIDS.includes(ext.uuid))
                    return;
                if (ext.state === ExtensionState.ACTIVE || ext.state === ExtensionState.ENABLED)
                    this._scheduleHide();
            }
        );
    }

    _disconnectWatcher() {
        if (this._extStateSignalId && Main.extensionManager) {
            Main.extensionManager.disconnect(this._extStateSignalId);
            this._extStateSignalId = 0;
        }
    }

    _scheduleHide() {
        if (this._destroyed)
            return;
        if (this._idleId) {
            GLib.source_remove(this._idleId);
            this._idleId = 0;
        }

        // Diferir en idle evita reentrancia dentro de ExtensionManager durante enable().
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            this._applyHide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _applyHide() {
        if (this._destroyed || !this._settings || !Main.extensionManager || !this._shouldHide())
            return;

        const targets = [];
        for (const uuid of NATIVE_DOCK_UUIDS) {
            try {
                const ext = Main.extensionManager.lookup(uuid);
                if (!ext)
                    continue;
                if (ext.state === ExtensionState.ACTIVE || ext.state === ExtensionState.ENABLED)
                    targets.push(uuid);
            } catch (_e) {
                // Ignorar extensiones no disponibles.
            }
        }

        if (targets.length === 0)
            return;

        // Guardar estado antes de desactivar por si ExtensionManager rebasa el orden de extensiones.
        const persisted = new Set(this._settings.get_strv('managed-disabled-docks'));
        for (const uuid of targets) {
            this._managedHidden.add(uuid);
            persisted.add(uuid);
        }
        this._settings.set_strv('managed-disabled-docks', Array.from(persisted));

        for (const uuid of targets) {
            if (this._destroyed)
                return;
            try {
                Main.extensionManager.disableExtension(uuid);
                this._log(`Dock nativo ocultado temporalmente: ${uuid}`);
            } catch (e) {
                this._log(`No se pudo ocultar ${uuid}: ${e.message}`);
            }
        }
    }

    restore(deferShellCleanup = false) {
        if (this._idleId) {
            GLib.source_remove(this._idleId);
            this._idleId = 0;
        }

        if (!this._settings)
            return;

        const toRestore = new Set(this._managedHidden);
        try {
            for (const uuid of this._settings.get_strv('managed-disabled-docks'))
                toRestore.add(uuid);
        } catch (_e) {
            // Ignorar si la clave no es accesible en cierre.
        }

        if (toRestore.size === 0)
            return;

        const restoreList = Array.from(toRestore);
        this._restoring = true;
        try {
            if (this._shellSettings) {
                const disabled = this._shellSettings.get_strv('disabled-extensions');
                const filtered = disabled.filter(id => !toRestore.has(id));
                if (filtered.length !== disabled.length)
                    this._shellSettings.set_strv('disabled-extensions', filtered);
            }

            for (const uuid of restoreList) {
                try {
                    const ext = Main.extensionManager?.lookup(uuid);
                    if (ext) {
                        Main.extensionManager.enableExtension(uuid);
                        this._log(`Dock nativo restaurado: ${uuid}`);
                    }
                } catch (e) {
                    this._log(`No se pudo restaurar ${uuid}: ${e.message}`);
                }
            }
        } finally {
            this._restoring = false;
        }

        this._managedHidden.clear();
        try {
            if (this._settings && this._settings.get_strv('managed-disabled-docks').length > 0)
                this._settings.set_strv('managed-disabled-docks', []);
        } catch (_e) {
            // Ignorar en apagado de sesión.
        }

        if (deferShellCleanup)
            _scheduleDeferredDockRestore(restoreList);
    }

    destroy() {
        this._disconnectWatcher();
        if (this._idleId) {
            GLib.source_remove(this._idleId);
            this._idleId = 0;
        }

        // Si WinOs-linux sigue habilitada en GSettings (p. ej. rebase de orden o pantalla de bloqueo),
        // conservar el dock nativo oculto para evitar bucles; restaurar siempre al desactivar de verdad.
        const isTransientDisable = this._shouldHide() && this._isExtensionStillEnabledInShell();
        if (!isTransientDisable)
            this.restore(true);

        this._destroyed = true;
        this._settings = null;
        this._shellSettings = null;
        this._logDebug = null;
    }
}
