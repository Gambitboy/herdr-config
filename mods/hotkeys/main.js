// The hotkeys worth knowing, opened from the status bar's Hotkeys button.
// Keys are read from keys.json, so a rebinding shows here; a row whose action is unbound is left out.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { keys, props, closeOverlay, theme, window, run } from "herdr";

// [label, actions]: one action, or several shown together (e.g. next / previous).
const SECTIONS = [
  ["Tabs", [
    ["New tab", ["saved-tabs.new-tab"]],
    ["Close tab", ["tab.close"]],
    ["Next / previous tab", ["tab.next", "tab.prev"]],
    ["Go to tab 1–9", ["tab.select:1"], "1–9"],
    ["Rename tab", ["tab.rename"]],
  ]],
  ["Panes", [
    ["Split right / down", ["pane.split:right", "pane.split:down"]],
    ["Close pane", ["pane.close"]],
    ["Move between panes", ["pane.go:left"], "arrows"],
    ["Swap panes", ["pane.swap:left"], "arrows"],
    ["Zoom pane", ["pane.zoom"]],
  ]],
  ["Spaces", [
    ["New space", ["space.new"]],
    ["Next / previous space", ["space.next", "space.prev"]],
    ["Go to space 1–9", ["space.select:1"], "1–9"],
    ["Rename space", ["space.rename"]],
  ]],
  ["Agents", [
    ["Next / previous agent", ["agent.next", "agent.prev"]],
  ]],
  ["App", [
    ["Command palette", ["app.palette"]],
    ["Find anything", ["mod.open:saved-picker"]],
    ["Find in terminal", ["terminal.search"]],
    ["Toggle sidebar", ["layout.toggle:sidebar"]],
    ["Settings", ["app.settings"]],
  ]],
];

function bound(action) {
  return keys().find((k) => k.action === action)?.keys ?? "";
}

// "cmd-shift-]" -> "⌘⇧]"; `tail` replaces the last key ("1–9", "arrows").
function pretty(stroke, tail) {
  const mac = window()?.platform === "macos";
  const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
  const named = { left: "←", right: "→", up: "↑", down: "↓", tab: "Tab", enter: "↩", backspace: "⌫", escape: "Esc", arrows: "←↑↓→" };
  const parts = stroke.endsWith("--") ? [...stroke.slice(0, -2).split("-"), "-"] : stroke.split("-");
  if (tail) parts[parts.length - 1] = tail;
  return parts.map((p) => mod[p.toLowerCase()] ?? named[p.toLowerCase()] ?? (p.length === 1 || /^f\d+$/i.test(p) ? p.toUpperCase() : p)).join("");
}

export default class Hotkeys extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  render() {
    const t = theme();
    const sections = SECTIONS.map(([title, rows]) => [title, rows
      .map(([label, actions, tail]) => [label, actions.map(bound).filter(Boolean).map((k) => pretty(k, tail))])
      .filter(([, shown]) => shown.length)]).filter(([, rows]) => rows.length);
    const chip = (text) => div().px(6).h(20).flex().items_center().rounded(5).border_1().border_color(t.border).bg(t.raised).text_size(11.5).text_color(t.foreground).child(text);
    const section = ([title, rows], i) => v_flex()
      .when(i > 0, (el) => el.mt(10))
      .child(div().px(6).pb(3).text_size(11).font_semibold().text_color(t.dim).child(title))
      .children(rows.map(([label, shown]) => h_flex().h(24).px(6).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(label))
        .children(shown.map((k, j) => h_flex().gap(4).items_center()
          .when(j > 0, (el) => el.child(div().text_color(t.dim).child("/")))
          .child(chip(k))))));
    // Two columns: Tabs and Panes, then the rest.
    const left = sections.filter(([title]) => title === "Tabs" || title === "Panes");
    const right = sections.filter((x) => !left.includes(x));
    return v_flex().id("hotkeys").track_focus(this.handle).size_full().min_h(0).bg(t.popover).p(10).text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        closeOverlay(props()?.overlay);
        cx.stop_propagation();
      })
      .child(h_flex().items_start().gap(14)
        .child(v_flex().flex_1().min_w(0).children(left.map(section)))
        .child(v_flex().flex_1().min_w(0).children(right.map(section))))
      .child(div().h(1).my(6).bg(t.border))
      .child(h_flex().id("all-keys").h(28).px(6).rounded(6).items_center().cursor_pointer().text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => { closeOverlay(props()?.overlay); run("app.help"); })
        .child(div().flex_1().child("All keybinds…")));
  }
}
