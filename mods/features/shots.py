#!/usr/bin/env python3
"""Takes the Features page's screenshots and writes shots.js.

Each shot opens a mod as a centred dialog (through the `stage` mod) with mock props, saves the window
(`herdr-app shot`) and crops the dialog out. The Graph button shot crops the real tab bar while a space in a
throwaway git repo is shown. Run it with the Herdr window open: `python3 mods/features/shots.py`
(`--only usage` takes one feature's shots). It needs ffmpeg or Pillow.
"""
import json, os, shutil, struct, subprocess, sys, time

HOME = os.path.expanduser("~/.config/herdr-app")
OUT = os.path.join(HOME, "mods/features/shots")
TMP = os.path.join(OUT, ".window.png")
REPO = "/tmp/herdr-shots-repo/acme-web"
PROJECT = os.path.join(os.path.realpath("/tmp"), "herdr-shots-files/acme-web")  # as git reports it: macOS's /tmp is /private/tmp
NOW = int(time.time() * 1000)
H, M, D = 3600_000, 60_000, 86400_000

# ---- The mock world: every shot draws from this, never from the person's own spaces, repos or processes ----

YOU = "/home/you"
CODE = f"{YOU}/code"
TREES = f"{YOU}/.herdr/worktrees/acme-web"
CLAUDE = {"name": "Claude", "key": "claude", "agent": True, "icon": "icons/claude.svg", "tint": False}
SHELL = {"name": "Shell", "key": "shell", "shell": True, "icon": "icons/shell.svg", "tint": True}
VITE = {"name": "Vite", "key": "vite", "icon": "icons/vite.svg", "tint": False}
PYTHON = {"name": "Python", "key": "python", "icon": "icons/python.svg", "tint": False}

GROUPS = [
    {"id": "g-work", "name": "Work", "color": "ansi4", "folded": False},
    {"id": "g-side", "name": "Side projects", "color": "ansi5", "folded": False},
]
SAVED = [
    {"id": "e-home", "name": "Home", "folder": YOU, "space": "s-home", "group": None},
    {"id": "e-dotfiles", "name": "dotfiles", "folder": f"{YOU}/dotfiles", "space": None, "group": None},
    {"id": "e-acme", "name": "acme-web", "folder": f"{CODE}/acme-web", "space": "s-acme", "group": "g-work"},
    {"id": "e-weather", "name": "weather-api", "folder": f"{CODE}/weather-api", "space": "s-weather", "group": "g-work"},
    {"id": "e-billing", "name": "billing-service", "folder": f"{CODE}/billing-service", "space": None, "group": "g-work"},
    {"id": "e-notes", "name": "notes-app", "folder": f"{CODE}/notes-app", "space": "s-notes", "group": "g-side"},
    {"id": "e-garden", "name": "garden-planner", "folder": f"{CODE}/garden-planner", "space": None, "group": "g-side"},
]
# (space id, name, folder, active, tabs: (tab id, name or None, status, pane cwd, program, title, branch, cpu %, MB))
SPACES = [
    ("s-home", "Home", YOU, False, [("tb-home", "shell", None, YOU, SHELL, "", None, 0.1, 6)]),
    ("s-acme", "acme-web", f"{CODE}/acme-web", True, [
        ("tb-acme-1", None, "working", f"{CODE}/acme-web", CLAUDE, "Fix the search filters", "feature/search-filters", 4.2, 412),
        ("tb-acme-2", None, "blocked", f"{TREES}/fix-login-timeout", CLAUDE, "Review PR 42", "fix/login-session-timeout", 0.3, 386),
        ("tb-acme-3", None, "done", f"{CODE}/acme-web", CLAUDE, "Release notes", "main", 0.0, 301),
        ("tb-acme-4", None, "idle", f"{CODE}/acme-web", CLAUDE, "Plan dark mode", "ui/dark-mode", 0.0, 288),
    ]),
    ("s-weather", "weather-api", f"{CODE}/weather-api", False, [
        ("tb-weather-1", None, "working", f"{CODE}/weather-api", CLAUDE, "Add hourly forecast", "feature/hourly-forecast", 3.1, 355),
        ("tb-weather-2", "server", None, f"{CODE}/weather-api", PYTHON, "", "feature/hourly-forecast", 1.4, 96),
    ]),
    ("s-notes", "notes-app", f"{CODE}/notes-app", False, [("tb-notes", "dev", None, f"{CODE}/notes-app", VITE, "", "main", 0.8, 174)]),
    ("s-scratch", "scratch", f"{YOU}/scratch", False, [("tb-scratch", "shell", None, f"{YOU}/scratch", SHELL, "", None, 0.0, 5)]),
]
GIT = {
    f"{CODE}/acme-web": {"name": "acme-web", "branch": "main", "trees": [
        {"path": f"{CODE}/acme-web", "branch": "main"},
        {"path": f"{TREES}/search-filters", "branch": "feature/search-filters"},
        {"path": f"{TREES}/fix-login-timeout", "branch": "fix/login-session-timeout"},
    ]},
    f"{CODE}/weather-api": {"name": "weather-api", "branch": "feature/hourly-forecast", "ahead": 2},
    f"{CODE}/notes-app": {"name": "notes-app", "branch": "main", "behind": 1},
    f"{YOU}/dotfiles": {"name": "dotfiles", "branch": "main"},
}
COLORS = {"e-home": "ansi6", "e-dotfiles": "ansi2", "e-acme": "ansi4", "e-weather": "ansi3", "e-billing": "ansi1",
          "e-notes": "ansi5", "e-garden": "ansi2", "s-scratch": "ansi3"}


