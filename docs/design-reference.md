# Referencia de diseño de WinOs (extraída de `..\WinOs` en solo lectura)

Este documento consolida los tokens, medidas, opacidades, radios, física de movimiento y textos reales del proyecto de referencia **WinOs** (`C:\Users\marce\Documents\Proyectos antigravity\WinOs`, inspeccionado en modo estrictamente solo lectura) para mantener paridad visual y funcional en **WinOs-linux** a partir de la Fase 1.

Todas las medidas están expresadas en **unidades lógicas a 96 DPI (px)** salvo donde se indique expresamente la escala de diseño de Dynamic Island (`1.25×` / 120 DPI).

---

## 1. Tokens globales, tipografía y acentos
Fuentes de referencia: `mac-dock/Tokens.cs`, `mac-dock/Typography.cs`, `mac-dock/Styles.cs`, `mac-dock/IslandLook.cs`.

### 1.1 Radios y espaciado base
| Token | Valor (96 DPI) | Uso principal |
| :--- | :--- | :--- |
| `RadiusSm` | `8 px` | Tooltips del Dock, ventana de Ajustes |
| `RadiusMd` | `14 px` | Resaltado de arrastre y tiles de carpetas en Dock |
| `RadiusLg` | `22 px` | Contenedores grandes |
| `Space1` | `4 px` | Separación mínima |
| `Space2` | `8 px` | Separación entre iconos del Dock, padding vertical y margen inferior |
| `Space3` | `12 px` | Padding horizontal del Dock, hueco entre tarjetas de Centro de Control |
| `Space4` | `14 px` | Separación extra entre secciones del Dock y gap entre widgets de escritorio |
| `Space5` | `20 px` | Margen exterior de paneles (`Gutter`) |

### 1.2 Tiempos, curvas y tipografía
- **Duraciones fijas**: `Fast = 120 ms`, `Normal = 220 ms`, `Slow = 380 ms`.
- **Apertura / cierre de ventanas emergentes**: `PopOpenMs = 220 ms`, `PopCloseMs = 180 ms`, escala inicial `PopFrom = 0.95`, curva cúbica `ease-out` (`1 - (1 - t)^3`).
- **Reducir animaciones (`Motion.Reduced`)**: multiplica duraciones y rebotes por `0`.
- **Tipografía**: `Inter` (y `Inter Display` para números grandes / display; licencia SIL OFL). Pesos: `Regular`, `Medium`, `Semibold`, `Bold`. Números tabulares en reloj de barra y métricas.

### 1.3 Paleta de acentos y estilos
- **Estilos de widgets (`Styles.WidgetNames`)**: `Predeterminado` (`default`) y `Transparente` (`clear`, **por defecto** para Liquid Glass).
- **Estilos de iconos (`Styles.IconNames`)**: `Predeterminado`, `Oscuro`, `Transparente`, `Teñido`.
- **Acentos del sistema y etiquetas**:
  | Nombre | Hex | RGB | Uso típico |
  | :--- | :--- | :--- | :--- |
  | Azul (`Accent` / `Blue`) | `#0A84FF` | `rgb(10, 132, 255)` | Acento principal, botones primarios, ubicación |
  | Verde (`Positive` / `Green`) | `#30D158` | `rgb(48, 209, 88)` | Batería saludable, switches activos, cámara |
  | Rojo (`Badge` / `Red`) | `#FF453A` | `rgb(255, 69, 58)` | Insignias no leídas, batería baja, cabecera/día actual del calendario |
  | Naranja (`Orange`) | `#FF9F0A` | `rgb(255, 159, 10)` | Segundero analógico, temporizador, micrófono, alerta >80 % |
  | Amarillo (`Yellow`) | `#FFD60A` | `rgb(255, 214, 10)` | Tinte / estado secundario |
  | Morado (`Purple`) | `#BF5AF2` | `rgb(191, 90, 242)` | Concentración / dictado activo |
  | Rosa | `#FF375F` | `rgb(255, 55, 95)` | Tinte opcional |
  | Turquesa | `#40C8E0` | `rgb(64, 200, 224)` | Tinte de tarjeta en Dynamic Island |
  | Grafito | `#98989D` | `rgb(152, 152, 157)` | Tinte neutro |

---

## 2. Paleta Liquid Glass, blur, opacidades y borde especular
Fuentes de referencia: `mac-dock/BlurStyle.cs`, `mac-dock/LiveBlur.cs`, `mac-dock/GlassRim.cs`, `mac-dock/Panels.cs`, `mac-dock/DeskStyle.cs`, `mac-dock/IslandGlass.cs`, `mac-dock/SetGlass.cs`.

