// Menu for a Cmd-clicked file or folder path in a terminal, or a file or folder right-clicked in the Files panel.
// Opened as a popup with props { path, machine } (machine: the machine a terminal's path is on, null for this computer).
// ↑/↓ move, Enter runs, Esc closes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, exec, run, window, setShared } from "herdr";

const parent = (path) => path.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";

// A folder opens in Finder or in a new tab of this space; a file opens in its app, in vim
// in a new tab (closed when vim quits), or selected in its folder in Finder.
const items = (path, folder, machine) => machine ? remoteItems(path, folder, machine) : [
  ["Copy path", "files", (cx) => cx.write_to_clipboard(path)],
  ...(folder
    ? [
        window()?.platform === "linux"
          ? ["Open in Files", "folder", () => exec("xdg-open", [path])]
          : ["Open in Finder", "folder", () => exec("open", [path])],
        ["Open in terminal", "terminal", () => run("tab.new", { folder: path })],
      ]
    : [
        ["Open in viewer", "panel-right", () => openInViewer(path, null)],
        ["Open in viewer in new tab", "panel-right", () => openInViewerTab(path, null)],
        ["Open", "file-text", () => exec(window()?.platform === "linux" ? "xdg-open" : "open", [path])],
        ["Open in vim", "square-pen", () => run("tab.new", { folder: parent(path), argv: ["vim", path] })],
        window()?.platform === "linux"
          ? ["Open in Files", "folder", () => exec("xdg-open", [parent(path)])]
          : ["Open in Finder", "folder", () => exec("open", ["-R", path])],
      ]),
];

// The Files panel picks this up (saved-files) and shows the file in its viewer.
function openInViewer(path, machine) {
  setShared("files.open", { path, machine, at: Date.now() });
  run("layout.select", { stack: "panel-body", child: "files" });
  run("layout.show", { id: "panel" });
}

// A tab of its own showing only this file in the Files panel's viewer (saved-files with props { file, machine }).
function openInViewerTab(path, machine) {
  run("tab.new", { name: path.split("/").pop(), mod: "saved-files", props: { file: path, machine } });
}

// A path on another machine: Copy path, and for a file Open in viewer and Open in viewer in new tab.
const remoteItems = (path, folder, machine) => [
  ["Copy path", "files", (cx) => cx.write_to_clipboard(path)],
  ...(folder ? [] : [["Open in viewer", "panel-right", () => openInViewer(path, machine)], ["Open in viewer in new tab", "panel-right", () => openInViewerTab(path, machine)]]),
];

export default class LinkMenu extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.folder = false;
    const path = props()?.path;
    if (typeof props()?.folder === "boolean") { this.folder = props().folder; return; }
    if (path) cx.spawn(async (cx) => {
      const machine = props()?.machine;
      this.folder = (await exec("test", ["-d", path], machine ? { on: machine } : undefined).catch(() => null))?.code === 0;
      cx.notify();
    });
  }

  // props.files (from the Files panel): no Open in terminal.
  // props.folder (from the Files panel): whether the path is a folder, without looking.
  list(p) {
    const all = p.path ? items(p.path, this.folder, p.machine ?? null) : [];
    return p.files ? all.filter(([label]) => label !== "Open in terminal") : all;
  }

  choose(i, cx) {
    const p = props() ?? {};
    const it = this.list(p)[i];
    if (!it) return;
    it[2](cx);
    closeOverlay(p.overlay);
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const list = this.list(p);
    return v_flex()
      .id("link-menu")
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
        else if (e.key === "escape") closeOverlay(p.overlay);
        else return;
        cx.notify();
      })
      .child(div().px(8).pt(4).pb(6).text_size(11.5).text_color(t.dim).truncate().child(p.path ?? ""))
      .child(div().mx(7).mb(4).h(1).bg(t.border))
      .children(list.map((it, i) =>
        h_flex()
          .id(`li-${i}`)
          .h(31)
          .px(8)
          .gap(9)
          .rounded(7)
          .items_center()
          .text_color(t.foreground)
          .when(i === this.at, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.choose(i, cx))
          .child(svg(`mods/workspace-chrome/${it[1]}.svg`).size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().child(it[0])),
      ));
  }
}