def world():
    spaces, panes, terminals = [], [], {}
    for n, (sid, name, folder, active, tabs) in enumerate(SPACES):
        out = []
        for i, (tid, tname, status, cwd, program, title, branch, cpu, mb) in enumerate(tabs):
            term = f"t{n}{i}"
            out.append({"id": tid, "name": tname or str(i + 1), "named": bool(tname), "active": i == 0, "settled": False, "status": status})
            panes.append({"pane": f"p{n}{i}", "tab": tid, "terminal": term, "cwd": cwd, "program": program, "title": title,
                          "branch": branch, "status": status})
            terminals[term] = {"cpu": cpu, "kb": mb * 1024}
        status = next((s for s in ("blocked", "done", "working", "idle") if any(t["status"] == s for t in out)), None)
        spaces.append({"id": sid, "name": name, "folder": folder, "machine": None, "active": active, "named": True, "status": status, "tabs": out})
    return {"spaces": spaces, "panes": panes, "saved": SAVED, "groups": GROUPS, "colors": COLORS, "git": GIT,
            "use": {"terminals": terminals, "herdr": {"cpu": 1.2, "kb": 268 * 1024}},
            "mac": {"cpu": 14, "used": 11.6 * 1024 ** 3, "total": 32 * 1024 ** 3}}


def sidebar(**state):
    return {**world(), **state}


# Ports: (pid, path, addresses as "proto host:port", space, tab, color)
PROCS = [
    (48211, "/usr/local/bin/node", ["tcp 127.0.0.1:3000", "tcp [::1]:3000"], "acme-web", "Fix the search filters", "ansi4"),
    (48390, "/usr/local/bin/vite", ["tcp 127.0.0.1:5173"], "notes-app", "dev", "ansi5"),
    (51877, "/usr/bin/python3", ["tcp 0.0.0.0:8000"], "weather-api", "server", "ansi3"),
    (912, "/usr/lib/postgresql/16/bin/postgres", ["tcp 127.0.0.1:5432", "tcp [::1]:5432"], None, None, None),
    (1033, "/usr/bin/redis-server", ["tcp 127.0.0.1:6379"], None, None, None),
    (2210, "/usr/local/bin/ollama", ["tcp 127.0.0.1:11434"], None, None, None),
    (1410, "/usr/bin/syncthing", ["tcp 0.0.0.0:22000", "udp 0.0.0.0:22000", "udp 0.0.0.0:21027", "tcp 127.0.0.1:8384"], None, None, None),
    (780, "/usr/bin/avahi-daemon", ["udp 0.0.0.0:5353"], None, None, None),
    (3302, "/usr/bin/docker-proxy", ["tcp 0.0.0.0:8080", "tcp [::]:8080"], None, None, None),
]


