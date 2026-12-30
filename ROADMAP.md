# Hoja de ruta (Roadmap)

Ideas planificadas para futuras versiones (**v1.1+**) de **WinOs-linux**, manteniendo siempre los principios del proyecto: interfaz en español, cero telemetría, código modular ESM y ciclo `enable()` / `disable()` 100 % reversible.

## v1.1 — Rendimiento en GPU real y pulido visual
- **Pruebas y calibración con aceleración 3D nativa** (Intel, AMD y NVIDIA sobre Wayland): ajuste fino del radio de `Shell.BlurEffect`, saturación/luminosidad en modo *Clear* y tasas de refresco de 120/144 Hz en las animaciones de resortes.
- **Perfiles rápidos de densidad y escala**: ajustes predefinidos para pantallas HiDPI (150 % / 200 %) y pantallas compactas de portátil.
- **Selector gráfico de imagen local** (`Gtk.FileDialog`) dentro de la pestaña **Protector** para el estilo *Fondo de pantalla / Imagen local*.
- **Personalización de atajos de teclado desde Preferencias**: editor interactivo en `prefs.js` para reasignar `Super+Alt+I`, `Super+Alt+C` y `Super+Alt+S` sin usar `gsettings`.

## v1.2 — Compatibilidad y ecosistema GNOME
- **Compatibilidad con GNOME Shell 51+** y seguimiento de cambios de Mutter/St/Libadwaita en futuras versiones de Ubuntu y Fedora.
- **Traducción modular con `gettext`** (`po/`): mantener español como idioma nativo de referencia y habilitar contribuciones comunitarias a otros idiomas.
- **Integración opcional de notificaciones en Dynamic Island**: vista compacta opcional de alertas entrantes respetando el modo *No molestar*.

## v1.3 — Nuevos widgets y protectores
- **Nuevos widgets compactos**:
  - **Recordatorios / Lista de tareas local** (guardada exclusivamente en local, sin nube).
  - **Atajos de carpetas frecuentes** y acceso rápido a descargas/documentos.
  - **Reloj mundial** con múltiples zonas horarias en formato `2×1` y `2×2`.
- **Nuevos protectores de pantalla**:
  - **Galería de fotos locales** con transición suave entre imágenes de una carpeta del usuario.
  - **Reloj analógico de 60 marcas a pantalla completa** compartiendo el motor Cairo de `clockWidget.js`.
  - **Soporte opcional de video local** acelerado mediante GStreamer cuando los codecs estén disponibles en el sistema.
