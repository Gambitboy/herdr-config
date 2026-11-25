// What the Features page lists: each feature built on top of Herdr. Screenshots come from shots.js (written by shots.sh).
export const FEATURES = [
  {
    id: "spaces", name: "Saved spaces",
    about: "Folders stay in the sidebar even when nothing is open in them. Group them, open their tabs and worktrees from the list, and act on several at once.",
    open: "The sidebar. + adds Home (~) or folders; the filter left of it shows open spaces only; right-click a space, group, tab or worktree for its menu.",
    keys: [["Shift-click", "select several spaces"], ["⌘T", "new tab in the space's folder"], ["⌘P", "find anything"]],
  },
  {
    id: "hotkeys", name: "Hotkeys",
    about: "The hotkeys worth knowing, read live from your key bindings.",
    open: "Status bar: Hotkeys.",
    keys: [["Esc", "close"]],
  },
  {
    id: "awake", name: "Keep awake",
    about: "Keeps the Mac awake: always (On), while an agent is working (Agent), or never (Off). The dot is green while it is kept awake.",
    open: "Status bar: the coffee cup.",
    keys: [["↑ ↓", "move"], ["Enter", "pick"], ["Esc", "close"]],
  },
  {
    id: "ports", name: "Ports",
    about: "Listening ports and the processes holding them, with the Herdr space and tab each was started from. Search, filter by port range, protocol and address, keep favorites, and open, copy or end.",
    open: "Status bar: the plug and port count.",
    keys: [["j k", "move"], ["Space", "expand"], ["Enter", "open"], ["f", "favorite"], ["x x", "end"], ["c", "copy"], ["/", "search"], ["p", "ports box"], ["t u", "TCP, UDP"], ["a", "addresses"], ["s d", "sort, direction"], ["r", "refresh"]],
  },
  {
    id: "connect", name: "Connect",
    about: "What the Herdr mobile app needs to connect to this Mac. Green while a phone is connected, red when not. Click a row to copy it.",
    open: "Status bar: Connect.",
    keys: [["Esc", "close"]],
  },
  {
    id: "resources", name: "Resources",
    about: "The Mac's CPU and memory load, amber from 70% and red from 90%. The popup breaks it down per space and tab, laid out like the sidebar.",
    open: "Status bar: CPU · Mem.",
    keys: [["Esc", "close"]],
  },
  {
    id: "usage", name: "Claude usage",
    about: "Usage for every Claude account: 5 hours, week and Fable week. The status bar shows the account the shown tab runs under. An expired login keeps its last numbers and offers Renew.",
    open: "Status bar: the Anthropic logo.",
    keys: [["Esc", "close"]],
  },
  {
    id: "markdown", name: "Markdown viewer",
    about: "Reads and edits a Markdown file in a pane. Cmd-S saves, and refuses when the file changed on disk.",
    open: "Cmd-click a .md path in a terminal, or right-click a .md file in Files: Open in viewer pane, or Open in viewer tab.",
    keys: [["⌘S", "save"]],
  },
  {
    id: "links", name: "Link menu",
    about: "A menu for file and folder paths in a terminal: copy, open, open in vim, Finder, a new terminal, or the Markdown viewer.",
    open: "Cmd-click a path in a terminal.",
    keys: [],
  },
  {
    id: "graph", name: "Git graph",
    about: "A commit graph of the focused terminal's repository, in the side panel. Installed from a community mod: github.com/rabeeh-ta/herdr-git-graph.",
    open: "Tab bar: Graph, shown while the space has a terminal in a git repository.",
    keys: [],
  },
];
