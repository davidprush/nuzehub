set -e -o pipefail
cd /Users/Shared/GrokProjects/ops-centre/nuzehub-web-1.3.0
BASE=57159f8
# 1. visual files back to the Dec 4 build (1.2.10)
git checkout $BASE -- src/styles.css src/lib/desk/theme.ts src/components/hud/theme-colors.ts \
  src/components/hud/globe-view.tsx src/components/hud/globe-stage.tsx src/components/hud/focus-sheet.tsx
git show ${BASE}:src/components/hud/ops-panels.tsx > /tmp/ops-1210.tsx
git show ec9e6f2:src/components/hud/ops-panels.tsx > /tmp/ops-1216.tsx
git show ${BASE}:src/components/desk/shell.tsx > /tmp/shell-1210.tsx
# 2. WebKit glass-budget / frame-governor modules and 4K textures leave the web tree (copied to the standalone folder first)
SA=/Users/Shared/GrokProjects/ops-centre/nuzehub-desktop-standalone/web-side-removed-from-1.3.0
for f in src/components/hud/globe-still.ts src/components/hud/globe-tags.ts src/lib/desk/color-matrix.ts src/lib/desk/color-matrix.test.ts \
  src/lib/desk/globe-fps.ts src/lib/desk/globe-fps.test.ts src/lib/desk/time.ts src/lib/desk/time-1211.test.ts src/lib/host/boot.ts \
  src/components/desk/automate.tsx src/components/desk/desk.tsx public/globe/earth-day-4k.jpg public/globe/earth-night-4k.jpg; do
  mkdir -p $SA/$(dirname $f); cp -p $f $SA/$f
done
git rm -q src/components/hud/globe-still.ts src/components/hud/globe-tags.ts src/lib/desk/color-matrix.ts src/lib/desk/color-matrix.test.ts \
  src/lib/desk/globe-fps.ts src/lib/desk/globe-fps.test.ts public/globe/earth-day-4k.jpg public/globe/earth-night-4k.jpg
# 3. e2e checks written for the reverted 1.2.11-1.2.14 look are retired (kept, not run)
mkdir -p tests/retired-visual
for f in globe-draws-1.2.11 layout-1.2.11 layout-1.2.12 layout-1.2.13 layout-1.2.14; do git mv tests/yte/$f.test.mjs tests/retired-visual/$f.test.mjs; done
python3 restore-1.3.0.py
