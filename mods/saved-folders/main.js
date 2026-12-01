// Adds a saved space from a folder on any machine: browse its folders or type a path. Opened as a dialog
// with props { machine, group } (machine null: this computer; group: the group a new entry joins). Add saves the folder and opens a space there.
// Enter in the path box goes to that folder; Esc closes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, theme, exec, shared, setShared } from "herdr";

const KEY = "saved.spaces";
const saved = () => shared(KEY) ?? [];
const newId = () => `ss${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const base = (path) => path.replace(/\/+$/, "").split("/").pop() || "/";

// The folder's absolute path, then its subfolders (hidden ones left out), one per line.
const LIST = 'cd "${1:-$HOME}" 2>/dev/null || exit 3; pwd; for d in */; do [ -d "$d" ] && printf "%s\\n" "${d%/}"; done; true';

export default class SavedFolders extends View {
  init(_props, cx) {
    this.machine = props()?.machine ?? null;
    this.group = props()?.group ?? null;
    this.folder = null;
    this.children = [];
    this.error = null;
    this.input = InputState.new({ placeholder: "Folder path" });
    this.input.on("submit", (_e, cx) => this.go(this.input.value().trim(), cx));
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.go("", cx);
  }

  // Lists `path` on the machine ("" or ~: its home).
  go(path, cx) {
    const at = path === "~" ? "" : path.replace(/^~\//, "");
    const home = path.startsWith("~/");
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", home ? `cd "$HOME" && ${LIST}` : LIST, "folders", at], { on: this.machine });
        if (r.code !== 0) { this.error = r.code === 3 ? `No folder at ${path}` : (r.stderr.trim() || "Cannot list this folder"); return; }
        const [folder, ...children] = r.stdout.split("\n").filter(Boolean);
        this.folder = folder; this.children = children.sort((a, b) => a.localeCompare(b)); this.error = null;
        this.input.set_value(folder);
      } catch (e) { this.error = String(e.message ?? e); }
      finally { cx.notify(); }
    });
  }

  add() {
    const folder = this.folder, machine = this.machine;
    if (!folder) return;
    closeOverlay(props().overlay);
    const there = saved().find((e) => (e.machine ?? null) === machine && e.folder === folder);
    if (there?.space) return run("space.select", { id: there.space });
    const entry = there ?? { id: newId(), name: base(folder), folder, machine, space: null, group: this.group };
    setShared(KEY, [...saved().filter((e) => e.id !== entry.id), { ...entry, opening: Date.now() }]);
    run("space.new", { folder, name: entry.name, machine: machine ?? "" });
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const parent = this.folder && this.folder !== "/" ? this.folder.replace(/\/[^/]+\/?$/, "") || "/" : null;
    const row = (id, label, icon, path, dim) => h_flex().id(id).h(28).flex_none().px(10).gap(8).items_center().rounded(7).cursor_pointer()
      .text_color(dim ? t.muted : t.foreground).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.go(path, cx))
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().child(label));
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("saved-folders").track_focus(this.handle).size_full().min_h(0).p(18).gap(12).bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .child(div().font_semibold().text_size(15).child(`Add a folder on ${this.machine ?? "this computer"}`))
      .child(h_flex().h(34).px(10).gap(8).items_center().rounded(8).border_1().border_color(t.input).bg(t.raised)
        .child(svg("mods/workspace-chrome/folder.svg").size(14).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).h_full().flex().items_center().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.input).h_full().text_size(12.5).text_color(t.foreground))))
      .child(v_flex().id("saved-folders-list").flex_1().min_h(0).overflow_y_scrollbar().rounded(8).border_1().border_color(t.border).p(4)
        .when(Boolean(parent), (el) => el.child(row("up", "..", "folder", parent, true)))
        .children(this.children.map((name) => row(`f-${name}`, name, "folder", `${this.folder === "/" ? "" : this.folder}/${name}`, false)))
        .when(Boolean(this.error) || (this.folder && !this.children.length), (el) => el.child(div().p(8).text_size(12).text_color(this.error ? t.blocked : t.dim).child(this.error ?? "No folders inside")))
        .when(!this.folder && !this.error, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child("Loading…"))))
      .child(h_flex().gap(8).justify_end()
        .child(button("cancel", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("add", this.folder ? `Add ${base(this.folder)}` : "Add", true, () => this.add())));
  }
}