### 2.1 Modos de desenfoque (`BlurStyle.cs` y `Panels.cs`)
- **Desenfoque en vivo (`native`, por defecto)**: backdrop blur del compositor en tiempo real recortado a la forma redondeada exacta de cada cápsula/tarjeta.
- **Cristal personalizado (`custom`, fallback)**: captura desenfocada con factor divisor `20` (paso intermedio `/8` + reescalado bicúbico) más acabado acrílico: refuerzo de saturación `1.25×` y grano de ruido sutil `±3/255` (`~1 %`).

### 2.2 Borde especular Liquid Glass (`GlassRim.cs`)
Borde direccional medido sobre capturas de iOS 26 / macOS Tahoe (`glass-rim = true` por defecto; intensidad reducida `Soft = 0.35` en menús y Dynamic Island abierta):
- **Distribución angular** (grados desde la vertical superior/inferior: `0°, 30°, 60°, 90°`):
  - Modo oscuro (`DarkTurn`): `1.00 → 0.40 → 0.16 → 0.00` (brillante arriba y abajo, desaparece en los laterales).
  - Modo claro (`LightTurn`): `1.00 → 0.50 → 0.17 → 0.04`, acompañado de una línea exterior oscura en laterales (`LightLine`: `0.19 → 0.13 → 0.50 → 0.66`).
- **Caída hacia el interior**:
  - Oscuro: pico `0.65` en el borde interior, decae a `0.00` en `~5.3 px` lógicos (`18 / 3.42`).
  - Claro: pico `0.97` en el borde interior, decae a `0.00` en `~9.6 px` lógicos (`30 / 3.14`).
- **Equivalente práctico en GNOME Shell (`St` CSS)**: simular con `border: 1px solid` suave más `box-shadow` interior superior/inferior sutil y mayor luminosidad en el borde superior.

### 2.3 Tabla de tintes y opacidades por superficie
| Superficie | Con blur — Modo Transparente (`Clear`, defecto) | Con blur — Modo Predeterminado | Sin blur (sólido / fallback) | Borde / detalle |
| :--- | :--- | :--- | :--- | :--- |
| **Barra superior** | Degradado vertical `rgba(40, 48, 62, 0.39)` → `rgba(40, 48, 62, 0.31)` | Igual (`alpha 100 → 80`) | Igual | Línea inferior `1 px` `rgba(255, 255, 255, 0.094)` |
| **Dock flotante** | Base `rgba(40, 48, 62, 0.22)` (`56/255`) + brillo vertical blanco `0.15 → 0.03` | Igual | Base `rgba(40, 48, 62, 0.27)` (`70/255`) + brillo | `GlassRim` oscuro o borde `rgba(255,255,255, 0.38 → 0.11)` |
| **Dynamic Island (cerrada)** | Negro sólido `#000000` (`alpha 1.00`) | `#000000` (`alpha 1.00`) | `#000000` (`alpha 1.00`) | Sombra exterior suave al abrirse |
| **Dynamic Island (abierta)** | Base `#000000` con `alpha 72/255 (0.28)` | Base `#000000` con `alpha 176/255 (0.69)` | `#000000` (`alpha 1.00`) | `GlassRim` con `Soft = 0.35` o `PanelRim = rgba(255,255,255,0.15)` |
| **Widgets escritorio (oscuro)** | Base `#000000` `alpha 34/255 (0.13)` (`120/255` al animar) | Base `#000000` `alpha 176/255 (0.69)` + gradiente `CardTop → CardBottom` | `#000000` (`alpha 1.00`) | `GlassRim` o `1 px` `rgba(255,255,255, 0.063)` |
| **Widgets escritorio (claro)** | — (usa oscuro transparente en `Clear`) | `rgba(245, 246, 250, 0.86)` + gradiente blanco `0.28 → 0.08` | `#F5F6FA` (`alpha 1.00`) | `GlassRim` claro + hairline `rgba(0,0,0, 0.10..0.16)` |
| **Centro de Control (oscuro)** | `rgba(0, 0, 0, 0.14)` (`36/255`) | `rgba(30, 30, 34, 0.38)` (`96/255`) | `rgba(36, 36, 40, 0.92)` (`235/255`) | `GlassRim` o `1 px` `rgba(255,255,255, 0.18)` |
| **Centro de Control (claro)** | `rgba(246, 246, 249, 0.34)` (`86/255`) | `rgba(246, 246, 249, 0.59)` (`150/255`) | `rgba(242, 242, 246, 0.93)` (`238/255`) | `GlassRim` claro |
| **Launchpad / Todas las apps** | `rgba(36, 38, 48, 0.38)` (`96/255`) | Igual | `rgba(30, 32, 40, 0.92)` (`235/255`) | `GlassRim` o `rgba(255,255,255, 0.18)` |
| **Ajustes (`SettingsForm`)** | Opacidad ventana `0.86` (oscuro) / `0.90` (claro) | Igual | `1.00` | Radio `8 px` |

