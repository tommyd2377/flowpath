#!/bin/bash
# Run on an idle, booted simulator with the matching Debug app already installed.
set -euo pipefail
device="$1"
output="$2"
app=me.thomasdevito.flowpathnews
path=$(xcrun simctl get_app_container "$device" "$app" app)
test -d "$path"
if ! grep -a -q -- '-offline' "$path/FlowPathNews" "$path/FlowPathNews.debug.dylib" 2>/dev/null; then
    echo "Install a Debug build with offline support before capturing." >&2
    exit 1
fi
mkdir -p "$output"
work=$(mktemp -d)
trap 'rm -f "$work/frame.png" "$work/export"; rmdir "$work"' EXIT
xcrun swiftc "$(dirname "$0")/ExportScreenshot.swift" -o "$work/export"
capture() {
    local filename="$1"
    shift
    xcrun simctl launch --terminate-running-process "$device" "$app" -offline -resetPreview "$@"
    # Allow the briefing fade and voice sheet to finish before checking the frame.
    sleep 6
    for attempt in 1 2 3 4 5 6; do
        sleep 4
        xcrun simctl io "$device" screenshot --type=png "$work/frame.png"
        if "$work/export" "$work/frame.png" "$output/$filename.png"; then
            sips -g pixelWidth -g pixelHeight -g hasAlpha "$output/$filename.png"
            return
        fi
    done
    echo "No usable frame for $filename" >&2
    exit 1
}
capture 00-welcome
capture 01-briefing -screen briefing
capture 02-story -screen story
capture 03-answer -screen story -demoInsight
capture 04-sources -screen story -demoInsight -openEvidence
capture 05-voices -screen voices
xcrun simctl terminate "$device" "$app"
