#!/usr/bin/env bash
# Download EOIR's case file and extract only the tables the model needs.
set -euo pipefail
RAW=${1:-/mnt/eoir}
URL="https://fileshare.eoir.justice.gov/EOIR%20Case%20Data.zip"
sudo mkdir -p "$RAW" && sudo chown "$(id -u)" "$RAW" && mkdir -p "$RAW/tmp"
curl -sSL -A "Mozilla/5.0 (court-queue-lab; +https://github.com/nimammovahedi-del/court-queue-lab)" --retry 3 -o "$RAW/eoir.zip" "$URL"
cd "$RAW"
for t in B_TblProceeding.csv tblLookupBaseCity.csv; do
  unzip -o -j -q eoir.zip "*/$t"
done
unzip -p eoir.zip "*/Schema_Related/Count.txt" > Count.txt || true
unzip -Z1 eoir.zip | head -1 | sed -E 's#^EOIR Case Data ([0-9]{4})-([0-9]{2})([0-9]{2}).*#\1-\2-\3#' > release.txt
rm eoir.zip
ls -la "$RAW"
