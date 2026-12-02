#!/usr/bin/env bash
set -euo pipefail

PLUGIN_NAME="agy-session-spotlight"
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_NAME}"
DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/${PLUGIN_NAME}"
KEEP_SETTINGS=0

for arg in "$@"; do
  case "$arg" in
    --keep-settings) KEEP_SETTINGS=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

if [ -L "${TARGET_DIR}" ] || [ -d "${TARGET_DIR}" ]; then
  rm -rf "${TARGET_DIR}"
  echo "Removed plugin directory: ${TARGET_DIR}"
else
  echo "Plugin directory not found: ${TARGET_DIR}"
fi

if [ "${KEEP_SETTINGS}" -eq 0 ] && [ -d "${DATA_DIR}" ]; then
  rm -rf "${DATA_DIR}"
  echo "Removed plugin data: ${DATA_DIR}"
elif [ "${KEEP_SETTINGS}" -eq 1 ]; then
  echo "Kept user settings: ${DATA_DIR}"
fi
