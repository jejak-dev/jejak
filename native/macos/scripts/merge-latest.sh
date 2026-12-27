#!/usr/bin/env bash
# Menggabungkan potongan platform native (platform-native.json dari
# package-update.sh) ke latest.json rilis.
#
#   scripts/merge-latest.sh <latest.json> [potongan.json...] > latest.baru.json
#
# Potongan hanya boleh berisi kunci berakhiran `-native`, atau
# `linux-<arch>-native-deb` (paket .deb). Semua kunci `darwin-*`
# bawaan dari `latest.json` dasar (termasuk `-app` dan `-native`) selalu dibuang
# lebih dulu, lalu diisi ulang dari potongan macOS yang diberikan:
#   - bila ada potongan `darwin-<arch>-native`, disalin juga ke `darwin-<arch>`
#     dan `darwin-<arch>-app`, kunci yang dibaca pembaru Tauri, sehingga aplikasi
#     Tauri yang terpasang memperbarui dirinya menjadi cangkang Swift (arsip sama,
#     kunci minisign sama);
#   - bila tidak ada potongan macOS (mis. build macOS gagal), tidak ada kunci
#     `darwin-*` tersisa sehingga aplikasi Mac tak diarahkan ke arsip lama.
# Kunci Windows dan Linux milik Tauri tidak disentuh.
#
# VERSI_RILIS (opsional): versi rilis ini. Bila latest.json tak ada atau
# versinya lain (sisa rilis lama di tag bergulir, mis. build Tauri Windows
# gagal), dasarnya diganti manifest baru berversi VERSI_RILIS tanpa entri lama,
# supaya klien tak diarahkan ke arsip versi lama.
set -euo pipefail
LATEST="${1:?pakai: merge-latest.sh <latest.json> [potongan.json...]}"
shift

DASAR=""
if [ -n "${VERSI_RILIS:-}" ]; then
  LAMA=""
  [ -f "$LATEST" ] && LAMA="$(jq -r '.version // "" | sub("^v"; "")' "$LATEST" 2>/dev/null || true)"
  if [ "$LAMA" != "${VERSI_RILIS#v}" ]; then
    echo "peringatan: latest.json ${LAMA:-tak ada}, rilis ${VERSI_RILIS}; mulai dari manifest kosong" >&2
    DASAR="$(jq -n --arg v "${VERSI_RILIS#v}" '{version: $v, notes: "", pub_date: (now | todate), platforms: {}}')"
  fi
fi

if [ -z "$DASAR" ]; then
  jq -e '.version and (.platforms | type == "object")' "$LATEST" >/dev/null \
    || { echo "latest.json tak valid: $LATEST" >&2; exit 1; }
  DASAR="$(cat "$LATEST")"
fi

for P in "$@"; do
  jq -e 'to_entries | length > 0 and all(.[]; (.key | test("^(darwin|windows|linux)-[a-z0-9_]+-native$|^linux-[a-z0-9_]+-native-deb$")) and (.value.signature | type == "string" and length > 0) and (.value.url | type == "string" and startswith("https://")))' "$P" >/dev/null \
    || { echo "potongan tak valid: $P" >&2; exit 1; }
done

printf '%s' "$DASAR" | jq -s '
  # darwin-<arch>-native -> darwin-<arch> dan darwin-<arch>-app (pembaru Tauri).
  def kunci_tauri_mac:
    [to_entries[] | select(.key | test("^darwin-[a-z0-9_]+-native$"))
      | (.key | sub("-native$"; "")) as $k
      | {($k): .value, ($k + "-app"): .value}]
    | add // {};
  # Selalu buang semua kunci darwin-* lama dari dasar agar tidak ada arsip macOS
  # usang yang tersisa bila satu atau semua arsitektur macOS gagal/dilewati.
  (.[0] | .platforms |= with_entries(select(.key | startswith("darwin-") | not))) as $dasar
  | reduce .[1:][] as $p ($dasar; .platforms += $p + ($p | kunci_tauri_mac))
' - ${1+"$@"}