def ports(**state):
    def addr(text):
        proto, rest = text.split(" ")
        host, port = rest.rsplit(":", 1)
        return {"proto": proto, "host": host, "port": int(port)}
    procs = [{"pid": pid, "path": path, "addrs": [addr(a) for a in addrs], **({"space": sp, "tab": tab, "color": color} if sp else {})}
             for pid, path, addrs, sp, tab, color in PROCS]
    return {"procs": procs, "favorites": [3000, 5432, 9000], **state}


CONNECT = {"machine": "dev-laptop", "wifi": "192.168.1.24", "tailscale": "100.101.102.103", "user": "you", "port": "22"}


def limit(pct, resets):
    return {"pct": pct, "resets": NOW + resets}


def acct(alias, plan, email, five, week, fable, **more):
    return {"alias": alias, "plan": plan, "email": email, "five": five, "week": week, "fable": fable, "expired": False, "error": None, "at": NOW, **more}


ACCOUNTS = {
    "claude": acct("claude", "Max 5x", "you@example.com", limit(12, 3 * H + 12 * M), limit(41, 3 * D + 22 * H), limit(8, 3 * D + 22 * H), loginUntil=NOW + 27 * D + 4 * H),
    "claude-work": acct("claude-work", "Team · Max 20x", "you@work.example", limit(55, 1 * H + 40 * M), limit(72, 1 * D + 5 * H), limit(30, 1 * D + 5 * H), loginUntil=NOW + 7 * D + 23 * H),
    "claude-side": acct("claude-side", "Pro", "side@example.com", limit(3, 4 * H + 51 * M), limit(9, 6 * D + 2 * H), limit(1, 6 * D + 2 * H), loginUntil=NOW + 16 * H + 15 * M),
}
FULL_WEEK = {**ACCOUNTS, "claude": {**ACCOUNTS["claude"], "five": limit(64, 2 * H + 5 * M), "week": limit(100, 20 * H + 30 * M)}}
EXPIRED = {**ACCOUNTS, "claude-side": {**ACCOUNTS["claude-side"], "expired": True, "at": NOW - 3 * H}}


def bar(load=(12, 48), phones=1, ports=24, awake=("off", False), shown="claude", accounts=ACCOUNTS):
    return {"phones": phones, "load": {"cpu": load[0], "mem": load[1]}, "ports": ports, "branch": "feature/search-filters",
            "agents": 5, "needs": 1, "awake": {"mode": awake[0], "active": awake[1]}, "usage": {"accounts": accounts, "shown": shown}}


# The graph's repo: (author, subject, branch to commit on, branch to merge, tag).
PEOPLE = {"sam": ("Sam Rivera", "sam@example.com"), "you": ("Alex Kim", "you@example.com"), "jo": ("Jo Park", "jo@example.com")}
HISTORY = [
    ("sam", "Initial commit", "main", None, None),
    ("sam", "Add landing page", "main", None, None),
    ("you", "Set up CI workflow", "main", None, None),
    ("you", "Add search box", "feature/search-filters", None, None),
    ("jo", "Fix typo in footer", "main", None, None),
    ("you", "Filter results by tag", "feature/search-filters", None, None),
    ("sam", "Merge branch 'feature/search-filters'", "main", "feature/search-filters", "v1.0.0"),
    ("jo", "Retry login on session timeout", "fix/login-session-timeout", None, None),
    ("sam", "Update dependencies", "main", None, None),
    ("you", "Add dark mode toggle", "main", None, None),
    ("jo", "Log failed logins", "fix/login-session-timeout", None, None),
    ("you", "Draw the hourly chart", "feature/hourly-chart", None, None),
    ("sam", "Cache chart data", "feature/hourly-chart", None, None),
    ("you", "Tidy the header styles", "main", None, None),
]