---

## 3. Barra superior (`TopBar.cs`)
- **Altura**: `BaseHeight = 30 px`; `BarHeight = BaseHeight + 2 * PadY` (`PadY ∈ [-2, +7]`, default `0`; `PadX ∈ [-4, +10]`, default `0`).
- **Colores de primer plano**: texto principal `rgba(255, 255, 255, 0.94)` (`240/255`), texto secundario `rgba(255, 255, 255, 0.75)` (`190/255`).
- **Tipografía**: menús `9.25 pt Medium`, app activa `9.25 pt Semibold`, porcentaje de batería `8.5 pt Medium`, contador de badge `6.5 pt Semibold`.
- **Bloque izquierdo**:
  - Inicio en `x = 10 + PadX`.
  - Logo (`14 px` dentro de caja `18 + PadX`), nombre de app activa (`Escritorio` si no hay ventana), y menús `Archivo`, `Edición`, `Ver`, `Ventana`, `Ayuda`.
  - Cada título añade `18 + PadX` de ancho (`9 px` de aire por lado) y `2 px` de separación entre títulos.
  - Cápsula hover/activo: `height = BarHeight - 7`, `y = 3`, `border-radius = 6 px`, relleno `rgba(255, 255, 255, 0.18)` (`46/255`).
- **Bloque derecho** (trazado de derecha a izquierda desde `Width - 14 - PadX`):
  - Separación base entre elementos: `11–12 px` (`+ bar-spacing` configurable `0..40 px`).
  - Tamaños de iconos: avatar `18×18 px`, campana `15 px` (badge rojo `#FF453A` de `10×10 px`), Centro de Control `16 px`, lupa `14 px`, batería `26 px` (porcentaje a la izquierda separado `5 px`), Wi-Fi `18 px`, volumen `18 px`, Bluetooth `12 px`, iconos de bandeja `16×16 px` con paso `26 px`.
  - Métricas opcionales (CPU/RAM): alerta naranja sobre `80 %` y roja sobre `90 %`.
- **Menús desplegables (`MenuPopup`)**: ancho mínimo `210 px`, `ItemHeight = 24 px`, `SepHeight = 9 px`, `PadX = 14 px`, `PadY = 6 px`, `Radius = 10 px`, fuente `9.75 pt`, hover con margen lateral `6 px` y radio `5 px`.
- **Centro de Control (`CcLayout.cs`, `Panels.cs`)**: cuadrícula de 4 columnas, `Unit = 64 px`, `Gap = 12 px` (`Width = 292 px`), `CardRadius = 26 px` (tiles `2×1` en cápsula de radio `32 px`), paneles estándar `Radius = 18 px`, `PadX = 16 px`, `PadY = 12 px`, `Gutter = 20 px`.

---

## 4. Dock flotante (`MacDock.cs`)
- **Tamaño de iconos**: `BaseSize = 48 px` por defecto (rango configurable `28..88 px`).
- **Magnificación**: `MaxScale = 1.75` por defecto (rango `1.0..2.2`).
  - Radio de influencia: `2.2 × BaseSize` alrededor del puntero X suavizado (`SmoothTau = 0.014 s`).
  - Perfil de escala: `scale(t) = 1 + (MaxScale - 1) * cos²(t * π / 2)` para `t = dist / (2.2 * BaseSize) < 1`.
  - Resorte de magnificación: `ω = 26`, `ζ = 0.9` (rápido, sin rebote).
