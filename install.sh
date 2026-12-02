#!/usr/bin/env bash
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_NAME="agy-session-spotlight"
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_NAME}"
MODE="copy"

for arg in "$@"; do
  case "$arg" in
    --link) MODE="link" ;;
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

mkdir -p "$(dirname "${TARGET_DIR}")"

if [ -L "${TARGET_DIR}" ] || [ -d "${TARGET_DIR}" ]; then
  rm -rf "${TARGET_DIR}"
fi

if [ "${MODE}" = "link" ]; then
  ln -s "${SRC_DIR}" "${TARGET_DIR}"
  echo "Installed (symlink mode): ${TARGET_DIR} -> ${SRC_DIR}"
else
  mkdir -p "${TARGET_DIR}"
  for entry in plugin.json package.json LICENSE README.md README_ZH.md assets lib sidecars styles; do
    if [ -e "${SRC_DIR}/${entry}" ]; then
      cp -R "${SRC_DIR}/${entry}" "${TARGET_DIR}/"
    fi
  done
  find "${TARGET_DIR}" -name '.DS_Store' -delete 2>/dev/null || true
  echo "Installed to: ${TARGET_DIR}"
fi

echo ""
echo "Next steps:"
echo "1. Antigravity discovers ${TARGET_DIR} automatically without editing config.json."
echo "2. Toggle Session Spotlight anytime in Antigravity -> Customizations."
echo "3. For CSS-only highlighting with agy-powertools, see styles/powertools-custom.css."
