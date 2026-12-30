// Catálogo compartido de protectores de pantalla WinOs-linux (Fase 4).
// Fiel a los estilos de ..\WinOs (SaverDrift, SaverArabesque, SaverClock, SaverStandBy y
// SaverWallpaper), sin dependencias de St/Clutter/Shell para compartirlo con prefs.js.

export const SCREENSAVER_STYLES = Object.freeze([
    Object.freeze({
        id: 'drift',
        name: 'Deriva',
        description: 'Nubes suaves de luz y color deslizándose sobre un fondo azul profundo.',
    }),
    Object.freeze({
        id: 'arabesque',
        name: 'Arabesco',
        description: 'Rosetas geométricas entrelazadas que giran y respiran con suavidad.',
    }),
    Object.freeze({
        id: 'clock',
        name: 'Reloj',
        description: 'Hora grande y fecha en español flotando sobre un fondo Deriva atenuado.',
    }),
    Object.freeze({
        id: 'standby',
        name: 'En reposo (StandBy)',
        description: 'Reloj monumental sobre negro puro con clima opcional y modo nocturno rojo.',
    }),
    Object.freeze({
        id: 'wallpaper',
        name: 'Fondo de pantalla / Imagen local',
        description: 'Movimiento lento tipo Ken Burns sobre tu fondo actual o una imagen local.',
    }),
]);

export const SCREENSAVER_STYLE_IDS = Object.freeze(SCREENSAVER_STYLES.map(s => s.id));
