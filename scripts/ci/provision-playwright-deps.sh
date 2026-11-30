#!/usr/bin/env bash
set -euo pipefail

browser="${1:-chromium}"

ubuntu_sources="${HONUA_UBUNTU_APT_SOURCES:-/etc/apt/sources.list.d/ubuntu.sources}"
if [[ ! -f "$ubuntu_sources" ]]; then
  echo "::error::Ubuntu's signed apt sources are required for browser dependencies"
  exit 1
fi

# The _apt sandbox must traverse every ancestor; RUNNER_TEMP can be private.
apt_state="$(mktemp -d /tmp/honua-browser-apt.XXXXXX)"
trap 'sudo rm -rf "${apt_state:?}"' EXIT
mkdir "$apt_state/sources" "$apt_state/lists"
chmod 755 "$apt_state" "$apt_state/sources" "$apt_state/lists"
install -m 644 "$ubuntu_sources" "$apt_state/sources/ubuntu.sources"

version="$(node -p 'require("./package-lock.json").packages["node_modules/playwright"].version')"
plan_status=0
plan="$(npx --yes "playwright@${version}" install-deps --dry-run "$browser")" || plan_status=$?
if (( plan_status == 0 )) && grep -qx "All system dependencies are installed." <<<"$plan"; then
  exit 0
fi
packages=""
if (( plan_status == 0 )); then
  packages="$(sed -n 's/.*apt-get install -y --no-install-recommends \([^"]*\)".*/\1/p' <<<"$plan")"
elif (( plan_status == 1 )) && grep -q '^Missing system dependencies ([0-9][0-9]*):$' <<<"$plan"; then
  packages="$(sed -n '/^Missing system dependencies ([0-9][0-9]*):$/,$ { /^  \([^[:space:]]\+\)$/s/^  //p }' <<<"$plan" | tr '\n' ' ' | sed 's/[[:space:]]*$//')"
fi
if [[ -z "$packages" ]]; then
  echo "::error::Could not read Playwright's OS dependency list"
  echo "$plan"
  exit 1
fi

# Browser system libraries come from Ubuntu; unrelated SDK feeds must not
# make their provisioning fail. Keep the runner's signing keys and source file.
apt_options=(-o Dir::Etc::sourcelist=/dev/null
  -o "Dir::Etc::sourceparts=$apt_state/sources"
  -o "Dir::State::lists=$apt_state/lists"
  -o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o DPkg::Lock::Timeout=30)
for attempt in 1 2 3; do
  # Root owns the timeout so it signals apt's entire process group.
  # A cold isolated list directory fetches the full noble indexes. One minute
  # dies on the last index file and spends the retries before install runs.
  status=0
  sudo timeout --kill-after=10s 90s apt-get "${apt_options[@]}" update || status=$?
  if (( status == 0 )); then
    # shellcheck disable=SC2086 # Playwright emits a space-separated package list.
    sudo env DEBIAN_FRONTEND=noninteractive timeout --kill-after=10s 210s \
      apt-get "${apt_options[@]}" install -y --no-install-recommends $packages || status=$?
  fi
  if (( status == 0 )); then
    exit 0
  fi
  if (( attempt < 3 )); then
    echo "::warning::Browser OS dependency attempt ${attempt} failed with status ${status}; retrying"
    # A regional mirror can trickle at ~100 KB/s without erroring, so apt never
    # falls over to another mirror and WebKit's 125 MB outlives every attempt.
    # Retry against Canonical's primary archive; Signed-By and the security
    # stanza are unchanged, so packages are still verified with the same keys.
    # arm64 runners use ports.ubuntu.com, which archive.ubuntu.com cannot serve.
    if [[ "$(dpkg --print-architecture)" == amd64 ]]; then
      sed -E -i '/^URIs:/{/security\.ubuntu\.com/!s#^URIs:.*#URIs: http://archive.ubuntu.com/ubuntu/#}' \
        "$apt_state/sources/ubuntu.sources"
    fi
    sudo timeout --kill-after=10s 30s dpkg --configure -a || true
    sleep $((attempt * 15))
  fi
done
echo "::error::Browser OS dependencies could not be provisioned from Ubuntu (last status ${status})"
exit 1
