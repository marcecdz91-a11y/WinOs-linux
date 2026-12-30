// Controlador MPRIS2 D-Bus compartido entre Dynamic Island y Centro de Control.
// Una sola suscripción al bus de sesión, cero peticiones de red (solo carátulas file://)
// y limpieza total de señales, proxies y temporizadores en destroy().

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const MPRIS_ROOT_IFACE = 'org.mpris.MediaPlayer2';
const MPRIS_PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

const STATUS_WEIGHT = Object.freeze({
    Playing: 3,
    Paused: 2,
    Stopped: 1,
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

function sanitizeLocalArtPath(artUrl) {
    if (typeof artUrl !== 'string' || !artUrl.startsWith('file://'))
        return null;
    try {
        const file = Gio.File.new_for_uri(artUrl);
        const path = file.get_path();
        if (path && GLib.file_test(path, GLib.FileTest.IS_REGULAR))
            return file;
    } catch (_e) {
        // Ignorar URI de carátula no válida o inaccesible.
    }
    return null;
}

export function formatMediaTime(microseconds) {
    if (typeof microseconds !== 'number' || !Number.isFinite(microseconds) || microseconds < 0)
        return '0:00';
    const totalSec = Math.floor(microseconds / 1000000);
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const secStr = secs < 10 ? `0${secs}` : `${secs}`;
    if (hours > 0) {
        const minStr = mins < 10 ? `0${mins}` : `${mins}`;
        return `${hours}:${minStr}:${secStr}`;
    }
    return `${mins}:${secStr}`;
}

class MprisPlayerEntry {
    constructor(busName, onChanged) {
        this.busName = busName;
        this._onChanged = onChanged;
        this._destroyed = false;
        this._cancellable = new Gio.Cancellable();

        this.identity = busName.slice(MPRIS_PREFIX.length).split('.')[0] || 'Reproductor';
        this.desktopEntry = '';
        this.status = 'Stopped';
        this.title = '';
        this.artist = '';
        this.album = '';
        this.artUrl = '';
        this.artFile = null;
        this.lengthUs = 0;
        this.positionUs = 0;
        this.canPlay = false;
        this.canPause = false;
        this.canGoNext = false;
        this.canGoPrevious = false;
        this.canControl = false;
        this.updatedAtUs = GLib.get_monotonic_time();

        this._rootProxy = null;
        this._playerProxy = null;
        this._rootChangedId = 0;
        this._playerChangedId = 0;
        this._seekedId = 0;

        this._initProxies();
    }

    _initProxies() {
        Gio.DBusProxy.new(
            Gio.DBus.session,
            Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES,
            null,
            this.busName,
            MPRIS_PATH,
            MPRIS_ROOT_IFACE,
            this._cancellable,
            (_src, res) => {
                if (this._destroyed)
                    return;
                try {
                    this._rootProxy = Gio.DBusProxy.new_finish(res);
                    this._rootChangedId = this._rootProxy.connect('g-properties-changed', () => {
                        this._readRootProps();
                        this._notify();
                    });
                    this._readRootProps();
                    this._notify();
                } catch (_e) {
                    // El reproductor pudo cerrarse durante la inicialización.
                }
            }
        );

        Gio.DBusProxy.new(
            Gio.DBus.session,
            Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES,
            null,
            this.busName,
            MPRIS_PATH,
            MPRIS_PLAYER_IFACE,
            this._cancellable,
            (_src, res) => {
                if (this._destroyed)
                    return;
                try {
                    this._playerProxy = Gio.DBusProxy.new_finish(res);
                    this._playerChangedId = this._playerProxy.connect('g-properties-changed', () => {
                        this._readPlayerProps();
                        this._notify();
                    });
                    this._seekedId = this._playerProxy.connect('g-signal', (_proxy, _sender, signalName, params) => {
                        if (signalName === 'Seeked' && params) {
                            const unpacked = unpackVariant(params);
                            if (Array.isArray(unpacked) && typeof unpacked[0] === 'number') {
                                this.positionUs = Math.max(0, unpacked[0]);
                                this._notify();
                            }
                        }
                    });
                    this._readPlayerProps();
                    this.refreshPosition();
                    this._notify();
                } catch (_e) {
                    // El reproductor pudo cerrarse durante la inicialización.
                }
            }
        );
    }

    _readRootProps() {
        if (!this._rootProxy)
            return;
        const id = unpackVariant(this._rootProxy.get_cached_property('Identity'));
        if (typeof id === 'string' && id.trim().length > 0)
            this.identity = id.trim();
        const entry = unpackVariant(this._rootProxy.get_cached_property('DesktopEntry'));
        if (typeof entry === 'string')
            this.desktopEntry = entry;
    }

    _readPlayerProps() {
        if (!this._playerProxy)
            return;

        const status = unpackVariant(this._playerProxy.get_cached_property('PlaybackStatus'));
        if (typeof status === 'string' && STATUS_WEIGHT[status])
            this.status = status;

        this.canPlay = Boolean(unpackVariant(this._playerProxy.get_cached_property('CanPlay')));
        this.canPause = Boolean(unpackVariant(this._playerProxy.get_cached_property('CanPause')));
        this.canGoNext = Boolean(unpackVariant(this._playerProxy.get_cached_property('CanGoNext')));
        this.canGoPrevious = Boolean(unpackVariant(this._playerProxy.get_cached_property('CanGoPrevious')));
        this.canControl = Boolean(unpackVariant(this._playerProxy.get_cached_property('CanControl')));

        const pos = unpackVariant(this._playerProxy.get_cached_property('Position'));
        if (typeof pos === 'number' && Number.isFinite(pos) && pos >= 0)
            this.positionUs = pos;

        const meta = unpackVariant(this._playerProxy.get_cached_property('Metadata')) || {};
        const rawTitle = meta['xesam:title'];
        this.title = typeof rawTitle === 'string' ? rawTitle.trim() : '';

        const rawArtists = meta['xesam:artist'];
        if (Array.isArray(rawArtists)) {
            this.artist = rawArtists
                .filter(a => typeof a === 'string' && a.trim().length > 0)
                .join(', ');
        } else if (typeof rawArtists === 'string') {
            this.artist = rawArtists.trim();
        } else {
            this.artist = '';
        }

        const rawAlbum = meta['xesam:album'];
        this.album = typeof rawAlbum === 'string' ? rawAlbum.trim() : '';

        const rawLen = meta['mpris:length'];
        this.lengthUs = typeof rawLen === 'number' && Number.isFinite(rawLen) && rawLen > 0
            ? rawLen
            : 0;

        const rawArt = typeof meta['mpris:artUrl'] === 'string' ? meta['mpris:artUrl'] : '';
        if (rawArt !== this.artUrl) {
            this.artUrl = rawArt;
            this.artFile = sanitizeLocalArtPath(rawArt);
        }

        this.updatedAtUs = GLib.get_monotonic_time();
    }

    refreshPosition() {
        if (this._destroyed || !this._playerProxy)
            return;
        Gio.DBus.session.call(
            this.busName,
            MPRIS_PATH,
            'org.freedesktop.DBus.Properties',
            'Get',
            new GLib.Variant('(ss)', [MPRIS_PLAYER_IFACE, 'Position']),
            new GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE,
            1500,
            this._cancellable,
            (conn, res) => {
                if (this._destroyed)
                    return;
                try {
                    const reply = conn.call_finish(res);
                    const val = unpackVariant(reply.get_child_value(0));
                    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
                        this.positionUs = val;
                        this._notify();
                    }
                } catch (_e) {
                    // Muchos reproductores omiten Position; mantener valor actual sin errores.
                }
            }
        );
    }

    callPlayer(method) {
        if (this._destroyed || !this._playerProxy)
            return;
        this._playerProxy.call(
            method,
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            this._cancellable,
            (proxy, res) => {
                try {
                    proxy.call_finish(res);
                } catch (_e) {
                    // Ignorar si el reproductor ya no responde.
                }
            }
        );
    }

    raise() {
        if (this._destroyed || !this._rootProxy)
            return;
        this._rootProxy.call(
            'Raise',
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            this._cancellable,
            (proxy, res) => {
                try {
                    proxy.call_finish(res);
                } catch (_e) {
                    // Raise es opcional en MPRIS2.
                }
            }
        );
    }

    toSnapshot() {
        return {
            busName: this.busName,
            identity: this.identity,
            desktopEntry: this.desktopEntry,
            status: this.status,
            isPlaying: this.status === 'Playing',
            title: this.title || this.identity,
            artist: this.artist || this.album || this.identity,
            album: this.album,
            artFile: this.artFile,
            lengthUs: this.lengthUs,
            positionUs: this.positionUs,
            canPlay: this.canPlay || this.canControl,
            canPause: this.canPause || this.canControl,
            canGoNext: this.canGoNext,
            canGoPrevious: this.canGoPrevious,
        };
    }

    _notify() {
        if (!this._destroyed && this._onChanged)
            this._onChanged(this);
    }

    destroy() {
        this._destroyed = true;
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._rootProxy && this._rootChangedId) {
            this._rootProxy.disconnect(this._rootChangedId);
            this._rootChangedId = 0;
        }
        if (this._playerProxy) {
            if (this._playerChangedId) {
                this._playerProxy.disconnect(this._playerChangedId);
                this._playerChangedId = 0;
            }
            if (this._seekedId) {
                this._playerProxy.disconnect(this._seekedId);
                this._seekedId = 0;
            }
        }
        this._rootProxy = null;
        this._playerProxy = null;
        this._artFile = null;
        this._onChanged = null;
    }
}

