// Catálogo único y compartido de categorías e ítems de la barra superior WinOs-linux.
// Sin dependencias de St/Clutter/Shell para poder importarse tanto desde topBar.js
// como desde prefs.js (GTK4/Libadwaita), garantizando sincronización 100 % en vivo.

// Orden por defecto de izquierda a derecha en la zona derecha de la barra superior
// (paridad visual exacta con WinOs Windows).
export const TOPBAR_DEFAULT_ITEMS = Object.freeze([
    'battery',
    'app-activity',
    'wifi',
    'pcmanager',
    'search',
    'control',
    'bell',
    'clock',
    'profile',
]);

// Orden canónico completo (de izquierda a derecha en el bloque derecho) cuando el usuario
// habilita elementos adicionales desde el menú contextual o Preferencias.
export const TOPBAR_CANONICAL_ORDER = Object.freeze([
    'stats',
    'netspeed',
    'weather',
    'cc:stage',
    'cc:widgets',
    'cc:timer',
    'cc:quicknote',
    'app-quicklook',
    'app-notes',
    'app-calculator',
    'app-reminders',
    'app-calendar',
    'cc:accessibility',
    'cc:magnifier',
    'cc:narrator',
    'cc:osk',
    'cc:hearing',
    'cc:saver',
    'battery',
    'app-activity',
    'bluetooth',
    'cc:airplane',
    'wifi',
    'sound',
    'cc:mute',
    'cc:now',
    'cc:display',
    'cc:dark',
    'cc:nightlight',
    'cc:project',
    'pcmanager',
    'screenshot',
    'record',
    'privacy',
    'cc:focus',
    'cc:lock',
    'cc:settings',
    'search',
    'control',
    'bell',
    'clock',
    'profile',
]);

