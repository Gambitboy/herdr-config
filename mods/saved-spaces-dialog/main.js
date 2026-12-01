// Dialogs for the saved-spaces sidebar. Opened with props
// { kind: "delete", entry } | { kind: "close", space, name } | { kind: "rename", entry } |
// { kind: "new-group", entries, machine } | { kind: "rename-group", group } | { kind: "delete-group", group } |
// { kind: "bulk-close", spaces } | { kind: "bulk-delete", entries } |
// { kind: "delete-tree", repo, path, branch, tabs }.
// Enter runs the highlighted action (←/→ or Tab move it when there are two), Esc cancels.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, theme, spaces, shared, setShared, exec } from "herdr";

const KEY = "saved.spaces";
const GROUPS = "saved.groups";
const SELECTION = "saved.selection";
const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
const saved = () => shared(KEY) ?? [];
const groups = () => shared(GROUPS) ?? [];
const live = (id) => Boolean(id) && spaces().some((s) => s.id === id);
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// The palette color the fewest groups use.
function nextColor() {
  const uses = (c) => groups().filter((g) => g.color === c).length;
  return PALETTE.reduce((best, c) => (uses(c) < uses(best) ? c : best));
}

function deleteEntries(list) {
  const ids = new Set(list.map((e) => e.id));
  setShared(KEY, saved().filter((e) => !ids.has(e.id)));
  for (const e of list) if (live(e.space)) run("space.close", { id: e.space, confirmed: true });
}

const TEXT = {
  rename: (p) => ({ title: "Rename space", value: p.entry.name, yes: "Save" }),
  "new-group": () => ({ title: "New group", value: "", yes: "Create" }),
  "rename-group": (p) => ({ title: "Rename group", value: p.group.name, yes: "Save" }),
  delete: (p) => ({ title: `Delete “${p.entry.name}”?`, detail: "Removes it from your saved spaces and closes everything open in it.", yes: "Delete" }),
  close: (p) => ({ title: `Close “${p.name}”?`, detail: "Closes everything open in it.", yes: "Close" }),
  "bulk-close": (p) => ({ title: `Close ${p.spaces.length} spaces?`, detail: "Closes everything open in them. Saved ones stay saved.", yes: "Close" }),
  "bulk-delete": (p) => ({ title: `Delete ${p.entries.length} spaces?`, detail: "Removes them from your saved spaces and closes everything open in them.", yes: "Delete" }),
  "delete-tree": (p) => ({ title: `Delete “${p.path.replace(/\/+$/, "").split("/").pop()}”?`, detail: `Deletes its folder and removes it from git's worktree list.${p.tabs.length ? " Closes its tabs." : ""}`, yes: "Delete" }),
  "delete-group": (p) => ({ title: `Delete group “${p.group.name}”?`, detail: "Move its spaces out of the group, or delete them too (closing everything open in them).", yes: "Move spaces out", also: "Delete spaces too" }),
};

