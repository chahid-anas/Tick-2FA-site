#!/bin/sh
# Makes the QR image and fake-camera video that tests/e2e.mjs uses. Needs: python3 + qrcode, ffmpeg.
set -e
mkdir -p /tmp/qr
python3 - <<'PY'
import qrcode
uri = "otpauth://totp/Example:alice@example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Example"
qrcode.make(uri, box_size=8, border=4).save("/tmp/qr/example.png")
PY
ffmpeg -y -loglevel error -loop 1 -i /tmp/qr/example.png -vf "scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p" -t 3 -r 10 /tmp/qr/example.y4m