// Las 8 categorías exactas de StatusIcons.cs adaptadas limpiamente a Ubuntu / GNOME 50.1.
export const TOPBAR_CATEGORIES = Object.freeze([
    Object.freeze({
        id: 'system',
        title: 'Sistema',
        icon: 'preferences-system-symbolic',
        items: Object.freeze([
            Object.freeze({id: 'clock', label: 'Fecha y hora', icon: 'preferences-system-time-symbolic'}),
            Object.freeze({id: 'profile', label: 'Foto de cuenta', icon: 'avatar-default-symbolic'}),
            Object.freeze({id: 'bell', label: 'Notificaciones', icon: 'preferences-system-notifications-symbolic'}),
            Object.freeze({id: 'control', label: 'Centro de control', icon: 'emblem-system-symbolic'}),
            Object.freeze({id: 'search', label: 'Buscar', icon: 'edit-find-symbolic'}),
            Object.freeze({id: 'privacy', label: 'Indicador de micrófono y cámara', icon: 'camera-web-symbolic'}),
            Object.freeze({id: 'cc:focus', label: 'Concentración', icon: 'notifications-disabled-symbolic'}),
            Object.freeze({id: 'cc:lock', label: 'Bloquear pantalla', icon: 'system-lock-screen-symbolic'}),
            Object.freeze({id: 'cc:settings', label: 'Ajustes del sistema', icon: 'preferences-system-symbolic'}),
        ]),
    }),
    Object.freeze({
        id: 'connectivity',
        title: 'Conectividad',
        icon: 'network-wireless-signal-excellent-symbolic',
        items: Object.freeze([
            Object.freeze({id: 'wifi', label: 'Red', icon: 'network-wireless-signal-excellent-symbolic'}),
            Object.freeze({id: 'bluetooth', label: 'Bluetooth', icon: 'bluetooth-active-symbolic'}),
            Object.freeze({id: 'netspeed', label: 'Velocidad de red', icon: 'network-transmit-receive-symbolic'}),
            Object.freeze({id: 'cc:airplane', label: 'Modo avión', icon: 'airplane-mode-symbolic'}),
        ]),
    }),
    Object.freeze({
        id: 'sound-display',
        title: 'Sonido y pantalla',
        icon: 'audio-volume-high-symbolic',
        items: Object.freeze([
            Object.freeze({id: 'sound', label: 'Volumen', icon: 'audio-volume-medium-symbolic'}),
            Object.freeze({id: 'cc:mute', label: 'Silenciar', icon: 'audio-volume-muted-symbolic'}),
            Object.freeze({id: 'cc:now', label: 'En reproducción', icon: 'media-playback-start-symbolic'}),
            Object.freeze({id: 'cc:display', label: 'Brillo', icon: 'display-brightness-symbolic'}),
            Object.freeze({id: 'cc:dark', label: 'Modo oscuro', icon: 'dark-mode-symbolic'}),
            Object.freeze({id: 'cc:nightlight', label: 'Luz nocturna', icon: 'night-light-symbolic'}),
            Object.freeze({id: 'cc:project', label: 'Proyectar pantallas', icon: 'video-display-symbolic'}),
        ]),
    }),
    Object.freeze({
        id: 'battery',
        title: 'Batería',
        icon: 'battery-good-symbolic',
        items: Object.freeze([
            Object.freeze({id: 'battery', label: 'Batería', icon: 'battery-good-symbolic'}),
            Object.freeze({id: 'cc:saver', label: 'Ahorro de batería', icon: 'power-profile-power-saver-symbolic'}),
        ]),
    }),
    Object.freeze({
        id: 'apps',
        title: 'Apps',
        icon: 'view-app-grid-symbolic',
        items: Object.freeze([
            Object.freeze({id: 'app-activity', label: 'Monitor de actividad', icon: 'utilities-system-monitor-symbolic'}),
            Object.freeze({id: 'pcmanager', label: 'PC Manager / Rendimiento', icon: 'speedometer-symbolic'}),
            Object.freeze({id: 'app-calculator', label: 'Calculadora', icon: 'accessories-calculator-symbolic'}),
            Object.freeze({id: 'app-notes', label: 'Notas', icon: 'accessories-text-editor-symbolic'}),
            Object.freeze({id: 'app-calendar', label: 'Calendario', icon: 'x-office-calendar-symbolic'}),
            Object.freeze({id: 'app-quicklook', label: 'Vista rápida (Archivos)', icon: 'system-file-manager-symbolic'}),
            Object.freeze({id: 'app-reminders', label: 'Recordatorios', icon: 'checkbox-checked-symbolic'}),
        ]),
    }),
    Object.freeze({
        id: 'productivity',
        title: 'Productividad',
        icon: 'starred-symbolic',
        items: Object.freeze([
            Object.freeze({id: 'weather', label: 'Clima (Fase 3)', icon: 'weather-clear-symbolic'}),
            Object.freeze({id: 'cc:timer', label: 'Temporizador', icon: 'alarm-symbolic'}),
            Object.freeze({id: 'cc:quicknote', label: 'Nota rápida', icon: 'document-edit-symbolic'}),
            Object.freeze({id: 'cc:stage', label: 'Organizador / Ventanas', icon: 'view-grid-symbolic'}),
            Object.freeze({id: 'cc:widgets', label: 'Widgets + Barra (Fase 3)', icon: 'application-x-addon-symbolic'}),
        ]),
    }),
    Object.freeze({
        id: 'utilities',
        title: 'Utilidades',
        icon: 'applications-utilities-symbolic',
        items: Object.freeze([
            Object.freeze({id: 'screenshot', label: 'Captura de pantalla', icon: 'applets-screenshooter-symbolic'}),
            Object.freeze({id: 'record', label: 'Grabación de pantalla', icon: 'media-record-symbolic'}),
            Object.freeze({id: 'stats', label: 'Indicadores del sistema (CPU/RAM)', icon: 'utilities-system-monitor-symbolic'}),
        ]),
    }),
    Object.freeze({
        id: 'accessibility',
        title: 'Accesibilidad',
        icon: 'preferences-desktop-accessibility-symbolic',
        items: Object.freeze([
            Object.freeze({id: 'cc:accessibility', label: 'Atajos de accesibilidad', icon: 'preferences-desktop-accessibility-symbolic'}),
            Object.freeze({id: 'cc:magnifier', label: 'Lupa', icon: 'zoom-in-symbolic'}),
            Object.freeze({id: 'cc:narrator', label: 'Narrador (Orca)', icon: 'audio-speakers-symbolic'}),
            Object.freeze({id: 'cc:osk', label: 'Teclado en pantalla', icon: 'input-keyboard-symbolic'}),
            Object.freeze({id: 'cc:hearing', label: 'Audición', icon: 'audio-headphones-symbolic'}),
        ]),
    }),
]);

export const TOPBAR_ITEMS_BY_ID = Object.freeze(
    Object.fromEntries(
        TOPBAR_CATEGORIES.flatMap(cat => cat.items.map(item => [item.id, item]))
    )
);

export function normalizeTopBarItems(rawList) {
    const valid = new Set();
    if (Array.isArray(rawList)) {
        for (const id of rawList) {
            if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(TOPBAR_ITEMS_BY_ID, id))
                valid.add(id);
        }
    }
    return TOPBAR_CANONICAL_ORDER.filter(id => valid.has(id));
}

export function isDefaultTopBarSet(rawList) {
    const norm = normalizeTopBarItems(rawList);
    if (norm.length !== TOPBAR_DEFAULT_ITEMS.length)
        return false;
    for (let i = 0; i < norm.length; i++) {
        if (norm[i] !== TOPBAR_DEFAULT_ITEMS[i])
            return false;
    }
    return true;
}
