#!/usr/bin/env bash
set -euo pipefail

UUID="winos-linux@marcecdz91-a11y.github.io"
SCHEMA_FILE="org.gnome.shell.extensions.winos-linux.gschema.xml"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
EXTENSIONS_DIR="${HOME}/.local/share/gnome-shell/extensions"
INSTALL_DIR="${EXTENSIONS_DIR}/${UUID}"

ENABLE_AFTER_INSTALL=0
for arg in "$@"; do
    case "${arg}" in
        --enable)
            ENABLE_AFTER_INSTALL=1
            ;;
        -h|--help)
            cat <<'EOF'
Uso: ./scripts/install.sh [--enable]

Instala WinOs-linux únicamente dentro de ~/.local/share/gnome-shell/extensions/
y compila su esquema GSettings de forma estricta.

Opciones:
  --enable    Intenta habilitar la extensión con gnome-extensions tras instalarla.
  -h, --help  Muestra esta ayuda.
EOF
            exit 0
            ;;
        *)
            echo "Error: opción desconocida '${arg}'." >&2
            exit 1
            ;;
    esac
done

if ! command -v glib-compile-schemas >/dev/null 2>&1; then
    echo "Error: no se encontró 'glib-compile-schemas' en el sistema." >&2
    exit 1
fi

for required_file in metadata.json extension.js prefs.js stylesheet.css "schemas/${SCHEMA_FILE}"; do
    if [[ ! -f "${PROJECT_ROOT}/${required_file}" ]]; then
        echo "Error: falta el archivo obligatorio '${required_file}' en ${PROJECT_ROOT}." >&2
        exit 1
    fi
done

mkdir -p "${EXTENSIONS_DIR}"
rm -rf "${INSTALL_DIR}"
mkdir -p "${INSTALL_DIR}/schemas"

cp "${PROJECT_ROOT}/metadata.json" "${INSTALL_DIR}/"
cp "${PROJECT_ROOT}/extension.js" "${INSTALL_DIR}/"
cp "${PROJECT_ROOT}/prefs.js" "${INSTALL_DIR}/"
cp "${PROJECT_ROOT}/stylesheet.css" "${INSTALL_DIR}/"
cp "${PROJECT_ROOT}/schemas/${SCHEMA_FILE}" "${INSTALL_DIR}/schemas/"

for optional_dir in src locale icons assets; do
    if [[ -d "${PROJECT_ROOT}/${optional_dir}" ]]; then
        cp -R "${PROJECT_ROOT}/${optional_dir}" "${INSTALL_DIR}/"
    fi
done

glib-compile-schemas --strict "${INSTALL_DIR}/schemas"

echo "WinOs-linux instalada correctamente en: ${INSTALL_DIR}"

if [[ "${ENABLE_AFTER_INSTALL}" -eq 1 ]]; then
    if command -v gnome-extensions >/dev/null 2>&1; then
        gnome-extensions enable "${UUID}"
        echo "Extensión habilitada: ${UUID}"
    else
        echo "Aviso: 'gnome-extensions' no está disponible; habilita la extensión manualmente." >&2
    fi
else
    echo "Para habilitarla ejecuta: gnome-extensions enable ${UUID}"
    echo "Para abrir preferencias: gnome-extensions prefs ${UUID}"
fi