BAR_W = 1
SIDEBAR = {"mod": "saved-spaces", "width": 268, "height": 520}
PORTS = {"mod": "ports", "width": 640, "height": 560}
FILES = {"mod": "saved-files", "width": 420, "height": 560}


def staged():
    # (feature, file, caption, overlay spec, crop): crop None (the whole dialog), ("left"|"right", px), or "tabbar".
    return [
        ("spaces", "spaces-groups.png", "Ungrouped spaces, then groups", {**SIDEBAR, "props": {"demo": sidebar()}}, None),
        ("spaces", "spaces-worktrees.png", "A space's worktrees unfolded", {**SIDEBAR, "props": {"demo": sidebar(treesOpen=["e-acme"])}}, None),
        ("spaces", "spaces-tabs.png", "Tabs: icon, label, branch, and working, needs you, done, idle", {**SIDEBAR, "props": {"demo": sidebar(tabsOpen=["e-acme"])}}, None),
        ("spaces", "spaces-branch-hover.png", "Hovering a cut branch that fits: shown whole", {**SIDEBAR, "props": {"demo": sidebar(tabsOpen=["e-acme"], hover=3)}}, None),
        ("spaces", "spaces-branch-tooltip.png", "Hovering a branch too long for the row: a tooltip", {**SIDEBAR, "props": {"demo": sidebar(tabsOpen=["e-acme"], hover=1)}}, None),
        ("spaces", "spaces-open-only.png", "Open spaces only: one list, no groups", {**SIDEBAR, "props": {"demo": sidebar(openOnly=True)}}, None),
        ("spaces", "spaces-select.png", "Shift-click: several spaces selected", {**SIDEBAR, "props": {"demo": sidebar(selection=["e:e-home", "e:e-acme", "e:e-weather"])}}, None),
        ("spaces", "spaces-add.png", "+ menu", {"mod": "saved-spaces-menu", "width": 200, "height": 100, "props": {"kind": "add", "demo": {"homeSaved": False}}}, None),
        ("spaces", "spaces-add-home.png", "+ menu while Home is saved", {"mod": "saved-spaces-menu", "width": 200, "height": 58, "props": {"kind": "add", "demo": {"homeSaved": True}}}, None),
        ("hotkeys", "hotkeys.png", "Hotkeys popup", {"mod": "hotkeys", "width": 600, "height": 400}, None),
        ("awake", "awake-off.png", "Button: Off", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar()}}, ("right", 420)),
        ("awake", "awake-on.png", "Button: On, kept awake", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar(awake=("on", True))}}, ("right", 420)),
        ("awake", "awake-agent.png", "Popup: Agent, an agent working", {"mod": "awake", "width": 260, "height": 196, "props": {"demo": {"mode": "agent", "active": True}}}, None),
        ("ports", "ports-button.png", "Button: listening TCP ports", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar()}}, ("right", 420)),
        ("ports", "ports-list.png", "Every process with its ports", {**PORTS, "props": {"demo": ports()}}, None),
        ("ports", "ports-open.png", "A process expanded", {**PORTS, "props": {"demo": ports(search="postgres", open="postgres")}}, None),
        ("ports", "ports-filtered.png", "Filtered: UDP on, network addresses", {**PORTS, "props": {"demo": ports(udp=True, addresses="network")}}, None),
        ("ports", "ports-range.png", "Port range 3000-9999, sorted by port", {**PORTS, "props": {"demo": ports(range="3000-9999", sort="port")}}, None),
        ("ports", "ports-end.png", "End pressed once: press again to stop", {**PORTS, "props": {"demo": ports(search="postgres", open="postgres", ending="postgres")}}, None),
        ("ports", "ports-empty.png", "A search with no match", {**PORTS, "props": {"demo": ports(search="nothing-here")}}, None),
        ("connect", "connect-on.png", "Button: a phone connected", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar()}}, ("left", 640)),
        ("connect", "connect-off.png", "Button: no phone connected", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar(phones=0)}}, ("left", 640)),
        ("connect", "connect-popup-on.png", "Popup: connected", {"mod": "connect", "width": 320, "height": 220, "props": {"demo": {**CONNECT, "phones": 1}}}, None),
        ("connect", "connect-popup-off.png", "Popup: not connected", {"mod": "connect", "width": 320, "height": 220, "props": {"demo": {**CONNECT, "phones": 0}}}, None),
        ("resources", "resources-normal.png", "Button: normal load", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar(load=(12, 48))}}, ("left", 640)),
        ("resources", "resources-amber.png", "Button: from 70%, amber", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar(load=(74, 81))}}, ("left", 640)),
        ("resources", "resources-red.png", "Button: from 90%, red", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar(load=(93, 96))}}, ("left", 640)),
        ("resources", "resources-popup.png", "Popup: per space and tab", {"mod": "resources", "width": 460, "height": 480, "props": {"demo": world()}}, None),
        ("usage", "usage-button.png", "Button: claude", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar()}}, ("left", 900)),
        ("usage", "usage-button-other.png", "Button: the shown tab runs claude-work", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar(shown="claude-work")}}, ("left", 900)),
        ("usage", "usage-button-full.png", "Button: week used up, 5h hidden", {"mod": "saved-status", "width": BAR_W, "height": 28, "props": {"demo": bar(accounts=FULL_WEEK)}}, ("left", 900)),
        ("usage", "usage-popup.png", "Popup: every account", {"mod": "usage", "width": 540, "height": 480, "props": {"demo": {"accounts": ACCOUNTS, "shown": "claude"}}}, None),
        ("usage", "usage-expired.png", "Popup: an expired login with Renew", {"mod": "usage", "width": 540, "height": 480, "props": {"demo": {"accounts": EXPIRED, "shown": "claude-work"}}}, None),
        ("files", "files-tree.png", "The tree: icons, changes and when each file was edited", {**FILES, "props": {"demo": {"root": PROJECT, "open": ["src"]}}}, None),
        ("files", "files-search.png", "Search: every file, names first", {**FILES, "props": {"demo": {"root": PROJECT, "query": "login"}}}, None),
        ("files", "files-read.png", "Read: code", {**FILES, "props": {"demo": {"root": PROJECT, "file": "src/api.ts"}}}, None),
        ("files", "files-markdown.png", "Read: Markdown rendered", {**FILES, "props": {"demo": {"root": PROJECT, "file": "README.md"}}}, None),
        ("files", "files-edit.png", "Edit: unsaved changes", {**FILES, "props": {"demo": {"root": PROJECT, "file": "README.md", "mode": "edit", "edited": README + EDITED}}}, None),
        ("files", "files-discard.png", "← with unsaved changes: asks first", {**FILES, "props": {"demo": {"root": PROJECT, "file": "README.md", "mode": "edit", "edited": README + EDITED, "confirm": True}}}, None),
        ("files", "files-inline.png", "Inline: changes against HEAD", {**FILES, "props": {"demo": {"root": PROJECT, "file": "src/login.ts", "mode": "inline"}}}, None),
        ("files", "files-split.png", "Split: old and new side by side", {**FILES, "width": 720, "props": {"demo": {"root": PROJECT, "file": "src/login.ts", "mode": "split"}}}, None),
        ("files", "files-menu-file.png", "Right-click a file", {"mod": "link-menu", "width": 240, "height": 210, "props": {"path": f"{CODE}/acme-web/src/login.ts", "files": True, "folder": False}}, None),
        ("files", "files-menu-folder.png", "Right-click a folder", {"mod": "link-menu", "width": 240, "height": 117, "props": {"path": f"{CODE}/acme-web/src", "files": True, "folder": True}}, None),
        ("links", "links-file.png", "A file", {"mod": "link-menu", "width": 260, "height": 180, "props": {"path": f"{CODE}/acme-web/README.md", "demo": {"folder": False}}}, None),
        ("links", "links-folder.png", "A folder", {"mod": "link-menu", "width": 260, "height": 140, "props": {"path": f"{CODE}/acme-web", "demo": {"folder": True}}}, None),
        ("graph", "graph-button.png", "Tab bar: Graph, in a git space", None, "tabbar"),
        ("graph", "graph-pane.png", "The commit graph", {"mod": "git-graph", "width": 420, "height": 640, "props": {"folder": REPO}}, None),
    ]


