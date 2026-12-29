# AGENTS.md — Normas y entorno de WinOs-linux

## 1. Propósito del proyecto
**WinOs-linux** es una extensión todo-en-uno de GNOME Shell escrita en **ES Modules (ESM)** con ventana de preferencias en **GTK4 / Libadwaita (`prefs.js`)**, inspirada visualmente en WinOs:
- Estética **Liquid Glass** translúcida.
- Barra superior refinada, Dock flotante, Dynamic Island y widgets compactos.
- Interfaz completamente en **español**.
- **Cero telemetría** y cero peticiones de red innecesarias.
- Ciclo **`enable()` / `disable()` limpio y reversible**, sin dejar archivos residuales fuera de `~/.local`.

## 2. Identificadores oficiales
- **UUID de la extensión**: `winos-linux@marcecdz91-a11y.github.io`
- **Esquema GSettings**: `org.gnome.shell.extensions.winos-linux`
- **Ruta GSettings**: `/org/gnome/shell/extensions/winos-linux/`
- **Ruta de instalación en Linux**: `~/.local/share/gnome-shell/extensions/winos-linux@marcecdz91-a11y.github.io/`

## 3. Entorno real verificado
- **Host de desarrollo**: Windows con **Windows PowerShell 5.1** en `C:\Users\marce\Documents\Proyectos antigravity\WinOs-linux` (repositorio `git` inicializado).
- **VM de pruebas (Oracle VirtualBox)**:
  - Nombre de la VM: `WinOs-linux`
  - UUID de la VM: `6dc9bca6-fcde-4899-944c-1472caf4e8ad`
  - Instantánea limpia base: `Base-Limpia` (`aa793011-f853-4570-8bb3-bb0288f22cbe`)
- **Acceso SSH sin contraseña**: alias `winos-vm` (usuario `vmmarce`, sin `git` instalado en la VM).
- **Software verificado en Ubuntu (VM)**:
  - Locale: `es_ES.UTF-8`
  - GNOME Shell: `50.1` (`50.1-0ubuntu1.5`, Wayland, `--mode=ubuntu`)
  - Mutter: `50.1` (`libmutter-18-0` `50.1-0ubuntu2.6`)
  - GJS: `1.88.0`
  - GTK4: `4.22.4` (`libgtk-4-1` / `gir1.2-gtk-4.0` `4.22.4+ds-0ubuntu0.2`)
  - Libadwaita: `1.9.1` (`libadwaita-1-0` / `gir1.2-adw-1` `1.9.1-0ubuntu0.2`)
  - Herramientas: `/usr/bin/glib-compile-schemas`, `/usr/bin/msgfmt`
- **Flag de prueba aislada (`--devkit`)**:
  - GNOME Shell 50 usa `--devkit` (no existe `--nested`).
  - En la instantánea `Base-Limpia`, `gnome-shell --devkit` arranca el compositor Wayland aislado (`wayland-1`), pero falla al abrir la ventana visual porque falta `/usr/libexec/mutter-devkit`, provisto por el paquete opcional `mutter-dev-bin`.
  - **Política actual**: no instalar `mutter-dev-bin`; seguir validando con `gnome-shell --headless --no-x11`, reinicio de sesión cuando corresponda y capturas reales con `VBoxManage.exe`.

## 4. Referencia de diseño en modo solo lectura (paridad con WinOs Windows)
- **Carpeta de referencia**: `C:\Users\marce\Documents\Proyectos antigravity\WinOs` (`..\WinOs`).
- **Uso obligatorio**: consultar su código fuente (`mac-dock/*.cs`), colores, opacidades, radios, dimensiones, física de animaciones, textos en español y capturas (`docs/screenshots/`) para mantener paridad visual y funcional con la versión de Windows.
- **Restricción estricta de solo lectura**: **nunca modificar, crear ni borrar ningún archivo** dentro de `C:\Users\marce\Documents\Proyectos antigravity\WinOs`.
- **Resumen técnico local**: los tokens y medidas reales extraídos de `..\WinOs` se consolidan en `docs/design-reference.md` como base directa para la Fase 1 y posteriores.

## 5. Variables de sesión gráfica Wayland / D-Bus (obligatorias por SSH)
Al lanzar comandos gráficos o de D-Bus dentro de `winos-vm` desde SSH (como `gnome-extensions prefs`, `gnome-extensions enable/disable`, `gsettings`, etc.), inyectar siempre:

```bash
XDG_RUNTIME_DIR=/run/user/1000
WAYLAND_DISPLAY=wayland-0
DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
```

