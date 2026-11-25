// A Markdown file in a pane: read mode renders it, edit mode is a Markdown editor.
// Props: { file }. Cmd-S (Ctrl-S on Linux) saves; the bar shows Unsaved while the text differs from the file.
// Saving refuses when the file changed on disk since it was read.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, EditorState, Editor, TextView } from "gpui-base";
import { props, theme, settings, panes, run, readTextFile, writeTextFile, window } from "herdr";

const linux = () => window()?.platform === "linux";

const base = (path) => path.replace(/\/+$/, "").split("/").pop();

export default class Markdown extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.mode = "read";
    this.disk = undefined; // the file's text as last read or saved; null: no such file
    this.editor = null;
    this.error = null;
    const file = props()?.file;
    if (file) cx.spawn(async (cx) => {
      this.disk = await readTextFile(file);
      cx.notify();
    });
  }

  text() {
    return this.editor ? this.editor.value() : (this.disk ?? "");
  }

  dirty() {
    return Boolean(this.editor) && this.editor.value() !== this.disk;
  }

  setMode(mode, cx) {
    this.mode = mode;
    if (mode === "edit") {
      if (!this.editor) {
        const t = theme();
        this.editor = EditorState.new({
          language: "markdown",
          value: this.disk ?? "",
          font_family: settings().font_family,
          soft_wrap: true,
          syntax: { heading: t.ansi4, strong: t.foreground, emphasis: t.foreground, code: t.ansi2, quote: t.muted, list: t.ansi5, link: t.ansi6 },
        });
        this.editor.on("change", (_e, cx) => cx.notify());
      }
      this.editor.focus();
    } else this.handle.focus();
    cx.notify();
  }

  save(cx) {
    if (!this.dirty()) return;
    const value = this.editor.value();
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(props().file, value, this.disk);
        this.disk = value;
        this.error = null;
      } catch {
        this.error = "Changed on disk since it was opened. Not saved.";
      }
      cx.notify();
    });
  }

  // Its own pane: given in props, else the focused Markdown pane (a click here focuses it).
  pane() {
    const ps = panes();
    return ps.find((p) => p.pane === props()?.pane) ?? ps.find((p) => p.mod === "markdown" && p.focused);
  }

  render() {
    const t = theme();
    const file = props()?.file ?? "";
    const me = this.pane();
    const zoomed = Boolean(me?.zoomed);
    // Full screen only means something beside other panes (or while zoomed).
    const alone = Boolean(me) && !zoomed && panes().filter((p) => p.tab === me.tab).length === 1;
    const tab = (mode, label) => div().id(`mode-${mode}`).px(8).h(22).flex().items_center().rounded(5).cursor_pointer()
      .text_color(this.mode === mode ? t.foreground : t.muted)
      .when(this.mode === mode, (el) => el.bg(t.selected))
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => this.setMode(mode, cx))
      .child(label);
    const bar = h_flex().flex_none().h(36).px(10).gap(8).items_center().border_b_1().border_color(t.border).text_size(12)
      .child(svg("mods/workspace-chrome/file-text.svg").size(14).flex_none().text_color(t.muted))
      .child(div().flex_initial().min_w(0).truncate().text_color(t.foreground).child(base(file)))
      .when(this.dirty(), (el) => el.child(h_flex().flex_none().gap(5).items_center().text_color(t.working)
        .child(div().size(7).rounded(4).bg(t.working)).child(linux() ? "Unsaved · Ctrl+S" : "Unsaved · ⌘S")))
      .when(Boolean(this.error), (el) => el.child(div().flex_initial().min_w(0).truncate().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(h_flex().flex_none().p(2).gap(2).rounded(7).bg(t.raised).child(tab("read", "Read")).child(tab("edit", "Edit")))
      .when(!alone, (el) => el.child(div().id("zoom").flex_none().size(24).flex().items_center().justify_center().rounded(5).cursor_pointer()
        .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(zoomed ? "Exit full screen" : "Full screen")
        .on_click(() => run("pane.zoom", me ? { pane: me.pane } : {}))
        .child(svg(`mods/markdown/${zoomed ? "minimize" : "maximize"}.svg`).size(14))));
    const body = this.disk === undefined
      ? div().p(16).text_color(t.dim).child("Loading…")
      : this.disk === null && !this.editor
        ? div().p(16).text_color(t.dim).child(`No file at ${file}`)
        : this.mode === "edit"
          ? div().flex_1().min_h(0).child(Editor.new(this.editor).size_full())
          : div().id("read").flex_1().min_h(0).overflow_y_scroll().px(24).py(16).text_size(14).text_color(t.foreground)
            .child(TextView.markdown(`md-${file}`, this.text()).selectable(true));
    return v_flex()
      .id("markdown")
      .track_focus(this.handle)
      .size_full()
      .bg(t.background)
      .on_key_down((e, cx) => {
        if (e.keystroke !== (linux() ? "ctrl-s" : "cmd-s")) return;
        cx.stop_propagation();
        this.save(cx);
      })
      .child(bar)
      .child(body);
  }
}
