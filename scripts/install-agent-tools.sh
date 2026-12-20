#!/usr/bin/env bash
set -euo pipefail

echo "This script installs RTK and stages the Ponytail skill for Antigravity."
echo "Review the script before running. It downloads from official upstream repositories."
read -r -p "Continue? [y/N] " answer
[[ "${answer,,}" == "y" ]] || { echo "Cancelled."; exit 0; }

if ! command -v curl >/dev/null 2>&1; then
  echo "curl is required. Install it with: sudo apt update && sudo apt install -y curl"
  exit 1
fi

# RTK official install script; RTK docs list Antigravity support via a rules-file adapter.
curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh

if ! command -v rtk >/dev/null 2>&1; then
  echo "RTK command not found after install. Open a new shell and verify PATH."
  exit 1
fi

rtk --version || true
rtk init --agent antigravity

# Stage Ponytail's Antigravity-compatible skill/rules from the official repository.
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT
git clone --depth 1 https://github.com/DietrichGebert/ponytail.git "$tmp_dir/ponytail"

mkdir -p .agents/skills/ponytail
if [[ -f "$tmp_dir/ponytail/skills/ponytail/SKILL.md" ]]; then
  cp "$tmp_dir/ponytail/skills/ponytail/SKILL.md" .agents/skills/ponytail/SKILL.md
elif [[ -f "$tmp_dir/ponytail/AGENTS.md" ]]; then
  cp "$tmp_dir/ponytail/AGENTS.md" .agents/skills/ponytail/SKILL.md
else
  echo "Could not find Ponytail skill source. Inspect upstream layout manually."
  exit 1
fi

echo
echo "Done. Review the staged Ponytail skill and RTK-generated Antigravity rules."
echo "Restart Antigravity. Then verify with: rtk gain"
