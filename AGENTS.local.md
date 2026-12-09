# Local setup

**Rule for agents:** every change you make to Herdr (a layout, a mod, keys,
settings, shared state the mods use) gets documented in this file in the same
task. Describe what exists now: files, data and behaviour.

Custom features built on top of the Herdr app. Shipped layouts and mods are
read-only, so every feature here is a clone or a new mod.

## Saved spaces

The sidebar lists saved spaces, Orca style: folders that stay in the list even
when nothing is open in them.

- **Layout:** `layouts/saved-spaces.json`, a clone of `main` whose `spaces`
  block uses the `saved-spaces` mod, with the clones below in place of
  `tabs`, `menu`, `workspace-status` and the sidebar footer's
  `workspace-chrome`. Its `panel-body` holds the `files` and `graph`
  blocks.
- **Keys:** `keys.json` is per computer. `keys.macos.json` and
  `keys.linux.json` are the tracked copies: copy the one for the computer to
  `keys.json`, and copy edits back. macOS uses Cmd; Linux keeps off Super
  (Omarchy's Hyprland takes it) and uses Ctrl-Shift, Ctrl-Alt and Alt.
  Cmd-T (Ctrl-Shift-T on Linux) runs `saved-tabs.new-tab` and Cmd-P
  (Ctrl-Shift-Space on Linux) runs `mod.open:saved-picker`.
- **Mods:**
  - `mods/saved-spaces/`: the sidebar list, a clone of `spaces`.
  - `mods/saved-spaces-menu/`: the + menu, the right-click menus (spaces,
    groups, tabs, worktrees), the group picker and the colour picker.
  - `mods/saved-tabs/`: the tab bar, a clone of `tabs`. Its + opens
    `saved-new-menu`, its right-click opens `saved-menu`; it runs the key
    command `saved-tabs.new-tab`. Its panel buttons are Files and Graph.
  - `mods/saved-new-menu/`: the tab bar's + menu, a clone of `new-menu`:
    Terminal, Markdown File (opens `md-new` for the shown space's folder,
    see Markdown files), Start an agent (less the agents switched off in
    Harnesses; the heading hides when none is left), New space, New
    worktree…, Open worktree….
  - `mods/saved-menu/`: tab and terminal right-click menu, a clone of
    `menu` (the layout's `terminal_menu`).
  - `mods/saved-picker/`: Cmd-P picker, a clone of `picker`.
  - `mods/saved-status/`: the status bar, a clone of `workspace-status`,
    with a Hotkeys button left of the commands hint, the Connect, CPU · Mem and Usage buttons, and the Keep awake and Ports buttons.
  - `mods/saved-spaces-dialog/`: the Delete, Close, Rename, New group,
    Rename group, Delete group and Delete worktree dialogs.
  - `mods/saved-folders/`: the folder browser a machine header's **+**
    opens (props `{ machine }`).
  - `mods/saved-agents/`: the Agents list, a clone of `agents`. Its
    block (`agents`) is as tall as its rows, up to a third of the
    `sidebar-lists` column it shares with the spaces list; past that it
    scrolls. It sets its height with `layout.resize` and a weight, so its
    share holds when the window resizes.
  - `mods/saved-chrome/`: the sidebar footer, a clone of
    `workspace-chrome` (the `sidebar-footer` block, props `{ footer: true }`):
    Settings (with an accent dot while an app update is ready) and Add
    machine (`machine-add`); on the rail, their icons with tooltips.
    Settings opens `saved-settings-menu`.
  - `mods/saved-settings-menu/`: the Settings menu (popup, 200×72):
    Herdr settings… (`app.settings`) and Harnesses… (see Harnesses).
- **Data:** `shared("saved.spaces")`, stored in `shared.json`:
  `[{ id, name, folder, machine, space, opening, openAt, group }]`. `machine`
  is the machine the space opens on, null or absent for this computer. `space` is the id of the live
  Herdr space opened for the entry, or null. `opening` is set while a new
  space is starting and cleared once the sidebar links it (10 s limit).
  The sidebar links an entry only to a space that appeared after `opening`
  was set, never to a space that already existed. An entry on another
  machine keeps its link while that machine's layout isn't ready. `openAt` is the folder the
  space is opening in when that is one of its worktrees, else null; the new
  space must be in that folder to be linked.
  `group` is a group id, or null/absent for an ungrouped space.
  Groups: `shared("saved.groups")`: `[{ id, name, color, folded, machine }]`, in
  display order. `color` is a palette name (`ansi1`–`ansi6`). `machine` is
  the machine the group belongs to, null or absent for this computer.
  Avatar colors use `shared("space.colors")`, keyed by entry id.
  Open spaces only: `shared("saved.openOnly")`, true while on.
  Machines that are down: `shared("machines.down")`: names of machines whose
  core reports `unreachable` or `needs_login` (`hc machine ls`, every 5 s,
  written by `saved-spaces`).
  Multi-selection: `shared("saved.selection")`: `["e:<entry id>" | "s:<space id>"]`;
  keys for spaces that no longer exist are dropped automatically.

### Behaviour

- **+** opens a menu: "Home (~)" (hidden while a space at home is saved) or "Add Folder(s)" (the folder picker, several folders at once: `osascript` on macOS, `zenity` on Linux; each becomes its own space).
  The new space is named after the folder (`~` for home) and opens a
  terminal there.
- The filter icon left of **+** toggles open spaces only
  (`shared("saved.openOnly")`, lit while on): the saved spaces with
  something open, in sidebar order, then the unsaved ones, as one list
  without group cards or the **Not saved** divider.
- Ungrouped saved spaces are listed first, then groups as cards, then
  **Not saved**. Drag reorders spaces within their own group (or among the
  ungrouped ones) on the same machine; spaces never drag between groups or machines.
- Once another machine is known, the list has a section per machine, this
  computer first: a header (name, **+**, a dot green while connected, a
  chevron that folds the section), that machine's saved spaces and its own
  groups (empty ones too), then **Not saved** and its other spaces. A machine with
  no spaces shows **New space there**.
- A connected remote machine's header shows, right after its name, its
  CPU and memory use (a chip icon and `12%`, a memory icon and `40%`; amber from 70%, red from 90%;
  CPU is the busy share of `/proc/stat` since the last check, memory
  MemTotal less MemAvailable, so Linux machines only), its root
  filesystem's use (a drive icon and `48%`, amber from 80%, red from
  90%) and its average ping (`52 ms`, amber from 150, red from 300); hover
  for free space and how many samples. `saved-spaces` times one
  `hc exec --on <machine>` per machine (`df -P /`, `/proc/stat`'s first
  line, `/proc/meminfo`), every 5 s for the first
  minute after it starts, then every 30 s; ping is the average of the last
  10 round trips. Hidden on the rail and while the machine isn't connected.
- A machine header's **+** opens the folder browser: that machine's
  folders from its home, a path box (Enter goes to the typed folder, `~`
  works), `..` to go up, and **Add <folder>**, which saves the folder on
  that machine and opens a space there (an already saved one opens
  instead); opened from a group's menu, the new space joins that group. **Save** in an open space's right-click menu saves it on its
  machine. Open in Finder is left out for spaces on other machines.
- A group card has a title bar with a coloured dot, its name and a count.
  Click the title to fold or unfold it. Drag the title to reorder groups.
  Each group belongs to one machine. Right-click it: Add Folder(s) (adds
  the new spaces straight into the group; on another machine's group, Add
  Folder opens that machine's folder browser), Rename group, Change colour… (Teal, Orange, Blue, Purple,
  Green, Pink), Close all spaces… (when any are open; asks first, they
  stay saved), Delete group…. A new group gets the least-used colour.
- Delete group asks: Move spaces out (they become ungrouped) or Delete
  spaces too (closes everything open in them).
- A saved space with nothing open is dimmed. Clicking it opens a terminal in
  its folder. Clicking one that is open switches to it.
- An open space (saved or not) with 2 or more tabs shows its tab count on the right
  and no branch on its own row (each tab shows its branch). Click the count to
  unfold a list of its tabs below the row (4px apart). Each tab shows its
  program icon, its label as the tab bar labels it, its git branch (the
  branch where its terminal is now, as a bordered tag cut to 10 characters),
  and its agent status as the Agents list draws it (spinner, ring, dot,
  Needs you); click a tab to show it. Hovering a cut branch shows it whole:
  the tag widens to the full name when it fits beside the rest of the row,
  else a row slides open under the row with the full name (height and
  opacity). Both take 120 ms; there is no tooltip. Two hidden copies of the
  tag's text report its cut and full widths once drawn; until then they are
  estimated at about 6.3px a character.
  Right-click a tab: Copy path (its terminal's current folder), Copy
  branch (when it has one), Open in Finder (Open in Files on Linux). Which rows are unfolded is not saved.
- After its name, a space row shows its repo when the name doesn't say it,
  its branch as the same bordered tag as tabs (cut to 10 characters and
  hovered as on tabs; left out when it is master or main, when the name says
  it, or with 2 or more tabs), and commits ahead (↑) and behind (↓).
- An open space with one tab shows that tab's agent status at the right of
  its row, as the Agents list draws it.
- A saved space (open or dimmed) in a git repo with other worktrees (from
  `git worktree list`, less its saved folder and missing ones)
  shows their count and a branch icon, left of the tab count. Click it to
  unfold them below the row: branch icon, folder name, branch tag (cut and
  hovered as on tabs). A worktree with a tab in it (a terminal in its folder
  or below) is lit; clicking it shows that tab (the active one if it is
  there). Clicking one without a tab opens a new tab in this space in its
  folder; on a dimmed space it opens the space with its first
  terminal there. A row unfolds either its tabs or its worktrees, not both.
  Right-click a worktree: Close (when it has tabs: closes them), Delete….
  Delete asks first, with an "Also delete branch <name>" checkbox (unticked).
  It runs `git worktree remove`, then closes its tabs, then `git branch -d`
  when ticked. If git refuses, its error shows in the dialog with Cancel and
  Delete anyway (`--force`; for the branch, `-D`).
- Right-click a saved space: Copy path, Open in Finder (Open in Files on Linux), Rename, Add to group… (Move to
  group… when grouped), Remove from group (when grouped), Close (when
  open: closes its tabs and keeps it saved, dimmed), Delete…. The group
  picker lists Create new group… (the new group belongs to the space's
  machine) and the other groups on the space's machine. Delete asks first,
  removes it from the list and closes everything open in it.
- A machine is down while `shared("machines.down")` lists it or its
  `machines()` layout is `unavailable`. While it is down, its spaces are left
  out of the sidebar (its header stays, showing its state), its saved spaces
  show dimmed, and its agents are left out of the Agents list
  (`saved-agents`). They come back once the machine is connected. If the
  shown space is on that machine, the sidebar shows the first open space in
  sidebar order instead (this computer first: saved spaces, ungrouped then by
  group, then unsaved ones).
- Spaces not in the saved list (made by New worktree, agents, scripts) are
  listed under **Not saved**, which is hidden when there are none. Right-click: Save, Copy path, Open in Finder (Open in Files on Linux), Rename, Close….
  Close asks first.
- New tabs start in their space's folder (a saved space's folder, else
  the space's own), never where the focused terminal has cd'd to. A space
  at home (~) keeps Herdr's default: the focused terminal's folder. This
  covers the tab bar + menu, Cmd-T, tab right-click New tab and the Cmd-P
  picker; each cloned mod wraps `run` with this rule. Splits (Cmd-D,
  Cmd-Shift-D, pane header, right-click) keep Herdr's default.
- Only one saved space may be at home (~). + > Home (~) or Add Folder(s)
  on the home folder shows that saved space instead of adding another,
  and Save is not offered for a space at home while one is saved.
- Paths show nowhere on hover. Copy path is the way to get them.
- Shift-click a space (saved or unsaved) to add it to the selection, or to
  take it out again; selected rows get an accent outline. A plain click
  clears the selection. With more than one selected, right-clicking any
  space opens the bulk menu: Save N (unsaved ones), Move N to group… (only when they are all on one machine),
  Remove from group, Close N… (asks first), Delete N… (saved ones, asks
  first). Each bulk action clears the selection.
- Dialogs: Enter runs the main action, Esc cancels. Delete group has two
  actions: ←/→ or Tab moves the highlight (outlined; the other fades) and
  Enter runs the highlighted one. Menus close before opening a dialog so
  the dialog keeps the keyboard.

## Hotkeys

The status bar's **Hotkeys** button (left of "⌘⇧P commands", with a divider
between them) opens a popup of the hotkeys worth knowing, in two columns:
Tabs and Panes; Spaces, Agents and App. Keys are read live from
`keys.json`, so rebinding updates it, and unbound actions are left out.
"All keybinds…" opens Herdr's full list. Esc closes it.

- **Mod:** `mods/hotkeys/` (popup, 600×400), opened from `saved-status`.
- **Clipboard keys:** in a terminal, `keys.json` binds Ctrl-Shift-C to
  `terminal.copy` and Ctrl-Shift-V to `terminal.paste`. On Omarchy, Hyprland
  takes Super+C and Super+V and sends those two chords to windows tagged
  `terminal`; `~/.config/hypr/hyprland.lua` gives `herdr-app` that tag.

## Harnesses

The sidebar footer's **Settings** opens a menu: Herdr settings… (Herdr's
settings window) and Harnesses…. Harnesses… opens a popup (320 wide, as tall
as its list up to 480) titled Harnesses, "Agents offered in the + menu": a
row per agent `knownAgents()` lists on this computer, each with its icon,
its name (dim, with "not installed", when it isn't installed) and a switch,
on by default. Switching one off leaves it out of the tab bar's + menu
(`saved-new-menu`). Esc closes.

- **Mods:** `mods/saved-chrome/` (the footer), `mods/saved-settings-menu/`
  (the menu), `mods/harnesses/` (the popup).
- **Data:** `shared("harnesses.off")`: the program keys of the agents
  switched off (`["codex"]`). `shared("new-menu.agents")`:
  `{ <machine or "">: knownAgents() }`, the last list each machine gave,
  shown while `saved-new-menu` and `harnesses` check again.

## Keep awake

The status bar's **Keep awake** button (left of Hotkeys, with a divider
between them): a coffee cup, the mode (On, Agent or Off) and a dot, green
while the Mac is being kept awake. It opens a popup: Keep computer awake,
with the mode and "· Active" while it is kept awake, and On (keep this
computer awake continuously), Agent (stay awake while an agent is working)
and Off (allow normal system sleep behavior). ↑/↓ move, Enter picks, Esc
closes. The mode is `shared("awake.mode")`, Off by default.