- **Geometría de la cápsula**:
  - `PadX = 12 px`, `PadY = 8 px`, `Gap = 8 px` entre iconos, `GroupGap = 14 px` adicionales antes de una nueva sección (`---`), `BottomMargin = 8 px`.
  - **Altura de la cápsula**: `PillHeight = BaseSize + 2 * PadY` → **`64 px`** con iconos de `48 px`.
  - **Radio de esquinas**: `PillRadius = max(10, PillHeight / 4)` → **`16 px`** con iconos de `48 px`.
  - **Separador vertical**: línea `1 px`, color `rgba(255, 255, 255, 0.35)` (`90/255`), inset vertical `14 px` desde arriba y abajo de la cápsula.
  - **Indicador de aplicación activa**: punto circular `4 × 4 px`, color `rgba(255, 255, 255, 0.86)` (`220/255`), centrado horizontalmente bajo el icono a `6 px` del borde inferior (`pillRect.Bottom - 6`).
  - **Tooltip flotante**: fondo `rgba(28, 28, 32, 0.75)` (`190/255`), altura `24 px`, padding horizontal `10 px` por lado (`+20 px`), radio `8 px`, flecha inferior `12 × 6 px`, separación `12 px` sobre el icono, texto blanco `9.5 pt Medium`.
- **Comportamiento y animaciones**:
  - Reordenación al arrastrar: `DragScale = 1.15`, `HoldMs = 380 ms`, deslizamiento de huecos `ω = 30, ζ = 0.85`.
  - Rebote de lanzamiento: `Gravity = 2600 px/s²`, `Restitution = 0.55`, velocidad inicial `322 px/s` (`~20 px` de salto).
  - Ocultación inteligente: resorte `ω = 22, ζ = 1.0`, desplazamiento `PillHeight + BottomMargin + 14 px`, activación en los últimos `3 px` inferiores tras `150 ms`, gracia al salir `400 ms`.

---

## 5. Dynamic Island (`Island.cs`, `IslandTheme.cs`, `IslandDpi.cs`, `IslandExtras.cs`)
- **Escala de diseño**: diseñada en unidades a `DesignDs = 1.25` (120 DPI), con escala de usuario `island-size` (`80..150 %`, defecto `100 %`) y escala de tarjetas (`small = 0.85`, `medium = 1.0`, `large = 1.12`).
- **Estados y dimensiones (en unidades de diseño)**:
  | Estado | Ancho (`targetW`) | Alto (`targetH`) | Duración / comportamiento |
  | :--- | :--- | :--- | :--- |
  | **Reposo (`Idle`)** | `20` (punto circular) o `CompactW` (clima / ecualizador / timer) | `IdleH = BaseHeight - 10 = 20` | Centrada verticalmente en la barra superior (`TopY = 0 + IdleYOff`) |
  | **Panel expandido (`Panel`)** | `420` | Dinámico: `HeaderH (~80) + bloques + TabH (59) + Cards (96*Ds = 120) + 14` | Abre al pasar el puntero; cierra `0.3 s` tras salir |
  | **Notificación (`Notif`)** | `440` | Dinámico según líneas | `5.5 s` visible; deslizable para descartar |
  | **Energía (`Power`)** | `280` | `48` | `3 s` (cargando), `4 s` (batería ≤20 %), `6 s` (≤10 %) |
  | **Portapapeles (`Copy`)** | `340` | `48` | Aviso compacto al copiar |
- **Radios y espaciado concéntrico (`IslandTheme.cs`)**:
  - `PanelRadius = 34` (al estar baja usa `min(height / 2, 34)` para cápsula perfecta).
  - `CardInset = 16` (margen lateral, inferior y separación entre tarjetas).
  - `CardRadius = PanelRadius - CardInset = 18` (esquinas concéntricas respecto al panel).
  - `PopInset = 16`, `PopWell = 32`, `PopGap = 10`, `PopLineGap = 8`, `GlyphStroke = 1.8 px`.
- **Elevación de superficies internas (blanco sobre negro)**:
  - `PillFill`: `rgba(255,255,255, 0.13)` (`33/255`), `PillActive`: `0.20` (`52/255`).
  - `CardTop → CardBottom`: `0.04 → 0.024` (`10 → 6`) en modo `Clear`; `0.13 → 0.11` (`33 → 28`) en `Default`.
  - `Row`: `0.03` (`8/255`) en `Clear`; `0.08` (`20/255`) en `Default`.
  - `Button`: `0.17` (`44/255`), `Rim`: `0.063` (`16/255`), `PanelRim`: `0.15` (`38/255`).
  - Texto: primario `#FFFFFF`, secundario `0.84` (`215/255`) en `Clear` o `0.59` (`150/255`) en `Default`, terciario `0.35` (`90/255`).
- **Física de resortes (críticamente amortiguados, `ζ = 1.0`, sin rebote)**:
  - `OpenSpring = 22`, `PageSpring = 19`, `ListSpring = 20`, `FadeIn = 18`, `FadeOut = 26`.

