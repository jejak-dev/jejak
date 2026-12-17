#!/usr/bin/env bash
# Membuat installer dmg dari Jejak.app: volume `Jejak` berisi Jejak.app dan
# tautan ke /Applications (seret untuk memasang). Hanya memakai hdiutil.
#
#   scripts/package-dmg.sh <Jejak.app> <keluaran.dmg>
#
# Nama dmg di rilis mengikuti dmg Tauri sebelumnya: Jejak_<versi>_aarch64.dmg
# dan Jejak_<versi>_x64.dmg (dipilih oleh CI, bukan skrip ini).
set -euo pipefail
APP="${1:?pakai: package-dmg.sh <Jejak.app> <keluaran.dmg>}"
DMG="${2:?pakai: package-dmg.sh <Jejak.app> <keluaran.dmg>}"
[ -f "$APP/Contents/Info.plist" ] || { echo "bukan bundel .app: $APP" >&2; exit 1; }
case "$DMG" in
  *.dmg) ;;
  *) echo "keluaran harus berakhiran .dmg: $DMG" >&2; exit 2 ;;
esac

KELUAR="$(cd "$(dirname "$DMG")" && pwd)"
DMG="$KELUAR/$(basename "$DMG")"
# Panggung di sebelah keluaran (bukan $TMPDIR) supaya tetap di folder kerja.
PANGGUNG="$(mktemp -d "$KELUAR/.panggung-dmg.XXXXXX")"
trap 'rm -rf "$PANGGUNG"' EXIT
# mktemp membuat folder 0700; folder ini menjadi akar volume.
chmod 755 "$PANGGUNG"

# ditto menjaga tanda tangan, xattr, dan symlink di dalam bundel.
ditto "$APP" "$PANGGUNG/Jejak.app"
ln -s /Applications "$PANGGUNG/Applications"

rm -f "$DMG"
# hdiutil di runner CI kadang gagal sesaat ("Resource busy"); coba ulang.
for COBA in 1 2 3; do
  if hdiutil create -volname Jejak -srcfolder "$PANGGUNG" -fs HFS+ -format UDZO -ov "$DMG" >/dev/null; then
    break
  fi
  [ "$COBA" -lt 3 ] || { echo "hdiutil create gagal" >&2; exit 1; }
  sleep 5
done
hdiutil verify "$DMG" >/dev/null
echo "dmg: $DMG"
