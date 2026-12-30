// Catálogo compartido de controles del Centro de Control flotante WinOs-linux.
// Sin dependencias de St/Clutter/Shell para poder importarse tanto desde controlCenter.js
// como desde prefs.js (GTK4/Libadwaita), garantizando sincronización 100 % en vivo.

export const CC_DEFAULT_CONTROLS = Object.freeze([
    'wifi',
    'bluetooth',
    'dark',
    'airplane',
    'dnd',
    'nightlight',
    'saver',
    'settings',
    'display',
    'sound',
]);

export const CC_CONTROLS_CATALOG = Object.freeze([
    Object.freeze({
        id: 'wifi',
        kind: 'tile',
        label: 'Red / Wi-Fi',
        description: 'Estado de Wi-Fi o Ethernet con SSID o conexión activa.',
        icon: 'network-wireless-signal-excellent-symbolic',
    }),
    Object.freeze({
        id: 'bluetooth',
        kind: 'tile',
        label: 'Bluetooth',
        description: 'Activa o desactiva Bluetooth cuando el equipo tiene adaptador.',
        icon: 'bluetooth-active-symbolic',
    }),
    Object.freeze({
        id: 'dark',
        kind: 'tile',
        label: 'Modo oscuro',
        description: 'Alterna entre aspecto claro y oscuro del sistema (cápsula blanca al activarse).',
        icon: 'dark-mode-symbolic',
    }),
    Object.freeze({
        id: 'airplane',
        kind: 'tile',
        label: 'Modo avión',
        description: 'Desactiva temporalmente las radios inalámbricas mediante Rfkill.',
        icon: 'airplane-mode-symbolic',
    }),
    Object.freeze({
        id: 'dnd',
        kind: 'tile',
        label: 'No molestar',
        description: 'Silencia los avisos emergentes de notificaciones del escritorio.',
        icon: 'notifications-disabled-symbolic',
    }),
    Object.freeze({
        id: 'localsend',
        kind: 'tile',
        label: 'LocalSend / Compartir',
        description: 'Abre LocalSend si está instalado o los ajustes de compartir de GNOME.',
        icon: 'emblem-shared-symbolic',
    }),
    Object.freeze({
        id: 'nightlight',
        kind: 'tile',
        label: 'Luz nocturna',
        description: 'Activa el filtro cálido de pantalla para reducir fatiga visual.',
        icon: 'night-light-symbolic',
    }),
    Object.freeze({
        id: 'saver',
        kind: 'tile',
        label: 'Ahorro de batería',
        description: 'Cambia el perfil de energía mediante power-profiles-daemon.',
        icon: 'power-profile-power-saver-symbolic',
    }),
    Object.freeze({
        id: 'settings',
        kind: 'tile',
        label: 'Ajustes del sistema',
        description: 'Acceso directo a la Configuración de Ubuntu / GNOME.',
        icon: 'preferences-system-symbolic',
    }),
    Object.freeze({
        id: 'display',
        kind: 'slider',
        label: 'Brillo',
        description: 'Deslizador en cápsula para el brillo de pantalla (cuando el hardware lo soporta).',
        icon: 'display-brightness-symbolic',
    }),
    Object.freeze({
        id: 'sound',
        kind: 'slider',
        label: 'Sonido',
        description: 'Deslizador de volumen real con botón circular de silencio.',
        icon: 'audio-volume-high-symbolic',
    }),
    Object.freeze({
        id: 'media',
        kind: 'card',
        label: 'En reproducción',
        description: 'Tarjeta multimedia opcional conectada al reproductor MPRIS2 activo.',
        icon: 'audio-x-generic-symbolic',
    }),
]);

export const CC_CONTROLS_BY_ID = Object.freeze(
    Object.fromEntries(CC_CONTROLS_CATALOG.map(c => [c.id, c]))
);

const CANONICAL_ORDER = CC_CONTROLS_CATALOG.map(c => c.id);

export function normalizeCcControls(rawList) {
    const valid = new Set();
    if (Array.isArray(rawList)) {
        for (const id of rawList) {
            if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(CC_CONTROLS_BY_ID, id))
                valid.add(id);
        }
    }
    return CANONICAL_ORDER.filter(id => valid.has(id));
}
