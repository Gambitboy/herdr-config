// A Markdown file as a tab: rendered (Read) or editable with soft wrap (Edit), saved with Cmd-S (Ctrl-S on Linux),
// with the Files viewer's find bar on Cmd-F (Ctrl-F on Linux). Saving refuses when the file changed on disk since it
// was read. props { file, machine }: the file's absolute path and the machine it is on (null: this computer).
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, ScrollHandle } from "gpui-base";
import { props, readTextFile, theme, settings, home, checking, focused, panes, run } from "herdr";
import { Find, Diagrams, chord, markdownSyntax, markdownView, revealMarkdown, saveText, unsavedLabel, followFile } from "./doc.js";

const MODES = [["read", "Read"], ["edit", "Edit"]];
const GONE = "This file is no longer available";

export default class MarkdownTab extends View {
  init(_props, cx) {
    this.diagrams = new Diagrams("mods/md-tab");
    const p = props() ?? {};
    this.file = p.file ?? ""; this.on = p.machine ?? null;
    this.handle = cx.focus_handle();
    // The editor takes Cmd-F for itself, so the chord is bound to an action inside its fields too.
    cx.bind_keys([{ keystroke: chord("f"), action: "md-tab.find", context: "MdTab" }, { keystroke: chord("f"), action: "md-tab.find", context: "MdTab > Input" }]);
    this.scroll = ScrollHandle.new();
    this.find = new Find(() => this.reveal());
    this.mode = "read"; this.disk = null; this.editor = null; this.error = null; this.saveError = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(this.file, { on: this.on });
        if (text === null) this.error = GONE;
        else if (text.includes("\0")) this.error = "Binary file · no text preview";
        else {
          this.disk = text;
          // A pane can't tell which of panes() it is, so it counts as shown while any md-tab pane is in the shown tab.
          followFile(this.file, this.on, cx, () => panes().some((p) => p.mod === "md-tab" && p.tab === focused()?.tab), (cx) => this.reloadFromDisk(cx));
          // Only while an md-tab pane has focus, so a copy starting or reloading out of sight leaves the keyboard alone.
          this.setMode(text ? "read" : "edit", panes().find((p) => p.pane === focused()?.pane)?.mod === "md-tab");
        }
      } catch (e) { this.error = `Cannot show this file: ${e.message ?? e}`; }
      cx.notify();
    });
  }

  // The file changed on disk: without unsaved edits, Read and Edit show the new text in place, keeping the find bar.
  // A deleted file shows as no longer available, dropping any unsaved edits, and loads from disk when it is back.
  async reloadFromDisk(cx) {
    const text = await readTextFile(this.file, { on: this.on }).catch(() => undefined);
    if (text === undefined || text?.includes("\0")) return;
    if (text === null) {
      if (!this.error) { this.editor?.set_value(this.disk); this.error = GONE; this.saveError = null; cx.notify(); }
      return;
    }
    if (this.dirty() || (text === this.disk && !this.error)) return;
    this.error = null; this.disk = text;
    this.editor?.set_value(text);
    cx.notify();
  }

  // Herdr doesn't tell a pane mod which pane it is. A copy being laid out is in the shown tab, so when that tab has one
  // md-tab pane, it is this copy's, named after the file unless it has a name.
  nameMyPane() {
    if (this.named) return;
    const mine = panes().filter((p) => p.mod === "md-tab" && p.tab === focused()?.tab);
    if (mine.length !== 1) return;
    this.named = true;
    if (!mine[0].name) run("pane.rename", { pane: mine[0].pane, name: this.file.slice(this.file.lastIndexOf("/") + 1) });
  }

  // With two or more md-tab panes in a tab, the copy a click lands in names the pane it focused. The release is
  // observed for the whole window, as the editor and text views can stop presses from reaching this element; a press
  // that started outside (a pane dragged here) is not a click on this pane.
  nameClickedPane(e) {
    const out = this.pressOut;
    this.pressOut = false;
    const at = e.local_position, box = e.bounds;
    if (out || !at || !box || at.x < 0 || at.y < 0 || at.x >= box.width || at.y >= box.height) return;
    const pane = panes().find((p) => p.pane === focused()?.pane);
    if (pane?.mod !== "md-tab" || pane.name || panes().filter((p) => p.mod === "md-tab" && p.tab === pane.tab).length < 2) return;
    run("pane.rename", { pane: pane.pane, name: this.file.slice(this.file.lastIndexOf("/") + 1) });
  }

  // Edits carry between Read and Edit until saved.
  text() {
    return this.editor ? this.editor.value() : this.disk;
  }

  dirty() {
    return Boolean(this.editor) && this.editor.value() !== this.disk;
  }

  setMode(mode, takeFocus = true) {
    this.mode = mode;
    if (mode === "edit" && !this.editor) {
      this.editor = EditorState.new({ language: "markdown", value: this.disk, font_family: settings().font_family, soft_wrap: true, syntax: markdownSyntax(theme()) });
      this.editor.on("change", (_e, cx) => cx.notify());
    }
    if (takeFocus) {
      if (this.find.shown) this.find.focus();
      else if (mode === "edit") this.editor.focus();
      else this.handle.focus();
    }
    this.reveal();
  }

  // Shows the find bar's current match: selected in the editor, scrolled to in the rendered text.
  reveal() {
    const text = this.text();
    if (text === null) return;
    this.find.sync(text);
    const m = this.find.current();
    if (this.mode === "edit") { if (m) this.editor.set_selected_range(m); }
    else revealMarkdown(this.find, text, this.scroll);
  }

  closeFind(cx) {
    this.find.close();
    if (this.mode === "edit") this.editor.focus(); else this.handle.focus();
    cx.notify();
  }

  save(cx) {
    if (!this.dirty()) return;
    const value = this.editor.value();
    cx.spawn(async (cx) => {
      try { await saveText(this.file, value, this.disk, this.on); this.disk = value; this.saveError = null; }
      catch (e) { this.saveError = e.message; }
      cx.notify();
    });
  }

  body(t, cx) {
    if (this.error) return div().p(12).text_color(t.dim).child(this.error);
    if (this.disk === null) return div().p(12).text_color(t.dim).child("Loading file…");
    if (this.mode === "edit") {
      const font = settings();
      return Editor.new(this.editor).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
    }
    return markdownView(`md-${this.on ?? ""}:${this.file}`, this.text(), this.find, this.scroll, t, this.diagrams, cx).on_mouse_down("left", () => this.handle.focus());
  }

  render(cx) {
    const t = theme(), text = this.text(), dirty = this.dirty();
    if (text !== null) this.find.sync(text);
    const cut = this.file.lastIndexOf("/"), name = this.file.slice(cut + 1);
    const folder = cut > 0 ? this.file.slice(0, cut) : "";
    const shownFolder = !this.on && (folder === home() || folder.startsWith(home() + "/")) ? "~" + folder.slice(home().length) : folder;
    return v_flex().id("md-tab").key_context("MdTab").track_focus(this.handle).on_size_change(() => this.nameMyPane())
      .on_mouse_down_out((e) => { if (e.button === "left") this.pressOut = true; }).on_window_mouse_up("left", (e) => this.nameClickedPane(e)).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => {
        if (e.keystroke === chord("s")) this.save(cx);
        else if (e.keystroke === "escape" && this.find.shown) this.closeFind(cx);
        else return;
        cx.stop_propagation();
      })
      .on_action("md-tab.find", (_e, cx) => { if (text === null) return; this.find.open(); this.reveal(); cx.notify(); })
      .child(h_flex().h(42).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(image("mods/saved-files/icons/markdown.svg").size(16).flex_none())
        .child(h_flex().flex_1().min_w(0).gap(6).items_center()
          .child(div().flex_none().max_w(260).truncate().font_semibold().child(name))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(shownFolder)))
        .when(text !== null && !this.error, (el) => el.child(h_flex().flex_none().p(2).gap(2).rounded(7).bg(t.raised).text_size(11.5)
          .children(MODES.map(([mode, label]) => div().id(`mode-${mode}`).px(8).py(2).rounded(5).cursor_pointer()
            .bg(this.mode === mode ? t.selected : t.raised).text_color(this.mode === mode ? t.foreground : t.muted).hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => { if (mode !== this.mode) { this.setMode(mode); cx.notify(); } }).child(label))))))
      .when(this.find.shown && !this.error, (el) => el.child(this.find.bar(t, (cx) => this.closeFind(cx))))
      .when(dirty || Boolean(this.saveError), (el) => el.child(h_flex().h(30).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
        .when(dirty, (el) => el.child(h_flex().flex_none().gap(5).items_center().text_color(t.working)
          .child(div().size(7).rounded(4).bg(t.working)).child(unsavedLabel())))
        .when(Boolean(this.saveError), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.blocked).child(this.saveError)))))
      .child(this.body(t, cx));
  }
}
