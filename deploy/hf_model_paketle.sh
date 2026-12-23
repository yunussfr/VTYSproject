#!/bin/sh
# Model servisini Hugging Face Space'e yüklenecek klasörde toplar.
# Kullanım (proje kökünden):  sh deploy/hf_model_paketle.sh [hedef_klasor]
# Ardından:                   hf upload <kullanici>/<space> <hedef_klasor> . --repo-type space
set -eu
out=${1:-/tmp/kupon-atolyesi-model}
test -f artifacts/dmbgn/dmbgn_runs/bebfb57bfab2da18/dmbgn_best.pt || {
  echo "artifacts/dmbgn eksik: önce README'deki 'Model ağırlıkları' adımını uygulayın." >&2; exit 1; }
rm -rf "$out" && mkdir -p "$out"
cp deploy/hf-model/Dockerfile deploy/hf-model/README.md "$out"/
cp -r model_worker "$out"/model_worker
cp -r artifacts/dmbgn "$out"/model-data
find "$out" -name __pycache__ -prune -exec rm -rf {} +
du -sh "$out"
echo "Hazır: hf upload <kullanici>/<space> $out . --repo-type space"
