// The New Markdown file dialog. Opened with props { folder, machine, space }: the folder (absolute) the file goes
// in, its machine (null: this computer) and the space to open it in (null: the shown one). Folders typed in the name
// are created; an existing file is opened, never overwritten. The file opens as a new md-tab tab.
// Enter creates, Esc cancels.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, theme, settings, exec, home } from "herdr";

// Creates the file and its folders unless it exists. A folder with that name is refused.
const CREATE = 'f=$1; if [ -d "$f" ]; then echo "A folder has that name." >&2; exit 1; fi; mkdir -p -- "$(dirname -- "$f")" && { [ -e "$f" ] || : > "$f"; }';

export default class MarkdownNew extends View {
  init(_props, cx) {
    this.error = null;
    this.input = InputState.new({ placeholder: "Name" });
    this.input.on("change", (_e, cx) => cx.notify());
    this.input.on("submit", (_e, cx) => this.create(cx));
    this.input.focus();
    // Opened from a menu popup: that popup closing hands focus back to the terminal, so take it again.
    cx.timer.after(600, () => this.input.focus());
  }

  // The file the typed name makes: in the folder, ending in .md.
  file() {
    const name = this.input.value().trim().replace(/^\/+/, "");
    if (!name) return null;
    return `${(props()?.folder ?? "").replace(/\/+$/, "")}/${/\.md$/i.test(name) ? name : name + ".md"}`;
  }

  create(cx) {
    const p = props() ?? {}, file = this.file();
    if (!file || this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", CREATE, "md-new", file], { on: p.machine ?? null }).catch((e) => ({ code: 1, stderr: String(e.message ?? e) }));
      this.busy = false;
      if (r.code !== 0) { this.error = r.stderr.trim() || "Cannot create this file."; cx.notify(); return; }
      closeOverlay(p.overlay);
      run("tab.new", { space: p.space ?? null, name: file.slice(file.lastIndexOf("/") + 1), mod: "md-tab", props: { file, machine: p.machine ?? null } });
    });
  }

  render() {
    const t = theme(), p = props() ?? {};
    const folder = (p.folder ?? "").replace(/\/+$/, "");
    const shown = !p.machine && (folder === home() || folder.startsWith(home() + "/")) ? "~" + folder.slice(home().length) : folder;
    const suffix = !/\.md$/i.test(this.input.value().trim());
    const ready = Boolean(this.file());
    const button = (id, label, primary, onClick) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
        .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
        .when(primary && !ready, (el) => el.opacity(0.5))
        .cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
    return v_flex()
      .id("md-new")
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        closeOverlay(p.overlay);
      })
      .size_full().min_h(0).p(18).gap(12).bg(t.popover).text_size(13)
      .child(v_flex().gap(4)
        .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("New Markdown file")).child(div().text_size(11).text_color(t.dim).child("Esc")))
        .child(div().truncate().text_size(12).font_family(settings().font_family).text_color(t.dim).child(`${shown}/`)))
      .child(v_flex().gap(6)
        .child(h_flex().h(36).px(10).gap(2).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background).font_family(settings().font_family)
          .child(div().flex_1().min_w(0).h_full().flex().items_center().child(Input.new(this.input).h_full().text_size(12.8).text_color(t.foreground)))
          .when(suffix, (el) => el.child(div().flex_none().text_size(12.8).text_color(t.dim).child(".md"))))
        .child(div().text_size(11.5).text_color(this.error ? t.blocked : t.dim).child(this.error ?? "Folders in the name are created. An existing file opens instead.")))
      .child(div().flex_1())
      .child(h_flex().justify_end().gap(8).text_size(12)
        .child(button("no", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("yes", "Create", true, (_e, cx) => this.create(cx))));
  }
}