`saved-status` checks every 3 s (`mods/saved-status/awake.js`): while On, or
Agent with any agent working, it runs `/usr/bin/caffeinate -i -s -w <Herdr
app pid>` on macOS, or on Linux `systemd-inhibit --what=idle:sleep` holding
`tail --pid=<Herdr app pid>` (either ends when Herdr quits), else it stops
that process. Whether
it runs is `shared("awake.active")`.

With Omarchy, its coffee icon (the `~/.local/state/omarchy/indicators/stay-awake`
switch, set with `omarchy-toggle-idle`) mirrors whether Herdr keeps the computer
awake. Switching the icon sets the mode: lit is On, unlit is Off. An icon lit
when Herdr starts turns the mode On. The icon stays as it is when Herdr quits.

- **Mod:** `mods/awake/` (popup, 260×196, and `coffee.svg`), opened from `saved-status`.

## Ports

The status bar's **Ports** button (right of Keep awake, with a divider
on each side): a plug and how many TCP ports are listening (`lsof`, counted
by port), read every 3 s by `saved-status`.

It opens the Ports popup, refreshed every 3 s: listening TCP ports and open
UDP ports (`lsof -nP`) with their processes (`ps`). Header: ports,
processes and favorites counts, and when it last updated. A search box
(process name, path or pid) and a ports box ("3000-3999", "5432", or several
separated by commas). Chips: TCP and UDP (TCP on by default), ★ (favorites
only), addresses (All addresses, Local only, Network; click cycles), Sort by
Name, PID or Port, and ascending or descending.