---

## 6. Widgets compactos de escritorio (`DesktopWidgets.cs`, `DesktopWidgetsDraw.cs`, `DeskStyle.cs`)
- **Tamaños de cuadrícula (96 DPI)**:
  | Tamaño | Código | Dimensiones | Relación |
  | :--- | :--- | :--- | :--- |
  | Pequeño (`1×1`) | `Size = 0` | `136 × 136 px` | `Small × Small` |
  | Mediano (`2×1`) | `Size = 1` | `286 × 136 px` | `(2 * Small + Gap) × Small` |
  | Grande (`2×2`) | `Size = 2` | `286 × 286 px` | `Wide × Wide` |
- **Espaciado y ajuste**: `Gap = 14 px`, paso de rejilla `Step = (Small + Gap) / 2 = 75 px`.
- **Radios y relleno**:
  - Tarjeta: `Radius = 18 px` (`IslandTheme.CardRadius`).
  - Vista expandida / galería: `PanelRadius = 32 px`.
  - Relleno interior base: `Pad = 16 px`.
- **Tipografía y controles internos**:
  - `HeadSize = 13 px` (`Bold`, `y = 12`), `TitleSize = 17 px`, `TextSize = 13 px`, `SmallSize = 11 px`.
  - Botones compactos: altura `26 px`, radio `7 px`, relleno primario `#0A84FF` o neutro `rgba(255,255,255, 0.11)`.
  - Interruptores: pista `30 × 18 px` (radio `9 px`), perilla blanca radio `7.5 px`.
- **Conjunto inicial por defecto (`Seed`)**: Reloj digital (`1×1`), Calendario (`1×1`) y Clima (`2×1`).
- **Referencias rápidas de Calendario y Clima**:
  - **Calendario `1×1`**: nombre de mes en mayúsculas rojo `#FF453A` (`10.5 px Bold`, `y = 9`), iniciales en español `L M X J V S D` (semana empieza lunes), día actual en círculo rojo de radio `0.48 * min(cw, rh)`.
  - **Calendario `2×1`**: columna izquierda (`108 px`) con día de la semana rojo (`11.5 px`), número grande (`48 px Regular`) y mes/año (`11.5 px`); cuadrícula mensual a la derecha desde `x = 126`.
  - **Clima `2×1`**: ciudad (`13.5 px Bold`), temperatura (`34 px Regular`), icono y `Máx/Mín` a la derecha, banda inferior de 6 franjas horarias (`Ahora` + 5 horas).

---

## 7. Reloj estilo Apple de 60 marcas (`DesktopWidgetsDraw.cs`)
Implementación de referencia: `PerimeterPoint`, `DrawClockTicks`, `DrawTallTime` y `Digital` en `mac-dock/DesktopWidgetsDraw.cs`.

### 7.1 Geometría de las 60 marcas perimetrales
1. Se define un rectángulo redondeado interior metido `inset` hacia adentro de la tarjeta:
   - `tx = r.X + inset`, `ty = r.Y + inset`, `tw = r.Width - 2 * inset`, `th = r.Height - 2 * inset`.
   - Radio interior acotado: `rc = clamp(rcBase, 4, min(tw, th) * 0.45)`.
2. Se calcula el **perímetro exacto** del rectángulo redondeado:
   - Segmentos rectos: `lh = max(0, tw - 2 * rc)`, `lv = max(0, th - 2 * rc)`.
   - Longitud de cada arco de esquina (90°): `la = (π / 2) * rc`.
   - Perímetro total: `P = 2 * lh + 2 * lv + 2 * π * rc`.
3. Se recorren las **60 marcas (`i = 0..59`)** a **longitud de arco exacta** `dist = i * P / 60`, comenzando en **las 12 en punto** (`x = tx + tw / 2, y = ty`) y avanzando en sentido horario:
   - Mitad derecha superior (`lh / 2`, normal `(0, +1)`).
   - Esquina superior derecha (`la`, ángulo `-π/2 → 0`, normal radial `(-cos a, -sin a)`).
   - Lado derecho (`lv`, normal `(-1, 0)`).
   - Esquina inferior derecha (`la`, ángulo `0 → π/2`, normal `(-cos a, -sin a)`).
   - Lado inferior (`lh`, normal `(0, -1)`).
   - Esquina inferior izquierda (`la`, ángulo `π/2 → π`, normal `(-cos a, -sin a)`).
   - Lado izquierdo (`lv`, normal `(+1, 0)`).
   - Esquina superior izquierda (`la`, ángulo `π → 3π/2`, normal `(-cos a, -sin a)`).
   - Mitad izquierda superior (`lh / 2`, normal `(0, +1)`).