Notas verificadas en VirtualBox (Wayland sin aceleración 3D):
- Al instalar la extensión **por primera vez** en `~/.local/share/gnome-shell/extensions/`, una sesión Wayland ya iniciada de GNOME Shell 50 no descubre el directorio nuevo hasta cerrar y volver a iniciar sesión (no reiniciar `gnome-shell` a la fuerza porque GDM no tiene autologin habilitado).
- Para validar `enable()`/`disable()` y abrir `prefs.js` sin reiniciar la sesión principal ni requerir `mutter-dev-bin`, puede usarse `dbus-run-session` con `gnome-shell --headless --no-x11 --virtual-monitor 1280x800` y `/usr/bin/gjs -m /usr/share/gnome-shell/org.gnome.Shell.Extensions` apuntando a `WAYLAND_DISPLAY=wayland-0`.
- En esta VM sin aceleración 3D (`VMware: No 3D enabled`), GTK 4.22.4 puede fallar en Zink/EGL (`MESA: error: ZINK: failed to choose pdev`); exportar `GSK_RENDERER=cairo` garantiza el renderizado inmediato y limpio de las ventanas GTK4/Libadwaita.

Ejemplo para abrir preferencias desde SSH:

```bash
XDG_RUNTIME_DIR=/run/user/1000 WAYLAND_DISPLAY=wayland-0 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus GSK_RENDERER=cairo gnome-extensions prefs winos-linux@marcecdz91-a11y.github.io
```

## 6. Capturas reales desde Windows con VBoxManage
- Ruta principal del host (**respetar `vitualbox` sin la letra `r`**):
  ```powershell
  & "C:\Users\marce\Documents\vitualbox\VBoxManage.exe" controlvm "WinOs-linux" screenshotpng "build\scratch\<nombre>.png"
  ```
- Todo script que invoque `VBoxManage.exe` debe incluir **fallback dinámico** en este orden:
  1. `C:\Users\marce\Documents\vitualbox\VBoxManage.exe`
  2. `$env:VBOX_MSI_INSTALL_PATH\VBoxManage.exe`
  3. Registro de Windows (`HKLM:\SOFTWARE\Oracle\VirtualBox` y `HKLM:\SOFTWARE\WOW6432Node\Oracle\VirtualBox`, clave `InstallDir`)
  4. Directorio de procesos activos `VirtualBox` o `VirtualBoxVM`
  5. `VBoxManage.exe` en `PATH` o ruta estándar `C:\Program Files\Oracle\VirtualBox\VBoxManage.exe`

## 7. Normas de código y compatibilidad
1. **Codificación y saltos de línea**:
   - Todos los archivos para Linux (`*.js`, `*.css`, `*.json`, `*.xml`, `*.sh`, `AGENTS.md`, `.gitignore`) deben guardarse en **UTF-8 sin BOM** y con saltos de línea **LF (`\n`)** para evitar errores de `\r\n` en Ubuntu.
2. **PowerShell 5.1**:
   - `scripts/dev-sync.ps1` (y cualquier script `.ps1`) debe ser 100 % compatible con **Windows PowerShell 5.1**. Prohibidos operadores exclusivos de PowerShell 7+: `??`, `?.`, `&&`, `||`, operador ternario `? :`.
3. **GNOME Shell 50 ESM y reversibilidad**:
   - Usar `export default class ... extends Extension` en `extension.js` y `export default class ... extends ExtensionPreferences` en `prefs.js`.
   - En `disable()` desconectar todas las señales, cancelar temporizadores, destruir todos los actores/menús creados y poner en `null` las referencias (incluido `GSettings`).
   - En `stylesheet.css`, usar solo propiedades compatibles con el motor `St` de GNOME Shell (evitar `var(--...)` o `backdrop-filter` que generen advertencias en `journalctl`).
4. **Higiene del sistema**:
   - No escribir archivos fuera de `~/.local` en la VM (cualquier archivo temporal en `/tmp` durante la sincronización debe borrarse inmediatamente).
   - No introducir telemetría ni dependencias externas innecesarias.

## 8. Ciclo obligatorio de validación, logs, capturas y limpieza
Cada cambio relevante debe completar este ciclo antes de darse por terminado:
1. **Validación estática**: verificar UTF-8 sin BOM + LF, JSON válido, sintaxis Bash (`bash -n`), sintaxis PowerShell 5.1 (AST), sintaxis ESM con `gjs` y compilación estricta del esquema (`glib-compile-schemas --strict`).
2. **Sincronización e instalación**: ejecutar `scripts/dev-sync.ps1` (por SSH usando `tar`/`scp`, sin carpetas compartidas) para instalar en `~/.local/share/gnome-shell/extensions/winos-linux@marcecdz91-a11y.github.io/`.
3. **Revisión de logs**: consultar `journalctl --user` en `winos-vm` para confirmar ausencia de errores de GJS, esquema GSettings, CSS o carga de extensión.
4. **Prueba visual real y captura**: abrir la interfaz modificada (p. ej. `gnome-extensions prefs winos-linux@marcecdz91-a11y.github.io` o la sesión GNOME con las variables Wayland/D-Bus) y capturar pantalla con `VBoxManage.exe` en `build/scratch/<nombre>.png`.
5. **Inspección visual**: revisar la captura para comprobar legibilidad, distribución, traducciones al español y ausencia de fallos visuales.
6. **Limpieza obligatoria**: eliminar el contenido de `build/scratch/` al finalizar la verificación visual para mantener el árbol limpio.