Favorites (`shared("ports.favorites")`: [port]) list first: star, port, and
the process holding it (green dot, name, pid) or "offline", with Open and
Copy. Then processes: name (the executable's file name), pid, its first
three ports (+N more), the Herdr space and tab it runs in when it was
started from a Herdr terminal (the space's avatar and "space › tab", found
by walking its parent processes to a terminal's shell), and a Network tag when
it listens on all addresses (reachable from other devices). Expanding a process lists its addresses, each
with a star, Open (`http://localhost:<port>` in the browser), Copy
(`localhost:<port>`) and End (stops the process with `kill`; press it twice).

Keys, while not typing: ↑/↓ or j/k move, space expands, enter opens, f
favorites, x ends (twice), c copies, / search, p ports box, t TCP, u UDP,
a addresses, s sort, d direction, r refresh, Esc closes. In a box, Esc,
↓ or Enter go back to the list. The footer lists the keys, or what just
happened.

- **Mod:** `mods/ports/` (popup, 640×560, and `plug.svg`), opened from `saved-status`.

## Connect

The status bar's **Connect** button (right of the agents count, with a
divider between them) opens a popup with what the Herdr mobile app needs to
connect to this Mac. On top, Phone: a green dot and Connected (or "N
connected") while an SSH session runs `herdr-core connect` (or `hc connect`) (what the app runs), else a red dot and Not connected. The button's text is
green or red the same way. `saved-status` checks every 3 s from `ps`
(`mods/saved-status/linked.js`) and shares the count as
`shared("connect.phones")` for the popup. Below: Machine (the computer name), Wi-Fi IP (`en0`),
Tailscale IP, Username, and Port (the SSH port from `sshd_config`, else 22,
marked "Remote Login is off" when nothing answers on it). Click a row to
copy its value. Esc closes.

- **Mod:** `mods/connect/` (popup, 320×220), opened from `saved-status`.

## Resources

The status bar's **CPU · Mem** button (right of Connect, with a divider
between them) shows the Mac's CPU and memory load as percentages; each number
turns amber from 70% and red from 90%. `saved-status` reads them every 3 s
(`mods/saved-status/load.js`: CPU is every process's `ps` share over the
core count; memory is app memory, wired and compressed from `vm_stat` over
the total. On Linux, CPU is the busy share of `/proc/stat` since the last
read; memory is MemTotal less MemAvailable from `/proc/meminfo`) and shares
them as `shared("resources.mac")`.

The button opens the Resources popup, a view only, refreshed every 2 s while
open. On top: the Mac's CPU and memory (used / total GB), then memory by kind
(Herdr, Agents: tabs running an agent, Other terminals) as a legend and a
stacked bar. Below, CPU and memory laid out like the sidebar: ungrouped saved
spaces, then groups as cards (never folded), then Not saved, each space with
its tabs under it (program icon and label as the sidebar draws them). Spaces
with nothing open are left out. A tab's use is each of its terminals' shell
(pid from `hc get`) and everything under it; a tab's CPU is its share of
the whole Mac (`ps` per-core figures over the core count; on Linux, its share of all cores' time since the last refresh, from `/proc/<pid>/stat` against `/proc/stat`). Last row: Herdr (app and core), the Herdr app and
herdr-core processes outside the terminals.

With another machine connected (its layout ready, not in
`shared("machines.down")`), the list has a section per machine, this computer
first: a header (name, the machine's CPU %, memory used / total GB), its saved
spaces and its own groups, its Not saved ones, and its herdr-core row. Another
machine is read there (`exec` with `on`), as on Linux: its CPU is the busy
share of `/proc/stat`, its memory MemTotal less MemAvailable, and each tab's
use its shells' process trees from `/proc/<pid>/stat` (pids from `hc get`).
Herdr, Agents and Other terminals count this computer's tabs only. Esc closes.

- **Mod:** `mods/resources/` (popup, 460×480), opened from `saved-status`.

## Claude usage

Claude Code accounts, each a shell alias with its own `CLAUDE_CONFIG_DIR`,
listed per machine in `usage.json` (below).

`saved-status` fetches every account's usage every 5 minutes, and soon after
the popup opens (`shared("usage.poll")`), from Anthropic's usage endpoint
(`api.anthropic.com/api/oauth/usage`) with the account's saved login from the
Keychain (the token goes to curl on stdin). It shares the result as
`shared("usage.accounts")`: per alias, email and plan (from the account's
`.claude.json`), `five`, `week` and `fable` (`{ pct, resets }`), `expired`,
`error` and `at` (when the numbers were fetched). An expired login is not
renewed by Herdr: its last numbers stay.

The status bar's **Usage** button (right of CPU · Mem, with a divider): the
Anthropic logo, then 5h % | time to reset | Wk % | time to reset, the
labels grey, the percentages coloured as the popup's bars, the times dim. The 5h part hides while
the week is at 100%. It shows the first account, or, while the shown tab runs Claude
Code, the account that Claude Code runs under (its `CLAUDE_CONFIG_DIR`),
with its alias before the numbers; shared as `shared("usage.shown")`.

The accounts are per machine, in `usage.json` (not in git):

```json
{ "accounts": [
  { "alias": "claude", "dir": null, "keychain": "Claude Code-credentials" },
  { "alias": "claude-two", "dir": ".claude-two", "keychain": "Claude Code-credentials-1a2b3c4d" }
] }
```

- `alias`: the shell alias that starts Claude Code with that account; the
  first account is the one shown when no tab runs Claude Code.
- `dir`: its `CLAUDE_CONFIG_DIR`, relative to home; `null` for the default `~/.claude`.
- `keychain`: macOS only, the login's Keychain entry
  (`security dump-keychain | grep "Claude Code-credentials"`). Elsewhere the
  login is read from `<dir>/.credentials.json`.

Without `usage.json` (or with no accounts in it) the button reads "Usage needs
setup" and the popup shows a prompt to give an agent, with Copy.

The popup has one card per account: alias, plan, "● in use here" on the
shown account, email with the time left on its login in brackets (27d from 10 days, then 7d 23h, then 16h 15min), and bars for 5 hours (time to reset), Week and Fable
week (reset day, time and countdown). Bars are green under 33%, amber under
67%, red above. An expired login shows "Login expired · numbers from HH:MM"
and **Renew**, which opens a new tab running `claude auth login` for that
account (Claude Code opens the browser; the tab closes when it ends). Esc closes.

- **Mod:** `mods/usage/` (popup, 540 wide, as tall as its accounts), opened from `saved-status`.

## Files panel

`mods/saved-files/`, a clone of `files`, is the `files` block in
`panel-body` of `layouts/saved-spaces.json`. It follows the focused pane's
folder.

- **Tree:** folders first, each row with its Material Icon Theme icon
  (`icons/`, `icons.js`, built by `icons.py` from the `material-icon-theme`
  npm package, MIT), and for a changed file `+added −removed` lines against
  HEAD and its letter (A new, M changed, D deleted, U conflict). A file shows
  when it was last edited: `now`, `5m`, `3h`, then the date (`18oct`), with
  the year when it isn't this year (`6jun25`).
- **Drag:** drag a file or folder row onto a terminal to type its quoted
  path there (no Enter). Claude Code turns a dropped image path into an
  attached image. Rows from another machine drag their remote path; a
  terminal on a different machine refuses them.
- **Search:** the box under the title matches every file in the folder
  (Git's list without ignored files, else `find` 12 levels deep), all
  words in the path, names first, 200 shown. Enter opens the first.
- **Viewer:** click a file to open it in the panel; ← goes back to the tree.
  It opens in Read: code syntax highlighted, Markdown rendered. Edit makes it
  editable (Markdown with soft wrap); a file on another machine has no Edit.
  A changed file also has Inline and Split: its changes against HEAD over the
  whole file, one column or old and new side by side. The title bar shows the
  file's name, its folder (hidden whole when it can't fit beside the name),
  its changes, the modes and full screen. When the modes would leave the name
  under 32 px, they fold into one button showing the current mode and a
  chevron; clicking it lists the modes in a menu below it (Esc or a click
  outside closes it). Full screen stays visible down to the panel's 280 px.
- **Editing:** edits carry between Read and Edit until saved. While the text
  differs from the file, a strip under the bar shows Unsaved · ⌘S (Ctrl+S on
  Linux). Cmd-S (Ctrl-S on Linux) saves; saving refuses when the file changed
  on disk since it was read, and says so in the strip. Read shows the first
  400 KB of a big file; Edit holds the whole file. With unsaved edits, ←
  asks "Discard unsaved changes?" with Cancel and Discard, and the panel
  stays on the file when focus moves to another folder. Images (PNG, JPEG, GIF, WebP, BMP, SVG, ICO;
  HEIC, TIFF and AVIF converted with `sips`) and PDFs (the first 50 pages
  through `pdftoppm`) fit the panel's width, from copies in `.cache/`.
  Pictures show for files on this computer only.
- **Reload:** the open file reloads when it changes on disk and has no
  unsaved edits; Read, Edit, Inline and Split show the new text in place,
  keeping their scroll and the find bar. A picture or PDF is converted
  again when it changes on disk. A file deleted while open shows "This file
  is no longer available", unsaved edits or not (the edits are dropped), and
  loads from disk if it comes back. On this computer `watchFolder`
  reports the change; on another machine the file's `cksum` is checked
  every 3 s while the panel shows and the window is visible
  (`followFile` in `doc.js`). A commit redraws Inline and Split.
- **Find:** Cmd-F (Ctrl-F on Linux) with a file open shows a find bar under
  the title bar: the field, "N of M" (or No matches), previous, next and
  close. Matches are case-insensitive. Enter and Shift-Enter step through
  them; Esc closes it. Read selects the current match in code, and paints
  the matches in rendered Markdown (the current one solid) and scrolls to
  it; Edit selects it; Inline and Split paint the matches on the diff lines
  and scroll to the current one. The query stays when the mode changes.
- **New file:** the file-plus icon in the tree's title bar (left of full
  screen) opens `md-new` (see Markdown files) for the
  panel's folder, on its machine, in the shown space.
- **Mermaid:** in rendered Markdown (the viewer's Read and `md-tab`),
  each ```` ```mermaid ```` fence shows as a diagram, as wide as it is
  drawn, narrowed to fit the view. Above it, Code switches to the
  fence's text (then Diagram switches back; not saved) and Copy copies that
  text; it reads Copied for 1.5 s after. `mmdr` (`cargo install
  mermaid-rs-renderer`, found in `~/.cargo/bin` or PATH) draws it on this
  computer, for files on other machines too, in its `dark` theme in dark
  mode and `default` in light. Each diagram is drawn once per theme and
  text, cached as `<mod>/.cache/mermaid/<theme>-<hash>.svg`. "Drawing
  diagram…" shows meanwhile; if `mmdr` refuses, its error shows above the
  fence's text. Find skips the text inside diagrams.
- **doc.js:** find, rendered Markdown, Mermaid diagrams, saving and following a file, shared
  with `md-tab`. `mods/saved-files/doc.js` and `mods/md-tab/doc.js` are
  kept identical: Herdr loads a mod's modules only from its own folder.
- **Full screen:** the icon at the top right hides `main` and gives `panel`
  the whole width (its max is 6000); again restores its width. Closing the
  panel ends it.
- **Right-click** a file on this computer: Copy path, Open in viewer, Open
  in viewer in new tab, Open (the system default app), Open in vim (a new tab) and Open in Finder (the
  file selected in its folder; Open in Files on Linux), as in the link menu.
  Right-click a folder: Copy path and Open in Finder (Open in Files on
  Linux). The menu is `link-menu` with props `{ path, files: true, folder }`.

## Markdown files

A Markdown file as a tab of its own.

- **New:** + in the tab bar > Markdown File (under Terminal; the shown
  space's folder) or the Files tree's New file icon (the panel's folder)
  opens the New Markdown file dialog: the folder (`~` for home on this
  computer), a name field with `.md` after it until the name ends in
  `.md`, and Cancel and Create. Folders in the name (`notes/kickoff`)
  are created. A name that is an existing file opens that file unchanged;
  one that is a folder is refused, the error shown under the field. Create
  opens the file as a new tab named after it, in that space. Enter creates,
  Esc cancels.
- **The tab:** a title bar with the Markdown icon, the file's name, its
  folder and Read / Edit. The pane's header shows the file's name: an
  `md-tab` names its own pane after the file when it is the only `md-tab`
  pane in its tab and the pane has no name. In a tab with two or more
  `md-tab` panes, a click in one names its pane after its file when the
  pane has no name. It opens in Read (rendered Markdown); an empty
  file opens in Edit (Markdown with soft wrap). Edits carry between Read and
  Edit until saved. While the text differs from the file, a strip under the
  bar shows Unsaved · ⌘S (Ctrl+S on Linux); Cmd-S (Ctrl-S on Linux) saves,
  and refuses when the file changed on disk since it was read, saying so in
  the strip. Cmd-F (Ctrl-F on Linux) shows the Files panel's find bar.
  Without unsaved edits, the tab reloads when the file changes on disk
  (`watchFolder` on this computer; on another machine its `cksum`, every
  3 s while an `md-tab` pane is in the shown tab). A file deleted while
  open shows "This file is no longer available", unsaved edits or not (the
  edits are dropped), and loads from disk if it comes back.
- **Other machines:** the file is read there and saved by a shell there,
  which replaces it only while its `cksum` matches the text that was read.
- **Mods:** `mods/md-new/` (dialog, props `{ folder, machine, space }`:
  the folder the file goes in, its machine, null for this computer, and
  the space to open it in, null for the shown one) and `mods/md-tab/`
  (props `{ file, machine }`), with `doc.js` shared with `saved-files`.

## Link menu

Cmd-click a file or folder path in a terminal to open a menu. A folder:
Copy path, Open in Finder (Open in Files on Linux), Open in terminal (a new tab in the current
space, in that folder). A file: Copy path, Open in viewer (shows the Files
panel with the file open in its viewer), Open in viewer in new tab, Open (the
system default app), Open in vim (a new tab in the current space running vim on
it, in its folder; the tab closes when vim quits), Open in Finder (the
file selected in its folder; on Linux, Open in Files opens its folder).
A path in a terminal on another machine: Copy path, and for a file Open in
viewer and Open in viewer in new tab. Herdr gives no path for those, so `link.js` takes it from the clicked
text (less `file://host`, punctuation and quotes around it, and a `:line`,
`:line:column` or `#L…` end), relative
to that terminal's folder, and passes `{ path, machine }`.

- **Open in viewer:** sets `shared("files.open")` `{ path, machine, at }`
  and shows the panel's `files` block. `saved-files` opens the file within
  500 ms while the panel shows that machine (it follows the focused pane),
  as a path from the panel's folder (`../` when it is outside it); with
  unsaved edits it asks "Discard unsaved changes?" first. Requests older
  than 10 s when first seen are ignored.
- **Open in viewer in new tab:** a new tab in the current space, named after
  the file, whose only pane is `saved-files` with props `{ file, machine }`.
  That copy shows the file in the viewer (Read, Edit, Inline, Split, pictures
  and PDFs as in the panel), its tree is the file's folder instead of the
  focused pane's, ← goes to that tree, it has no Full screen icon and it
  ignores `shared("files.open")`. It names its pane after the file when it is
  the only `saved-files` pane in the shown tab and the pane has no name.
- **Mod:** `mods/link-menu/`. `mod.json` claims every file link;
  `link.js` opens the popup in `main.js`. A path it can't read passes to
  Herdr's default opener.
- **Layout:** listed in `link_handlers` in `layouts/saved-spaces.json`.

## Git graph

`mods/git-graph/`, from github.com/rabeeh-ta/herdr-git-graph (copied as
published). A commit graph of the focused terminal's repository, or a list of
the repositories in the focused folder. It runs `git`, `find` and `env` in
those folders, and at most once a day asks GitHub's public API for the mod's
latest release (`CHECK` in `update.js` turns that off). The tab bar's
**Graph** button, right of Files, opens it in the side panel: it is the
`graph` block in `panel-body` of `layouts/saved-spaces.json`, and
`saved-tabs` shows its button only while a terminal in the shown space is
in a git repository (hiding the panel if Graph was open). Open it as a pane:
`pane.split {direction: "right", mod: "git-graph", props: {folder}}`.

## Sync

`~/.config/herdr-app` is a git repo, shared between computers. `.gitignore` is an allowlist: `AGENTS.local.md`, `settings.json`, `keys.macos.json`, `keys.linux.json`, `themes/`, `layouts/saved-spaces.json`, and our mods by name. Herdr's shipped mods, `shared.json`, `usage.json`, `keys.json` and runtime files stay per computer. A new mod or layout we make gets its own `!` line in `.gitignore`. PDF previews need `pdftoppm` (`brew install poppler`).
