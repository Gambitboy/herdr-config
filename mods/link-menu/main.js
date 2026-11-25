// Menu for a Cmd-clicked file or folder path in a terminal. Opened as a popup with props { path, pane }
// (`pane`: the terminal clicked in).
// ↑/↓ move, Enter runs, Esc closes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, exec, run, window } from "herdr";

const parent = (path) => path.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";

// A folder opens in Finder or in a new tab of this space; a file opens in its app, in vim
// in a new tab (closed when vim quits), or selected in its folder in Finder. A Markdown file
// also opens in the markdown viewer, split beside the terminal clicked in or as a new tab.
const items = (path, folder, pane) => [
  ["Copy path", "files", (cx) => cx.write_to_clipboard(path)],
  ...(folder
    ? [
        window()?.platform === "linux"
          ? ["Open in Files", "folder", () => exec("xdg-open", [path])]
          : ["Open in Finder", "folder", () => exec("open", [path])],
        ["Open in terminal", "terminal", () => run("tab.new", { folder: path })],
      ]
    : [
        ["Open", "file-text", () => exec(window()?.platform === "linux" ? "xdg-open" : "open", [path])],
        ...(/\.(md|markdown)$/i.test(path)
          ? [
              ["Open in viewer pane", "panel-right", () => run("pane.split", { direction: "right", ...(pane ? { pane } : {}), mod: "markdown", props: { file: path } })],
              ["Open in viewer tab", "file-text", () => run("tab.new", { name: path.split("/").pop(), mod: "markdown", props: { file: path } })],
            ]
          : []),
        ["Open in vim", "square-pen", () => run("tab.new", { folder: parent(path), argv: ["vim", path] })],
        window()?.platform === "linux"
          ? ["Open in Files", "folder", () => exec("xdg-open", [parent(path)])]
          : ["Open in Finder", "folder", () => exec("open", ["-R", path])],
      ]),
];

export default class LinkMenu extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.folder = false;
    // props().demo: a sample { folder } for the Features page's screenshots: whether the path is a folder, without looking.
    const demo = props()?.demo;
    if (demo) { this.folder = Boolean(demo.folder); return; }
    const path = props()?.path;
    if (path) cx.spawn(async (cx) => {
      this.folder = (await exec("test", ["-d", path])).code === 0;
      cx.notify();
    });
  }

  // props.files (from the Files panel): only the markdown viewer items and Open in vim.
  list(p) {
    const all = p.path ? items(p.path, this.folder, p.pane) : [];
    return p.files ? all.filter(([label]) => label.startsWith("Open in viewer") || label === "Open in vim") : all;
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
