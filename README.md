# WinOs-linux

Extensión todo-en-uno para **GNOME Shell 50 (Wayland)** inspirada visualmente en **WinOs**, escrita en **ES Modules (ESM)** con ventana de preferencias en **GTK4 / Libadwaita**.

Ofrece estética **Liquid Glass** translúcida, barra superior personalizable, Dock flotante con magnificación por resortes, Dynamic Island, Centro de Control flotante, widgets compactos de escritorio (incluyendo **Reloj de 60 marcas** y **Tiempo** sin API key) y protectores de pantalla nativos en Wayland.

- **100 % en español**
- **Cero telemetría** y sin cuentas ni claves API obligatorias
- **Ciclo `enable()` / `disable()` limpio y reversible**, sin archivos fuera de `~/.local` y con restauración automática de `ubuntu-dock@ubuntu.com` y `Main.panel`
- **UUID oficial**: `winos-linux@marcecdz91-a11y.github.io`

---

## Galería

### Escritorio completo (barra superior, Dock flotante y widgets)
![Escritorio WinOs-linux con barra superior, Dock flotante y widgets](docs/screenshots/escritorio.png)

### Dynamic Island (MPRIS2, volumen y estados transitorios)
![Dynamic Island expandida Liquid Glass](docs/screenshots/dynamic-island.png)

### Centro de Control flotante
![Centro de Control flotante en cápsulas Liquid Glass](docs/screenshots/centro-de-control.png)

### Protector de pantalla nativo Wayland
![Protector de pantalla Wayland estilo Deriva con reloj y fecha](docs/screenshots/protector-de-pantalla.png)

### Preferencias GTK4 / Libadwaita
![Ventana de preferencias GTK4 y Libadwaita de WinOs-linux](docs/screenshots/preferencias.png)

---

## Características incluidas en v1.0.0

- **Motor Liquid Glass**: modos **Transparente (Clear)** y **Predeterminado**, desenfoque en vivo (`Shell.BlurEffect`) con respaldo estable en sistemas sin aceleración 3D, recorte exacto SDF de esquinas redondeadas y borde especular direccional (`GlassRim`) dibujado en Cairo.
- **Barra superior WinOs**: altura de `30 px`, logotipo izquierdo con nombre de app activa y menú *Liquid Glass* completo, menú contextual de clic derecho con **8 categorías de íconos** sincronizadas en vivo con Preferencias y popover de **Calendario compacto Liquid Glass** al pulsar la fecha y hora.
- **Dock flotante**: cápsula centrada con magnificación `cos²` por resortes amortiguados, favoritos + aplicaciones abiertas sin duplicados, indicador de aplicación activa, botón **Inicio** (con clic derecho para abrir la cuadrícula de GNOME), **Papelera** separada, modos de ocultación y ocultación reversible de **Ubuntu Dock**.
- **Dynamic Island**: píldora superior compacta y panel expandido con control multimedia **MPRIS2**, avisos de energía/batería, volumen y portapapeles.
- **Centro de Control flotante**: cápsulas individuales sin caja envolvente en cuadrícula de 2 columnas (Red/Wi-Fi, Bluetooth, Modo oscuro, Modo avión, No molestar, Luz nocturna, Ahorro de batería, Ajustes del sistema), deslizadores de Sonido y Brillo, tarjeta multimedia opcional y modo **Editar controles**.
- **Widgets compactos de escritorio**: capa de escritorio bajo las ventanas normales (`1×1`, `2×1` y `2×2`) con modo **Editar widgets** (arrastre con ajuste a cuadrícula, cambio de tamaño y galería):
  - **Reloj estilo Apple de 60 marcas** en Cairo sobre perímetro redondeado uniforme (12/24 h).
  - **Tiempo (Open-Meteo)**: servicio asíncrono sobre `Soup 3.0`, sin API key ni telemetría, caché local, pronóstico horario/diario y sincronización con el ícono **Clima** de la barra superior.
  - **Calendario compacto**, **Monitor de sistema y batería** (CPU, RAM y batería locales), **Nota rápida local** y **Multimedia**.
- **Protectores de pantalla Wayland**: cobertura multimonitor, ocultación de cursor, salida por movimiento (`> 12 px`) o teclado, activación opcional por inactividad (`Meta.IdleMonitor`), pausa en pantalla completa, bloqueo opcional al salir y 5 estilos fluidos en Cairo/Clutter (**Deriva**, **Arabesco**, **Reloj**, **En reposo / StandBy** y **Fondo de pantalla / Imagen local**).

---

## Requisitos

| Componente | Versión verificada |
| --- | --- |
| **GNOME Shell** | `50` (`50.1` en Ubuntu Wayland) |
| **Sesión gráfica** | Wayland |
| **GJS / GTK4 / Libadwaita** | GJS `1.88+`, GTK `4.22+`, Libadwaita `1.9+` |
| **Herramientas (solo instalación desde código)** | `glib-compile-schemas` |

