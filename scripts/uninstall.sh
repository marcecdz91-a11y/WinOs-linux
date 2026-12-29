#!/usr/bin/env bash
set -euo pipefail

UUID="winos-linux@marcecdz91-a11y.github.io"
SCHEMA_ID="org.gnome.shell.extensions.winos-linux"
SCHEMA_PATH="/org/gnome/shell/extensions/winos-linux/"
INSTALL_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

RESET_SETTINGS=0
for arg in "$@"; do
    case "${arg}" in
        --reset-settings)
            RESET_SETTINGS=1
            ;;
        -h|--help)
            cat <<'EOF'
Uso: ./scripts/uninstall.sh [--reset-settings]

Deshabilita y elimina WinOs-linux de ~/.local/share/gnome-shell/extensions/
restaurando Ubuntu Dock si fue ocultado temporalmente por la extensión,
sin tocar archivos del sistema.

Opciones:
  --reset-settings  Restablece también las claves en dconf del usuario.
  -h, --help        Muestra esta ayuda.
EOF
            exit 0
            ;;
        *)
            echo "Error: opción desconocida '${arg}'." >&2
            exit 1
            ;;
    esac
done

MANAGED_DOCKS=""
if [[ -d "${INSTALL_DIR}/schemas" ]] && command -v gsettings >/dev/null 2>&1; then
    MANAGED_DOCKS="$(gsettings --schemadir "${INSTALL_DIR}/schemas" get "${SCHEMA_ID}" managed-disabled-docks 2>/dev/null || true)"
fi

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions disable "${UUID}" >/dev/null 2>&1 || true

    # Respaldo: si algún dock nativo quedó marcado como ocultado por WinOs-linux, restaurarlo.
    for dock_uuid in ubuntu-dock@ubuntu.com dash-to-dock@micxgx.gmail.com; do
        if [[ "${MANAGED_DOCKS}" == *"${dock_uuid}"* ]]; then
            gnome-extensions enable "${dock_uuid}" >/dev/null 2>&1 || true
            echo "Dock nativo restaurado: ${dock_uuid}"
        fi
    done
fi

if [[ -d "${INSTALL_DIR}" ]]; then
    rm -rf "${INSTALL_DIR}"
    echo "Directorio eliminado: ${INSTALL_DIR}"
else
    echo "No había instalación previa en: ${INSTALL_DIR}"
fi

if [[ "${RESET_SETTINGS}" -eq 1 ]]; then
    if command -v dconf >/dev/null 2>&1; then
        dconf reset -f "${SCHEMA_PATH}"
        echo "Preferencias restablecidas en dconf: ${SCHEMA_PATH}"
    else
        echo "Aviso: 'dconf' no está disponible; no se pudieron restablecer las claves." >&2
    fi
fi

echo "Desinstalación limpia de WinOs-linux completada."