4. Cada marca es un segmento recto de extremos redondeados (`LineCap.Round`) desde `(px, py)` hasta `(px + nx * tickLen, py + ny * tickLen)`.
5. **Progreso de segundos**:
   - Marca activa si `i <= now.Second` (`activeTick`).
   - Marca inactiva si `i > now.Second` (`inactiveTick`).
   - Se redibuja una vez por segundo (`Signature` incluye `HHmmss`).

### 7.2 Medidas exactas de marcas y tipografía
| Parámetro | Pequeño (`136×136`) | Mediano (`286×136`) | Grande (`286×286`) |
| :--- | :--- | :--- | :--- |
| `inset` | `8.5 px` | `8.5 px` | `13.0 px` |
| Radio contorno `rc` | `14.5 px` | `14.5 px` | `22.0 px` |
| Longitud de marca `tickLen` | `6.8 px` | `6.8 px` | `11.0 px` |
| Grosor de marca `stroke` | `1.72 px` | `1.72 px` | `2.35 px` |
| Padding interno texto (`innerPad`) | `20 px` | `24 px` | `30 px` |
| Fuente hora (24h) | `44 px Bold` | `56 px Bold` | `88 px Bold` |
| Fuente hora (12h) | `39 px Bold` + `AM/PM 11.5 px` | `56 px Bold` + `AM/PM · fecha 12 px` | `88 px Bold` + `AM/PM 16 px` |
| Condensación horizontal `scaleX` | `0.80` (mín. dinámico `0.64`) | `0.82` (mín. `0.64`) | `0.80` (mín. `0.64`) |
| Caja vertical de hora | `y+22, h-44` (24h) / `y+26, h=56` (12h) | `y+22, h=62` | `y+64, h=102` |
| Subtítulo (AM/PM o fecha larga) | `y+83, h=16` (solo 12h) | `y+87, h=18` (`12 px Bold`) | `y+168` (12h) / `y+182` o `y+198` (`14.5 px Bold`) |

### 7.3 Ajuste óptico de los dígitos (`DrawTallTime`) y paleta del reloj
- **Ajuste óptico de `:`**: los dígitos se pintan en `y + 0.03 * px`, mientras que el separador `:` se eleva **`-0.055 * px`** para quedar centrado ópticamente entre números altos.
- **Colores de marcas y dígitos**:
  - **Modo oscuro (`Clear`)**: marca activa `rgba(255, 255, 255, 0.97)` (`248`), inactiva `rgba(255, 255, 255, 0.29)` (`74`), hora `rgba(255, 255, 255, 0.99)` (`252`), subtítulo `rgba(255, 255, 255, 0.80)` (`205`).
  - **Modo oscuro (`Default`)**: marca activa `0.95` (`242`), inactiva `0.27` (`68`), hora `0.99` (`252`), subtítulo `0.61` (`155`).
  - **Modo claro (`GlassLight`, no-Clear)**: marca activa `rgba(22, 22, 26, 0.92)` (`234`), inactiva `rgba(22, 22, 26, 0.27)` (`68`), hora `rgba(20, 20, 24, 0.96)` (`245`), subtítulo `rgba(22, 22, 26, 0.58)` (`148`).

### 7.4 Reloj analógico clásico (`Analog` / `Face`)
- Fondo de esfera circular `rgba(255, 255, 255, 0.16)` (`40/255`), radio `w/2 - 11 px` (`1×1`) o `w/2 - 14 px` (`2×2`).
- 60 marcas radiales a `rad - 4`: horarias (`i % 5 == 0`) longitud `0.075 * rad`, grosor `1.8 px`; minutos `0.035 * rad`, grosor `0.8 px`. Números `1..12` al `0.77 * rad`, tamaño `0.17 * rad Bold`.
- Manecillas redondeadas con cola trasera `-0.1 * len`:
  - Hora: longitud `0.50 * rad`, grosor `0.065 * rad` (blanco).
  - Minuto: longitud `0.78 * rad`, grosor `0.045 * rad` (blanco).
  - Segundo: longitud `0.84 * rad`, grosor `max(1, 0.018 * rad)` (naranja `#FF9F0A`) + pivote central naranja `0.04 * rad`.
