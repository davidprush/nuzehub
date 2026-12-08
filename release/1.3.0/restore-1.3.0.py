import re, subprocess, pathlib, sys
R = pathlib.Path('/Users/Shared/GrokProjects/ops-centre/nuzehub-web-1.3.0')
def rd(p): return (R / p).read_text()
def wr(p, s): (R / p).write_text(s)
def sub1(s, old, new, label):
    if s.count(old) != 1:
        sys.exit(f'FAIL {label}: found {s.count(old)}')
    return s.replace(old, new)

# ops-panels: Dec 4 file + the 1.2.14 slim Day row + ET alert times
o10 = pathlib.Path('/tmp/ops-1210.tsx').read_text()
o16 = pathlib.Path('/tmp/ops-1216.tsx').read_text()
def block(s, name):
    a = s.index(f'export function {name}(')
    # include a doc comment directly above
    pre = s.rfind('/**', 0, a)
    if pre != -1 and s[pre:a].count('*/') == 1 and s[s.index('*/', pre)+2:a].strip() == '':
        a = pre
    b = s.index('\nexport function ', s.index(f'export function {name}(') + 20)
    return a, b
a10, b10 = block(o10, 'DayDock')
a16, b16 = block(o16, 'DayDock')
o = o10[:a10] + o16[a16:b16] + o10[b10:]
o = sub1(o, 'import { useClock } from "@/components/hud/use-desktop";\n',
         'import { useClock } from "@/components/hud/use-desktop";\nimport { dayDockTasks } from "@/lib/desk/day-dock";\n', 'ops import')
o = sub1(o, 'import { clock, greeting, isSameDay, isTaskDone } from "@/lib/desk/time";',
         'import { clock, clockET, greeting, isSameDay, isTaskDone } from "@/lib/desk/time";', 'ops time import')
o = sub1(o, '{item.at ? new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }) : ""}',
         '{item.at ? clockET(item.at) : ""}', 'alerts ET')
wr('src/components/hud/ops-panels.tsx', o)

# shell: Dec 4 file + named failing feeds in the feed chip tooltip + topbar hook used by the globe centring
sh = pathlib.Path('/tmp/shell-1210.tsx').read_text()
sh = sub1(sh, 'import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";',
          'import { feedChipTitle } from "@/lib/desk/feed-errors";\nimport { useEffect, useMemo, useRef, useState, type ReactNode } from "react";', 'shell import')
sh = sub1(sh, '<header data-hud-zone="top" className="desk-bar', '<header data-hud-zone="top" data-desk-topbar="" className="desk-bar', 'topbar')
m = re.search(r'title=\{feedErrors\.length \? `\$\{feedErrors\.length\} feed errors` : "[^"]*"\}', sh)
if not m: sys.exit('FAIL feed chip')
sh = sh[:m.start()] + 'title={feedChipTitle(feedErrors, prefs.sources)} data-feed-chip' + sh[m.end():]
wr('src/components/desk/shell.tsx', sh)

# globe-view (Dec 4): the 1.2.14 centring in the band between the top bar and the slim Day row
g = rd('src/components/hud/globe-view.tsx')
g16 = subprocess.run(['git', 'show', 'ec9e6f2:src/components/hud/globe-view.tsx'], cwd=R, capture_output=True, text=True, check=True).stdout
s = g16.index('  // 1.2.14: centre the globe in the free band')
e = g16.index('  const [ready, setReady] = useState(false);', s)
offset_block = g16[s:e]
anchor = '  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));\n'
g = sub1(g, anchor, anchor + offset_block, 'globe offset block')
g = sub1(g, 'globeOffset={[28, 0]}', 'globeOffset={offset}', 'globe offset prop')
first_import_end = g.index('\n', g.index('import ')) + 1
g = g[:first_import_end] + 'import { globeCentreOffset } from "@/lib/desk/globe-centre";\n' + g[first_import_end:]
wr('src/components/hud/globe-view.tsx', g)

# theme.ts (Dec 4): a desk saved by 1.2.11-1.2.16 with the God's Eye id gets the same palette under "hud"
t = rd('src/lib/desk/theme.ts')
t += '\n/** 1.3.0: 1.2.11-1.2.16 stored the Dec 4 HUD palette as "godseye"; in 1.3.0 that palette is "hud" again. */\nexport function liftTheme(value: unknown): unknown {\n  return value === "godseye" || value === "huddy" ? "hud" : value;\n}\n'
t = sub1(t, 'export function resolveTheme(appearance: Appearance, darkTheme: ThemeId, lightTheme: ThemeId, systemDark: boolean): ThemeId {\n',
         'export function resolveTheme(appearance: Appearance, darkTheme: ThemeId, lightTheme: ThemeId, systemDark: boolean): ThemeId {\n  darkTheme = liftTheme(darkTheme) as ThemeId;\n', 'resolveTheme')
wr('src/lib/desk/theme.ts', t)

st = rd('src/lib/desk/store.ts')
st = sub1(st, '  isThemeId,\n', '  isThemeId,\n  liftTheme,\n', 'store import')
st = sub1(st, 'const darkTheme = isThemeId(raw.darkTheme) ? raw.darkTheme :', 'const darkTheme = isThemeId(liftTheme(raw.darkTheme)) ? (liftTheme(raw.darkTheme) as ThemeId) :', 'store 797')
st = sub1(st, 'darkTheme: isThemeId(raw.darkTheme) ? raw.darkTheme : get().darkTheme,', 'darkTheme: isThemeId(liftTheme(raw.darkTheme)) ? (liftTheme(raw.darkTheme) as ThemeId) : get().darkTheme,', 'store 880')
st = sub1(st, 'state.darkTheme = isThemeId(state.darkTheme) ? state.darkTheme : "neon";', 'state.darkTheme = isThemeId(liftTheme(state.darkTheme)) ? (liftTheme(state.darkTheme) as ThemeId) : "neon";', 'store 921')
wr('src/lib/desk/store.ts', st)