# ---- The window -----------------------------------------------------------------------------------

def do(cmd, args=None):
    a = ["herdr-app", "do", cmd] + ([json.dumps(args)] if args is not None else [])
    r = subprocess.run(a, capture_output=True, text=True)
    return json.loads(r.stdout or "{}")


def window():
    subprocess.run(["herdr-app", "shot", TMP], capture_output=True, check=True)
    with open(TMP, "rb") as f:
        return struct.unpack(">II", f.read(24)[16:24])


try:
    from PIL import Image
except ImportError:
    Image = None
FFMPEG = shutil.which("ffmpeg")
if not FFMPEG and not Image:
    sys.exit("shots.py needs ffmpeg or Pillow (pip install pillow)")


def crop(file, x, y, w, h):
    if FFMPEG:
        subprocess.run([FFMPEG, "-loglevel", "error", "-y", "-i", TMP, "-vf", f"crop={w}:{h}:{x}:{y}", os.path.join(OUT, file)], check=True)
    else:
        Image.open(TMP).crop((x, y, x + w, y + h)).save(os.path.join(OUT, file))


def row(y, W):
    if FFMPEG:
        raw = subprocess.run([FFMPEG, "-loglevel", "error", "-i", TMP, "-vf", f"crop={W}:1:0:{y}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                             capture_output=True, check=True).stdout
        return [raw[i:i + 3] for i in range(0, len(raw), 3)]
    im = Image.open(TMP).convert("RGB")
    return [bytes(im.getpixel((x, y))) for x in range(W)]


def measure_scale():
    """Physical pixels per layout pixel: an empty dialog of known width, measured in a shot of the window."""
    width = 400
    pane = do("pane.split", {"direction": "right", "mod": "stage", "props": {"open": {"mod": "stage", "width": width, "height": 200}}}).get("pane")
    time.sleep(1.0)
    W, Hh = window()
    do("overlay.close")
    if pane:
        do("pane.close", {"pane": pane})
    line = row(Hh // 2, W)
    mid = W // 2
    left = right = mid
    while left > 0 and line[left - 1] == line[mid]:
        left -= 1
    while right < W - 1 and line[right + 1] == line[mid]:
        right += 1
    return max(1, round((right - left + 1) / width * 4) / 4)


def make_repo():
    shutil.rmtree(os.path.dirname(REPO), ignore_errors=True)
    os.makedirs(REPO)
    env = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}
    git = lambda *a, **kw: subprocess.run(["git", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", *a], cwd=REPO, env={**env, **kw}, capture_output=True, check=True)
    git("init", "-q", "-b", "main")
    start = int(time.time()) - len(HISTORY) * 9 * 3600
    on, made = "main", {"main"}
    for n, (who, subject, branch, merge, tag) in enumerate(HISTORY):
        name, email = PEOPLE[who]
        when = f"{start + n * 9 * 3600} +0000"
        who_env = {"GIT_AUTHOR_NAME": name, "GIT_AUTHOR_EMAIL": email, "GIT_COMMITTER_NAME": name, "GIT_COMMITTER_EMAIL": email,
                   "GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}
        if branch != on:
            if branch not in made:
                git("checkout", "-q", "main")
            git("checkout", "-q", *([branch] if branch in made else ["-b", branch]))
            on = branch
            made.add(branch)
        if merge:
            git("merge", "-q", "--no-ff", "-m", subject, merge, **who_env)
        else:
            # One file per commit, so merges never conflict.
            with open(os.path.join(REPO, f"change-{n:02}.md"), "w") as f:
                f.write(f"{subject}\n")
            git("add", "-A")
            git("commit", "-q", "-m", subject, **who_env)
        if tag:
            git("tag", tag)
    git("checkout", "-q", "main")


# The Files panel's mock project: committed files, then one file changed and one added, edited at made-up times.
README = """# acme-web

The Acme storefront: product pages, checkout and the account area.

## Run it

```sh
npm install
npm run dev
```

## Layout

- `src/` the app: pages, the API client and login
- `tests/` unit tests, run with `npm test`
"""
EDITED = "\n## Deploy\n\nMerges to `main` deploy to staging; tags deploy to production.\n"
PROJECT_FILES = {
    "README.md": README,
    "package.json": '{\n  "name": "acme-web",\n  "version": "1.2.0",\n  "scripts": { "dev": "vite", "test": "vitest" }\n}\n',
    "tsconfig.json": '{\n  "compilerOptions": { "strict": true, "target": "ES2022" }\n}\n',
    "src/api.ts": """const BASE = "https://api.acme.test";

export async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { credentials: "include" });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

export async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });
  if (!res.ok) throw new Error(`POST ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}
""",
    "src/login.ts": """import { post } from "./api";

export type Session = { user: string; expires: number };

export async function login(email: string, password: string): Promise<Session> {
  return post<Session>("/session", { email, password });
}

export function expired(session: Session): boolean {
  return Date.now() > session.expires;
}
""",
    "src/main.ts": 'import { mountStore } from "./store";\n\nmountStore(document.getElementById("app")!);\n',
    "src/store.ts": 'export function mountStore(root: HTMLElement) {\n  root.textContent = "Acme";\n}\n',
    "tests/login.test.ts": 'import { expired } from "../src/login";\nimport { test, expect } from "vitest";\n\ntest("past sessions are expired", () => {\n  expect(expired({ user: "jo", expires: 0 })).toBe(true);\n});\n',
}
LOGIN_CHANGED = """import { post } from "./api";

export type Session = { user: string; expires: number };

const RETRIES = 2;

export async function login(email: string, password: string): Promise<Session> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await post<Session>("/session", { email, password });
    } catch (error) {
      if (attempt >= RETRIES) throw error;
    }
  }
}

export function expired(session: Session): boolean {
  return Date.now() >= session.expires;
}
"""
CHART = 'export function hourly(points: number[]): string {\n  return points.map((p) => "▁▂▃▄▅▆▇█"[Math.min(7, Math.floor(p / 13))]).join("");\n}\n'
AGES = {"README.md": 3 * 3600, "package.json": 9 * 86400, "tsconfig.json": 40 * 86400, "src/api.ts": 2 * 86400,
        "src/login.ts": 5 * 60, "src/chart.ts": 20, "src/main.ts": 12 * 86400, "src/store.ts": 6 * 3600, "tests/login.test.ts": 4 * 86400}


def make_project():
    shutil.rmtree(os.path.dirname(PROJECT), ignore_errors=True)
    os.makedirs(PROJECT)
    env = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1", "GIT_AUTHOR_NAME": "You",
           "GIT_AUTHOR_EMAIL": "you@example.com", "GIT_COMMITTER_NAME": "You", "GIT_COMMITTER_EMAIL": "you@example.com"}
    git = lambda *a: subprocess.run(["git", "-c", "commit.gpgsign=false", *a], cwd=PROJECT, env=env, capture_output=True, check=True)
    def put(path, text):
        os.makedirs(os.path.dirname(os.path.join(PROJECT, path)), exist_ok=True)
        open(os.path.join(PROJECT, path), "w").write(text)
    for path, text in PROJECT_FILES.items():
        put(path, text)
    git("init", "-q", "-b", "main")
    git("add", "-A")
    git("commit", "-q", "-m", "Acme storefront")
    put("src/login.ts", LOGIN_CHANGED)
    put("src/chart.ts", CHART)
    now = time.time()
    for path, age in AGES.items():
        os.utime(os.path.join(PROJECT, path), (now - age, now - age))


# ---- Shots ----------------------------------------------------------------------------------------

def main():
    only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
    os.makedirs(OUT, exist_ok=True)
    manifest_file = os.path.join(HOME, "mods/features/shots.json")
    manifest = json.load(open(manifest_file)) if os.path.exists(manifest_file) else {}

    do("layout.show", {"id": "main"})
    do("layout.hide", {"id": "features"})
    time.sleep(2)

    shots = [s for s in staged() if not only or s[0] == only]
    for feature in {s[0] for s in shots}:
        manifest[feature] = [x for x in manifest.get(feature, []) if x["file"] not in {s[1] for s in shots}]
    if any(s[0] == "graph" for s in shots):
        make_repo()
    if any(s[0] == "files" for s in shots):
        make_project()
    scale = measure_scale()
    print("scale", scale)

    for feature, file, caption, spec, how in shots:
        if how == "tabbar":
            # The real tab bar's right end while a space in the mock repo is shown, then the space that was shown.
            was = next((sp["id"] for sp in json.loads(subprocess.run(["herdr-app", "ls"], capture_output=True, text=True).stdout)["spaces"] if sp["active"]), None)
            made = do("space.new", {"folder": REPO, "name": "acme-web", "machine": ""}).get("space")
            time.sleep(2.5)
            W, Hh = window()
            if made:
                do("space.close", {"id": made, "confirmed": True})
            if was:
                do("space.select", {"id": was})
            w, h = round(300 * scale), round(42 * scale)
            crop(file, W - w, 0, w, h)
            manifest[feature].append({"file": file, "caption": caption, "w": 300, "h": 42})
            print("shot", file)
            continue
        pane = do("pane.split", {"direction": "right", "mod": "stage", "props": {"open": spec}}).get("pane")
        time.sleep({"git-graph": 2.5, "saved-files": 4.0}.get(spec["mod"], 1.0))
        W, Hh = window()
        do("overlay.close")
        if pane:
            do("pane.close", {"pane": pane})
        w = W if spec["width"] == 1 else round(spec["width"] * scale)
        h = round(spec["height"] * scale)
        x, y = (W - w) // 2, (Hh - h) // 2
        if how and how[0] == "left":
            w = round(how[1] * scale)
        elif how and how[0] == "right":
            x, w = x + w - round(how[1] * scale), round(how[1] * scale)
        crop(file, x, y, w, h)
        manifest[feature].append({"file": file, "caption": caption, "w": round(w / scale), "h": round(h / scale)})
        print("shot", file)

    os.remove(TMP)
    order = {s[1]: i for i, s in enumerate(staged())}
    for k in manifest:
        manifest[k].sort(key=lambda x: order.get(x["file"], 999))
    json.dump(manifest, open(manifest_file, "w"), indent=1)
    open(os.path.join(HOME, "mods/features/shots.js"), "w").write(
        "// Written by shots.py: each feature's screenshots in mods/features/shots/.\nexport const SHOTS = " + json.dumps(manifest, indent=1) + ";\n")


if __name__ == "__main__":
    main()
