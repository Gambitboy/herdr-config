// Menus for the saved-spaces sidebar. Opened as a popup with props
// { kind: "add" } | { kind: "saved", entry } | { kind: "unsaved", space } | { kind: "bulk" } |
// { kind: "groups", entries } | { kind: "group", group } | { kind: "colors", group } |
// { kind: "tab", path, branch } | { kind: "tree", repo, path, branch, tabs }.
// props.demo: a sample { homeSaved } for the Features page's screenshots (the + menu as if Home were saved or not).
// ↑/↓ move, Enter runs, Esc closes.
// Saved spaces live in shared("saved.spaces"): [{ id, name, folder, machine, space, opening, group }] (machine: null on this computer);
// groups in shared("saved.groups"): [{ id, name, color, folded, machine }] (machine: null on this computer);
// the multi-selection in shared("saved.selection"): ["e:<entry id>" | "s:<space id>"].

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, spaces, panes, shared, setShared, home, exec, window } from "herdr";

const KEY = "saved.spaces";
const GROUPS = "saved.groups";
const SELECTION = "saved.selection";
const saved = () => shared(KEY) ?? [];
const groups = () => shared(GROUPS) ?? [];
// The groups of one machine (null: this computer).
const groupsOn = (m) => groups().filter((g) => (g.machine ?? null) === (m ?? null));
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const COLORS = [["Teal", "ansi6"], ["Orange", "ansi3"], ["Blue", "ansi4"], ["Purple", "ansi5"], ["Green", "ansi2"], ["Pink", "ansi1"]];
const newId = () => `ss${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const setGroup = (ids, group) => {
  const set = new Set(ids);
  setShared(KEY, saved().map((e) => (set.has(e.id) ? { ...e, group } : e)));
};
const clearSelection = () => setShared(SELECTION, []);
const dialog = (props, height = 210) => openOverlay({ mod: "saved-spaces-dialog", kind: "dialog", width: 420, height, props });
const popup = (props, height = 260) => openOverlay({ mod: "saved-spaces-menu", kind: "popup", width: 200, height, props });
const live = (id) => Boolean(id) && spaces().some((s) => s.id === id);

function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || (s.machine ? "" : home());
}

const base = (path) => path.replace(/\/+$/, "").split("/").pop();

// Only one saved space on this computer may be at home (~).
const savedHome = () => saved().find((e) => !e.machine && e.folder === home());

// Show a saved space: switch to it when open, else open a terminal in it.
function show(e) {
  if (live(e.space)) return run("space.select", { id: e.space });
  setShared(KEY, saved().map((x) => (x.id === e.id ? { ...x, opening: Date.now() } : x)));
  run("space.new", { folder: e.folder, name: e.name, machine: e.machine ?? "" });
}

function add(folder, group = null) {
  const existing = folder === home() && savedHome();
  if (existing) return show(existing);
  const name = folder === home() ? "~" : base(folder);
  setShared(KEY, [...saved(), { id: newId(), name, folder, space: null, opening: Date.now(), group }]);
  run("space.new", { folder, name, machine: "" });
}

// Spaces that may be saved: a space at home only while no saved space is at home, and only one of them.
function saveable(list) {
  let home_ = Boolean(savedHome());
  return list.filter((s) => {
    if (s.machine || place(s) !== home()) return true;
    if (home_) return false;
    home_ = true;
    return true;
  });
}

function save(list) {
  list = saveable(list).filter((s) => place(s));
  setShared(KEY, [...saved(), ...list.map((s) => ({ id: newId(), name: s.name, folder: place(s), machine: s.machine ?? null, space: s.id, opening: null }))]);
  for (const s of list) run("space.rename", { id: s.id, name: s.name });
}

// What the multi-selection holds now: saved entries, and unsaved live spaces.
function selection() {
  const keys = new Set(shared(SELECTION) ?? []);
  const entries = saved().filter((e) => keys.has(`e:${e.id}`));
  const linked = new Set(saved().map((e) => e.space));
  const loose = spaces().filter((s) => keys.has(`s:${s.id}`) && !linked.has(s.id));
  return { entries, loose };
}

// Herdr's pickFolder takes one folder, so the macOS picker runs through AppleScript,
// shown over the frontmost app (Herdr, which was just clicked), and the Linux picker through zenity.
const PICK_MAC = [
  'tell application (path to frontmost application as text) to set picked to (choose folder with prompt "Add Folder(s)" with multiple selections allowed)',
  'set out to ""',
  'repeat with f in picked',
  'set out to out & POSIX path of f & linefeed',
  'end repeat',
  'return out',
];

async function pickFolders() {
  const r = window()?.platform === "linux"
    ? await exec("zenity", ["--file-selection", "--directory", "--multiple", "--separator=\n", "--title=Add Folder(s)"], { timeout: 600000 })
    : await exec("osascript", PICK_MAC.flatMap((line) => ["-e", line]), { timeout: 600000 });
  if (r.code !== 0) return [];
  return r.stdout.split("\n").filter(Boolean).map((f) => f.replace(/\/+$/, "") || "/");
}

const chooseFolder = (group) => ["Add Folder(s)", "folder-plus", null, async () => {
  for (const folder of await pickFolders()) add(folder, group);
}];

// Opens a folder in the system's file manager: Files (xdg-open) on Linux, Finder on macOS.
const openInFiles = (folder) => window()?.platform === "linux"
  ? ["Open in Files", "folder", () => exec("xdg-open", [folder])]
  : ["Open in Finder", "folder", () => exec("open", [folder])];

function items(p) {
  switch (p.kind) {
    case "add":
      return [...((p.demo ? p.demo.homeSaved : savedHome()) ? [] : [["Home (~)", "plus", () => add(home())]]), chooseFolder(null)];
    case "saved": {
      const e = saved().find((x) => x.id === p.entry.id) ?? p.entry;
      const grouped = groups().some((g) => g.id === e.group);
      return [
        ["Copy path", "files", (cx) => cx.write_to_clipboard(e.folder)],
        ...(e.machine ? [] : [openInFiles(e.folder)]),
        ["Rename", "square-pen", () => dialog({ kind: "rename", entry: e })],
        [grouped ? "Move to group…" : "Add to group…", "layers", () => popup({ kind: "groups", entries: [e.id] })],
        ...(grouped ? [["Remove from group", "minus", () => setGroup([e.id], null)]] : []),
        ...(live(e.space) ? [["Close", "square", () => run("space.close", { id: e.space })]] : []),
        ["Delete…", "x", () => dialog({ kind: "delete", entry: e }, 170)],
      ];
    }
    case "bulk": {
      const { entries, loose } = selection();
      const ids = entries.map((e) => e.id);
      const oneMachine = new Set(entries.map((e) => e.machine ?? null)).size === 1;
      const open = [...entries.filter((e) => live(e.space)).map((e) => e.space), ...loose.map((s) => s.id)];
      const done = (act) => () => { act(); clearSelection(); };
      return [
        ...(saveable(loose).length ? [[`Save ${saveable(loose).length}`, "pin", done(() => save(loose))]] : []),
        ...(entries.length && oneMachine ? [[`Move ${entries.length} to group…`, "layers", () => popup({ kind: "groups", entries: ids })]] : []),
        ...(entries.some((e) => groups().some((g) => g.id === e.group)) ? [["Remove from group", "minus", done(() => setGroup(ids, null))]] : []),
        ...(open.length ? [[`Close ${open.length}…`, "square", () => dialog({ kind: "bulk-close", spaces: open }, 170)]] : []),
        ...(entries.length ? [[`Delete ${entries.length}…`, "x", () => dialog({ kind: "bulk-delete", entries: ids }, 170)]] : []),
      ];
    }
    case "groups": {
      const one = p.entries.length === 1 ? saved().find((e) => e.id === p.entries[0]) : null;
      const machine = saved().find((e) => e.id === p.entries[0])?.machine ?? null;
      return [
        ["Create new group…", "plus", () => dialog({ kind: "new-group", entries: p.entries, machine })],
        ...groupsOn(machine).filter((g) => g.id !== one?.group).map((g) => [g.name, { color: g.color }, () => { setGroup(p.entries, g.id); clearSelection(); }]),
      ];
    }
    case "group": {
      const g = p.group;
      const open = saved().filter((e) => e.group === g.id && live(e.space)).map((e) => e.space);
      return [
        g.machine
          ? ["Add Folder", "folder-plus", () => openOverlay({ mod: "saved-folders", kind: "dialog", width: 520, height: 480, props: { machine: g.machine, group: g.id } })]
          : chooseFolder(g.id),
        ["Rename group", "square-pen", () => dialog({ kind: "rename-group", group: g })],
        ["Change colour…", "settings", () => popup({ kind: "colors", group: g })],
        ...(open.length ? [["Close all spaces…", "square", () => dialog({ kind: "bulk-close", spaces: open }, 170)]] : []),
        ["Delete group…", "x", () => dialog({ kind: "delete-group", group: g }, 190)],
      ];
    }
    case "tab":
      return [
        ["Copy path", "files", (cx) => cx.write_to_clipboard(p.path)],
        ...(p.branch ? [["Copy branch", "branch", (cx) => cx.write_to_clipboard(p.branch)]] : []),
        ...(p.on ? [] : [openInFiles(p.path)]),
      ];
    case "tree":
      return [
        ...(p.tabs.length ? [["Close", "square", () => { for (const id of p.tabs) run("tab.close", { id }); }]] : []),
        ["Delete…", "x", () => dialog({ kind: "delete-tree", repo: p.repo, path: p.path, branch: p.branch, tabs: p.tabs }, 250)],
      ];
    case "colors":
      return COLORS.map(([label, color]) => [label, { color }, () => setShared(GROUPS, groups().map((g) => (g.id === p.group.id ? { ...g, color } : g)))]);
    case "unsaved": {
      const s = spaces().find((x) => x.id === p.space);
      if (!s) return [];
      const folder = place(s);
      return [
        ...(saveable([s]).length ? [["Save", "pin", () => save([s])]] : []),
        ["Copy path", "files", (cx) => cx.write_to_clipboard(folder)],
        ...(s.machine ? [] : [openInFiles(folder)]),
        ["Rename", "square-pen", () => openOverlay({ mod: "prompt", kind: "dialog", width: 420, height: 210, props: { title: "Rename space", value: s.name, command: { name: "space.rename", args: { id: s.id } } } })],
        ["Close…", "x", () => dialog({ kind: "close", space: s.id, name: s.name }, 170)],
      ];
    }
    default:
      return [];
  }
}

export default class SavedSpacesMenu extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  // An item is [label, icon, act, wait]: `act` runs after the popup closes;
  // `wait` keeps the popup open until it finishes (the folder picker is cancelled with its copy).
  choose(i, cx) {
    const it = items(props() ?? {})[i];
    if (!it) return;
    const overlay = props()?.overlay;
    if (it[3]) {
      cx.spawn(async () => {
        try { await it[3](); } finally { closeOverlay(overlay); }
      });
      return;
    }
    // Close first: a dialog or popup opened after this closes keeps the keyboard.
    closeOverlay(overlay);
    it[2](cx);
  }

  render() {
    const t = theme();
    const list = items(props() ?? {});
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(
        list.map((it, i) =>
          v_flex()
            .when(i > 0 && it[1] === "x", (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(h_flex()
              .id(`mi-${i}`)
              .h(31)
              .px(8)
              .gap(9)
              .rounded(7)
              .items_center()
              .text_color(it[1] === "x" ? t.blocked : t.foreground)
              .when(i === this.at, (el) => el.bg(t.selected))
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => this.choose(i, cx))
              .child(typeof it[1] === "string"
                ? svg(`mods/workspace-chrome/${it[1]}.svg`).size(14).flex_none().text_color(t.muted)
                : h_flex().size(14).flex_none().items_center().justify_center().child(div().size(9).rounded_full().bg(MARK[it[1].color] ?? t[it[1].color])))
              .child(div().flex_1().child(it[0])))),
      );
  }
}
