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

remove_from_disabled_extensions() {
    local target_uuid="$1"
    if ! command -v gsettings >/dev/null 2>&1; then
        return 0
    fi
    local current
    current="$(gsettings get org.gnome.shell disabled-extensions 2>/dev/null || true)"
    if [[ "${current}" != *"'${target_uuid}'"* ]]; then
        return 0
    fi
    local updated=""
    if command -v python3 >/dev/null 2>&1; then
        updated="$(python3 -c '
import ast, sys
raw = sys.argv[1].strip()
target = sys.argv[2]
if raw.startswith("@as "):
    raw = raw[4:].strip()
items = ast.literal_eval(raw) if raw else []
filtered = [x for x in items if x != target]
print("[" + ", ".join(repr(x) for x in filtered) + "]")
' "${current}" "${target_uuid}" 2>/dev/null || true)"
    fi
    if [[ -n "${updated}" ]]; then
        gsettings set org.gnome.shell disabled-extensions "${updated}" 2>/dev/null || true
    fi
}

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions disable "${UUID}" >/dev/null 2>&1 || true

    # Respaldo: restaurar docks nativos gestionados por WinOs-linux y limpiar
    # cualquier entrada residual de ubuntu-dock@ubuntu.com en disabled-extensions.
    for dock_uuid in ubuntu-dock@ubuntu.com dash-to-dock@micxgx.gmail.com; do
        SHOULD_RESTORE=0
        if [[ "${MANAGED_DOCKS}" == *"${dock_uuid}"* ]]; then
            SHOULD_RESTORE=1
        elif [[ "${dock_uuid}" == "ubuntu-dock@ubuntu.com" ]] && [[ -d "/usr/share/gnome-shell/extensions/ubuntu-dock@ubuntu.com" ]]; then
            CURRENT_DISABLED="$(gsettings get org.gnome.shell disabled-extensions 2>/dev/null || true)"
            if [[ "${CURRENT_DISABLED}" == *"'ubuntu-dock@ubuntu.com'"* ]]; then
                SHOULD_RESTORE=1
            fi
        fi

        if [[ "${SHOULD_RESTORE}" -eq 1 ]]; then
            remove_from_disabled_extensions "${dock_uuid}"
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