export default class SavedSpacesDialog extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.also = false;
    this.dropBranch = false; // delete-tree: also delete its branch
    this.error = null; // delete-tree: git's refusal; the next Delete forces
    this.stage = "tree"; // delete-tree: "tree", or "branch" once the worktree is gone and only the branch refused
    const p = props() ?? {};
    const text = TEXT[p.kind]?.(p);
    if (text && "value" in text) {
      this.input = InputState.new({ value: text.value });
      if (text.value) this.input.set_selected_range({ start: 0, end: text.value.length });
      this.input.on("submit", () => this.yes());
      this.input.focus();
      cx.timer.after(600, () => this.input.focus());
    } else {
      // Opened from a menu popup: that popup closing hands focus back to the terminal, so take it again.
      this.handle.focus();
      cx.timer.after(150, () => this.handle.focus());
    }
  }

  // A worktree: remove it (forced once git has refused), close its tabs, then its branch if ticked.
  // A refusal stays in the dialog with Delete anyway.
  deleteTree(cx) {
    const p = props();
    const force = Boolean(this.error);
    cx.spawn(async (cx) => {
      if (this.stage === "tree") {
        const r = await exec("git", ["-C", p.repo, "worktree", "remove", ...(force ? ["--force"] : []), p.path], { on: p.on ?? null });
        if (r.code !== 0) { this.error = r.stderr.trim() || "git worktree remove failed."; cx.notify(); return; }
        for (const id of p.tabs) run("tab.close", { id, confirmed: true });
        this.error = null;
        this.stage = "branch";
      }
      if (this.dropBranch && p.branch && p.branch !== "(detached)") {
        const r = await exec("git", ["-C", p.repo, "branch", this.error ? "-D" : "-d", p.branch], { on: p.on ?? null });
        if (r.code !== 0) { this.error = r.stderr.trim() || "git branch failed."; cx.notify(); return; }
      }
      closeOverlay(p.overlay);
    });
  }

  yes(also = false, cx) {
    const p = props();
    if (p.kind === "delete-tree") return this.deleteTree(cx);
    const name = this.input?.value().trim();
    if (this.input && !name) return;
    closeOverlay(p.overlay);
    switch (p.kind) {
      case "delete":
        deleteEntries([p.entry]);
        break;
      case "close":
        run("space.close", { id: p.space, confirmed: true });
        break;
      case "rename":
        setShared(KEY, saved().map((e) => (e.id === p.entry.id ? { ...e, name } : e)));
        if (live(p.entry.space)) run("space.rename", { id: p.entry.space, name });
        break;
      case "new-group": {
        const group = { id: newId("sg"), name, color: nextColor(), folded: false, machine: p.machine ?? null };
        const ids = new Set(p.entries);
        setShared(GROUPS, [...groups(), group]);
        setShared(KEY, saved().map((e) => (ids.has(e.id) ? { ...e, group: group.id } : e)));
        setShared(SELECTION, []);
        break;
      }
      case "bulk-close":
        for (const id of p.spaces) if (live(id)) run("space.close", { id, confirmed: true });
        setShared(SELECTION, []);
        break;
      case "bulk-delete": {
        const ids = new Set(p.entries);
        deleteEntries(saved().filter((e) => ids.has(e.id)));
        setShared(SELECTION, []);
        break;
      }
      case "rename-group":
        setShared(GROUPS, groups().map((g) => (g.id === p.group.id ? { ...g, name } : g)));
        break;
      case "delete-group": {
        const members = saved().filter((e) => e.group === p.group.id);
        if (also) deleteEntries(members);
        else setShared(KEY, saved().map((e) => (e.group === p.group.id ? { ...e, group: null } : e)));
        setShared(GROUPS, groups().filter((g) => g.id !== p.group.id));
        break;
      }
    }
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const text = TEXT[p.kind]?.(p) ?? { title: "", yes: "OK" };
    const tree = p.kind === "delete-tree";
    const yesLabel = tree && this.error ? (this.stage === "branch" ? "Delete branch anyway" : "Delete anyway") : text.yes;
    // With two actions, the one Enter runs is outlined and the other is faded.
    const button = (id, label, style, onClick, lit = null) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
        .when(lit === false, (el) => el.opacity(0.5))
        .border_color(lit ? t.accent : style === "primary" ? t.solid : style === "danger" ? t.blocked : t.input)
        .bg(style === "primary" ? t.solid : t.raised)
        .text_color(style === "primary" ? t.solid_foreground : style === "danger" ? t.blocked : t.foreground)
        .cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
    return v_flex()
      .id("saved-spaces-dialog")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter" && !this.input) this.yes(this.also, cx);
        else if (e.key === "escape") closeOverlay(p.overlay);
        else if (text.also && !this.input && ["left", "right", "tab"].includes(e.key)) { this.also = !this.also; cx.notify(); }
        else return;
        cx.stop_propagation();
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(text.title)).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .when(Boolean(text.detail), (el) => el.child(div().when(!tree, (el) => el.flex_1()).min_h(0).text_color(t.muted).child(text.detail)))
      .when(tree && Boolean(p.branch) && p.branch !== "(detached)", (el) => el.child(
        h_flex().id("drop-branch").gap(8).items_center().cursor_pointer().text_color(t.foreground)
          .on_click((_e, cx) => { this.dropBranch = !this.dropBranch; cx.notify(); })
          .child(h_flex().size(16).flex_none().rounded(4).border_1().items_center().justify_center()
            .border_color(this.dropBranch ? t.accent : t.input).bg(this.dropBranch ? t.accent : t.background)
            .when(this.dropBranch, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(12).text_color(t.solid_foreground))))
          .child(div().min_w(0).truncate().child(`Also delete branch ${p.branch}`))))
      .when(tree, (el) => el.child(div().flex_1().min_h(0).text_size(12).text_color(t.blocked).when(Boolean(this.error), (el) => el.child(this.error))))
      .when(Boolean(this.input), (el) => el.child(div().flex_1().child(
        Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))))
      .child(
        h_flex()
          .justify_end()
          .gap(8)
          .text_size(12)
          .child(button("no", "Cancel", "plain", () => closeOverlay(p.overlay)))
          .when(Boolean(text.also), (el) => el.child(button("also", text.also, "danger", () => this.yes(true), this.also)))
          .child(button("yes", yesLabel, tree && this.error ? "danger" : "primary", (_e, cx) => this.yes(false, cx), text.also ? !this.also : null)),
      );
  }
}