---

## Instalación

### Opción 1: desde el paquete `.zip` de lanzamiento (recomendada)

Descarga `winos-linux@marcecdz91-a11y.github.io-v1.0.0.zip` y ejecuta:

```bash
gnome-extensions install --force winos-linux@marcecdz91-a11y.github.io-v1.0.0.zip
```

> **Primera instalación en Wayland**: GNOME Shell descubre extensiones recién instaladas al iniciar sesión. Cierra sesión y vuelve a entrar en Ubuntu; después actívala y abre sus preferencias:

```bash
gnome-extensions enable winos-linux@marcecdz91-a11y.github.io
gnome-extensions prefs winos-linux@marcecdz91-a11y.github.io
```

*(En máquinas virtuales sin aceleración 3D, si GTK4 presenta problemas con EGL/Zink al abrir Preferencias, ejecuta `GSK_RENDERER=cairo gnome-extensions prefs winos-linux@marcecdz91-a11y.github.io`.)*

### Opción 2: desde el código fuente (`install.sh`)

```bash
git clone https://github.com/marcecdz91-a11y/WinOs-linux.git
cd WinOs-linux
./scripts/install.sh --enable
```

`scripts/install.sh` instala exclusivamente en `~/.local/share/gnome-shell/extensions/winos-linux@marcecdz91-a11y.github.io/` y compila el esquema con `glib-compile-schemas --strict`.

---

## Atajos de teclado

| Atajo | Acción |
| --- | --- |
| `Super + Alt + A` | Abrir o cerrar el menú Inicio del Dock |
| `Super + Alt + I` | Expandir o contraer Dynamic Island |
| `Super + Alt + C` | Abrir o cerrar el Centro de Control flotante |
| `Super + Alt + S` | Iniciar vista previa del protector de pantalla |
| `Escape` | Cerrar el panel abierto, salir del modo edición de widgets o cerrar el protector |

---

## Desinstalación limpia

Para desactivar y eliminar la extensión restaurando automáticamente la barra superior original y **Ubuntu Dock**:

```bash
./scripts/uninstall.sh
```

Si deseas restablecer también todas las claves guardadas en `dconf` (`/org/gnome/shell/extensions/winos-linux/`):

```bash
./scripts/uninstall.sh --reset-settings
```

También puedes desactivarla temporalmente en cualquier momento sin perder tu configuración:

```bash
gnome-extensions disable winos-linux@marcecdz91-a11y.github.io
```

---

## Desarrollo y actualizaciones futuras

### Estructura del repositorio
- `extension.js` y `prefs.js`: puntos de entrada ESM de la extensión y ventana de preferencias GTK4/Libadwaita.
- `src/core/`: tokens, resortes, motor Liquid Glass, MPRIS2, servicio de clima Open-Meteo y catálogos compartidos.
- `src/modules/`: barra superior, calendario compacto, Dock, coexistencia con Ubuntu Dock, Dynamic Island, Centro de Control, widgets y protectores de pantalla.
- `schemas/`: esquema GSettings (`org.gnome.shell.extensions.winos-linux.gschema.xml`).
- `scripts/`:
  - `scripts/dev-sync.ps1`: sincronización de desarrollo por SSH (compatible con Windows PowerShell 5.1).
  - `scripts/package.ps1`: empaquetado de distribución en `dist/<uuid>-v<version>.zip` con rutas POSIX y esquema compilado estricto.
  - `scripts/install.sh` y `scripts/uninstall.sh`: instalación y desinstalación local en `~/.local`.

### Generar un nuevo paquete `.zip`
1. Actualiza `"version-name"` en `metadata.json` y documenta los cambios en `CHANGELOG.md`.
2. Ejecuta desde Windows PowerShell 5.1:
   ```powershell
   .\scripts\package.ps1
   ```
3. El paquete listo para distribuir se genera en `dist/winos-linux@marcecdz91-a11y.github.io-v<version>.zip` excluyendo `.git/`, `docs/`, `build/`, `AGENTS.md` y scripts de desarrollo.

### Validación aislada en GNOME Shell 50
Puedes validar el ciclo `enable()` / `disable()`, ausencia de `St-WARNING` y errores de GJS sin tocar tu sesión gráfica principal usando `dbus-run-session` junto con `gnome-shell --headless --no-x11 --mode=ubuntu`.

Consulta también:
- [CHANGELOG.md](CHANGELOG.md) — historial de cambios
- [ROADMAP.md](ROADMAP.md) — ideas abiertas para `v1.1+`
- [docs/design-reference.md](docs/design-reference.md) — tokens y medidas de referencia Liquid Glass
- [LICENSE](LICENSE) — licencia **GNU GPL v3.0**
