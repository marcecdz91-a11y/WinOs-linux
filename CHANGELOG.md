# Registro de cambios (Changelog)

Todos los cambios notables de **WinOs-linux** se documentan en este archivo siguiendo [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico](https://semver.org/lang/es/).

## [1.0.0] - 2026-12-30

Primera versión estable todo-en-uno para **GNOME Shell 50 (Wayland)**, escrita en ES Modules (ESM) con interfaz de preferencias en **GTK4 / Libadwaita**, completamente en español, sin telemetría y 100 % reversible.

### Motor Liquid Glass y arquitectura base
- Motor modular en `src/core/` con tokens de diseño fieles a WinOs (`tokens.js`), física de resortes amortiguados (`springs.js`), desenfoque en vivo (`Shell.BlurEffect` con respaldo estable sin aceleración 3D), recorte exacto de esquinas redondeadas SDF y borde especular direccional en Cairo (`glass.js`).
- Modos **Transparente (Clear)** y **Predeterminado**, paletas de acento (`Hielo`, `Aurora`, `Grafito`, `Automático`) y soporte de reducción de animaciones.
- Ciclo `enable()` / `disable()` limpio con desconexión completa de señales, temporizadores, atajos, observadores D-Bus y restauración automática de `ubuntu-dock@ubuntu.com` y `Main.panel`.

### Barra superior WinOs
- Adaptación reversible de `Main.panel` (`30 px`, cristal translúcido fino, línea inferior `1 px` y tipografía PangoCairo sin `St-WARNING`).
- Logotipo WinOs a la izquierda con nombre de la app enfocada y menú *Liquid Glass* completo (Acerca de este equipo, Todas las apps, Ajustes de WinOs, Editar/Ocultar widgets, Siguiente fondo, Ocultar Dock automáticamente, Restaurar íconos, Configuración de Ubuntu, Monitor del sistema, Iniciar protector de pantalla, añadir apps/carpetas al Dock y acciones de energía/sesión).
- Menú de clic derecho sobre la barra con selector en cascada **Añadir ícono a la barra** organizado en 8 categorías (`Sistema`, `Conectividad`, `Sonido y pantalla`, `Batería`, `Apps`, `Productividad`, `Utilidades`, `Accesibilidad`), sincronizado en vivo con Preferencias.
- Popover de **Calendario compacto Liquid Glass** al pulsar la fecha y hora (configurable y reversible al `dateMenu` nativo).

### Dock flotante Liquid Glass
- Cápsula flotante con magnificación suave `cos²` animada con resortes, favoritos + apps abiertas sin duplicados, indicador de app activa, botón **Inicio** con menú rápido (y clic derecho para abrir la cuadrícula de GNOME) y acceso separado a **Papelera**.
- Modos de visibilidad configurables (siempre visible, ocultar automáticamente, esquivar ventanas) y coexistencia reversible con **Ubuntu Dock**.

### Dynamic Island y Centro de Control flotante
- **Dynamic Island** centrada en el borde superior con transiciones por resortes, control multimedia real vía **MPRIS2** (`src/core/mpris.js`), estados transitorios de batería/carga, volumen y portapapeles, clic para expandir/colapsar y atajo `Super+Alt+I`.
- **Centro de Control flotante** sin caja envolvente: cápsulas individuales en cuadrícula equilibrada de 2 columnas (Red/Wi-Fi, Bluetooth, Modo oscuro, Modo avión, No molestar, Luz nocturna, Ahorro de batería, Ajustes del sistema), deslizadores de Sonido y Brillo, tarjeta opcional En reproducción, botón inferior **Editar controles** y atajo `Super+Alt+C`.

### Widgets compactos de escritorio y Tiempo
- Motor en la capa de escritorio (bajo las ventanas normales, sin robar foco) con tamaños `1×1` (`136×136`), `2×1` (`286×136`) y `2×2` (`286×286`), modo **Editar widgets** con arrastre y ajuste a cuadrícula, cambio de tamaño y galería *Liquid Glass*.
- **Reloj estilo Apple de 60 marcas** dibujado en Cairo sobre perímetro redondeado uniforme con tipografía condensada y formato 12/24 h.
- **Widget Tiempo** (`1×1`, `2×1`, `2×2`) y servicio asíncrono **Open-Meteo** (`Soup 3.0`, sin API key ni telemetría, caché local y búsqueda de ciudad en español), sincronizado con el ícono **Clima** de la barra superior.
- Suite complementaria: **Calendario compacto**, **Monitor de sistema y batería** (anillos locales de CPU, RAM y batería), **Nota rápida local** y **Multimedia**.

### Protector de pantalla nativo Wayland
- Cobertura multimonitor sobre `Main.uiGroup`, ocultación de cursor, salida por movimiento de ratón (`> 12 px`) o teclado, activación por inactividad vía `Meta.IdleMonitor`, pausa automática en pantalla completa, bloqueo opcional al salir, vista previa inmediata desde Preferencias y atajo `Super+Alt+S`.
- 5 estilos procedurales/Cairo optimizados incluso sin 3D: **Deriva**, **Arabesco**, **Reloj**, **En reposo (StandBy)** (con modo nocturno rojo y clima) y **Fondo de pantalla / Imagen local** (efecto Ken Burns).

### Preferencias y empaquetado
- Ventana **GTK4 / Libadwaita** en español con 7 pestañas (`General`, `Dock`, `Barra superior`, `Dynamic Island`, `Widgets`, `Protector`, `Apariencia`), todas conectadas en vivo mediante GSettings.
- Scripts de instalación limpia (`scripts/install.sh`), desinstalación reversible (`scripts/uninstall.sh`), sincronización de desarrollo (`scripts/dev-sync.ps1`) y empaquetado de distribución POSIX (`scripts/package.ps1`).