se = rd('src/components/desk/settings.tsx')
line16 = [l for l in se.split('\n') if 'is the default dark theme' in l]
line10 = [l for l in subprocess.run(['git', 'show', '57159f8:src/components/desk/settings.tsx'], cwd=R, capture_output=True, text=True, check=True).stdout.split('\n') if 'is the default dark theme' in l]
if len(line16) != 1 or len(line10) != 1: sys.exit('FAIL settings line')
se = se.replace(line16[0], line10[0])
se = sub1(se, 'active: darkTheme === item.id && theme === "dark",', 'active: liftTheme(darkTheme) === item.id && theme === "dark",', 'settings active')
if 'liftTheme' not in se.split('export')[0]:
    m = re.search(r'import \{([^}]*)\} from "@/lib/desk/theme";', se)
    if not m: sys.exit('FAIL settings theme import')
    se = se[:m.start()] + 'import {' + m.group(1).rstrip() + ', liftTheme } from "@/lib/desk/theme";' + se[m.end():]
wr('src/components/desk/settings.tsx', se)

# boot.ts: drop the NuzeHub.app 0.1.7 alias comment; legacy ids are lifted to "hud"
b = rd('src/lib/host/boot.ts')
b = sub1(b, '      // 1.2.11: NuzeHub.app 0.1.7 sends "hud" for its HUDdy pick, which is HUDdy here too; "huddy" is accepted as the same.\n      if (id === "huddy") id = "hud";\n      if (id !== "hud" && id !== "github" && id !== "slate" && id !== "godseye") return;',
         '      if (id === "godseye") id = "hud";\n      if (id !== "hud" && id !== "github" && id !== "slate") return;', 'boot ids')
wr('src/lib/host/boot.ts', b)

# desk.tsx: no NuzeHub.app wording in the web build
d = rd('src/components/desk/desk.tsx')
d = sub1(d, 'In 1.2.13 the first Brief -> News took about 0.6 s in NuzeHub.app.', 'In 1.2.13 the first Brief -> News took about 0.6 s.', 'desk comment')
wr('src/components/desk/desk.tsx', d)

# time.ts / automate.tsx: the WKWebView (NuzeHub.app) detection leaves the web build
tm = rd('src/lib/desk/time.ts')
s = tm.index('/** 1.2.11 fix 5: NuzeHub.app hosts the desk')
e = tm.index('}\n', tm.index('export function notifyUnsupportedText')) + 2
e = tm.index('}\n', e) + 2 if tm[s:e].count('{') > tm[s:e].count('}') else e
old = tm[s:e]
if 'notifyUnsupportedText' not in old or 'inMacApp' not in old: sys.exit('FAIL time span')
tm = tm[:s] + 'export function notifyUnsupportedText(): string {\n  return "This browser cannot show notifications. Notices still collect here.";\n}\n' + tm[e:]
wr('src/lib/desk/time.ts', tm)
au = rd('src/components/desk/automate.tsx')
au = sub1(au, 'import { inMacApp, notifyUnsupportedText } from "@/lib/desk/time";', 'import { notifyUnsupportedText } from "@/lib/desk/time";', 'automate import')
au = sub1(au, '{notifyUnsupportedText(inMacApp())}', '{notifyUnsupportedText()}', 'automate call')
wr('src/components/desk/automate.tsx', au)
wr('src/lib/desk/time-1211.test.ts', 'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { notifyUnsupportedText, stampET } from "./time.ts";\n\ntest("1.2.11 fix 6: stamps carry an ET label in America/New_York", () => {\n  assert.equal(stampET("2026-12-04T17:05:09Z"), "12/4/2026, 12:05:09 PM ET");\n  assert.equal(stampET("2026-07-04T17:05:09Z"), "7/4/2026, 1:05:09 PM ET");\n});\n\ntest("1.3.0: the web build has no NuzeHub.app wording", () => {\n  assert.doesNotMatch(notifyUnsupportedText(), /NuzeHub\\.app/);\n});\n')

# package.json / versions
p = rd('package.json')
p = sub1(p, '"version": "1.2.16"', '"version": "1.3.0"', 'pkg version')
p = sub1(p, ' src/lib/desk/globe-fps.test.ts src/lib/desk/color-matrix.test.ts', '', 'pkg tests')
wr('package.json', p)
for f, old, new in [('bin/nuzehub.mjs', 'VERSION = "1.2.16"', 'VERSION = "1.3.0"'), ('ops-app.toml', 'version = "1.2.16"', 'version = "1.3.0"')]:
    wr(f, sub1(rd(f), old, new, f))
lk = rd('package-lock.json')
lk = lk.replace('"name": "nuzehub",\n  "version": "1.2.16"', '"name": "nuzehub",\n  "version": "1.3.0"', 1)
lk = lk.replace('"name": "nuzehub",\n      "version": "1.2.16"', '"name": "nuzehub",\n      "version": "1.3.0"', 1)
wr('package-lock.json', lk)
print('edits ok')