export class MprisController {
    constructor(logDebug) {
        this._logDebug = logDebug ?? (() => {});
        this._destroyed = false;
        this._cancellable = new Gio.Cancellable();
        this._players = new Map();
        this._listeners = new Set();
        this._nameOwnerSubId = 0;
        this._pollRefCount = 0;
        this._pollTimeoutId = 0;

        this._watchBus();
        this._discoverPlayers();
    }

    _watchBus() {
        this._nameOwnerSubId = Gio.DBus.session.signal_subscribe(
            'org.freedesktop.DBus',
            'org.freedesktop.DBus',
            'NameOwnerChanged',
            '/org/freedesktop/DBus',
            null,
            Gio.DBusSignalFlags.NONE,
            (_conn, _sender, _path, _iface, _signal, params) => {
                if (this._destroyed)
                    return;
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (!name || !name.startsWith(MPRIS_PREFIX))
                    return;
                if (newOwner && !oldOwner)
                    this._addPlayer(name);
                else if (!newOwner && oldOwner)
                    this._removePlayer(name);
            }
        );
    }

    _discoverPlayers() {
        Gio.DBus.session.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'ListNames',
            null,
            new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE,
            2500,
            this._cancellable,
            (conn, res) => {
                if (this._destroyed)
                    return;
                try {
                    const reply = conn.call_finish(res);
                    const [names] = reply.deepUnpack();
                    for (const name of names) {
                        if (name.startsWith(MPRIS_PREFIX))
                            this._addPlayer(name);
                    }
                } catch (e) {
                    this._logDebug(`No se pudieron listar reproductores MPRIS2: ${e.message}`);
                }
            }
        );
    }

    _addPlayer(busName) {
        if (this._destroyed || this._players.has(busName))
            return;
        const entry = new MprisPlayerEntry(busName, () => this._emit());
        this._players.set(busName, entry);
        this._logDebug(`Reproductor MPRIS2 detectado: ${busName}`);
        this._emit();
    }

    _removePlayer(busName) {
        const entry = this._players.get(busName);
        if (!entry)
            return;
        this._players.delete(busName);
        entry.destroy();
        this._logDebug(`Reproductor MPRIS2 desconectado: ${busName}`);
        this._emit();
    }

    _pickBestEntry() {
        let best = null;
        let bestScore = -1;
        for (const entry of this._players.values()) {
            const hasTrack = entry.title.length > 0 || entry.status !== 'Stopped';
            if (!hasTrack)
                continue;
            const weight = STATUS_WEIGHT[entry.status] ?? 0;
            const score = weight * 10 + (entry.title.length > 0 ? 1 : 0);
            if (
                score > bestScore ||
                (score === bestScore && best && entry.updatedAtUs > best.updatedAtUs)
            ) {
                best = entry;
                bestScore = score;
            }
        }
        return best;
    }

    getActivePlayer() {
        const entry = this._pickBestEntry();
        return entry ? entry.toSnapshot() : null;
    }

    playPause() {
        const entry = this._pickBestEntry();
        if (!entry)
            return;
        entry.callPlayer('PlayPause');
    }

    next() {
        const entry = this._pickBestEntry();
        if (!entry || !entry.canGoNext)
            return;
        entry.callPlayer('Next');
    }

    previous() {
        const entry = this._pickBestEntry();
        if (!entry || !entry.canGoPrevious)
            return;
        entry.callPlayer('Previous');
    }

    raise() {
        const entry = this._pickBestEntry();
        if (entry)
            entry.raise();
    }

    refreshPosition() {
        const entry = this._pickBestEntry();
        if (entry)
            entry.refreshPosition();
    }

    setPositionPolling(active) {
        if (this._destroyed)
            return;
        this._pollRefCount = Math.max(0, this._pollRefCount + (active ? 1 : -1));
        if (this._pollRefCount > 0 && !this._pollTimeoutId) {
            this.refreshPosition();
            this._pollTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 1, () => {
                if (this._destroyed || this._pollRefCount <= 0) {
                    this._pollTimeoutId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                const entry = this._pickBestEntry();
                if (entry && entry.status === 'Playing')
                    entry.refreshPosition();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (this._pollRefCount === 0 && this._pollTimeoutId) {
            GLib.source_remove(this._pollTimeoutId);
            this._pollTimeoutId = 0;
        }
    }

    subscribe(callback) {
        if (typeof callback !== 'function')
            return () => {};
        this._listeners.add(callback);
        return () => {
            this._listeners.delete(callback);
        };
    }

    _emit() {
        if (this._destroyed)
            return;
        const snapshot = this.getActivePlayer();
        for (const cb of [...this._listeners]) {
            try {
                cb(snapshot);
            } catch (e) {
                this._logDebug(`Error en observador MPRIS2: ${e.message}`);
            }
        }
    }

    destroy() {
        this._destroyed = true;
        if (this._pollTimeoutId) {
            GLib.source_remove(this._pollTimeoutId);
            this._pollTimeoutId = 0;
        }
        this._pollRefCount = 0;

        if (this._nameOwnerSubId) {
            Gio.DBus.session.signal_unsubscribe(this._nameOwnerSubId);
            this._nameOwnerSubId = 0;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        for (const entry of this._players.values())
            entry.destroy();
        this._players.clear();
        this._listeners.clear();
        this._logDebug = null;
    }
}
