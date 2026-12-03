// The sidebar footer's Settings menu: Herdr's own settings, and the Harnesses popup.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, openOverlay, closeOverlay, shared } from "herdr";

export default class SettingsMenu extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }
  row(id, icon, name, action) {
    const t = theme();
    return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
      .text_color(t.foreground).hover(s => s.bg(t.selected))
      .on_click(() => { closeOverlay(props().overlay); action(); })
      .child(svg(`mods/saved-chrome/${icon}.svg`).size(14)).child(div().flex_1().child(name));
  }
  render() {
    const t = theme();
    const known = (shared("new-menu.agents")?.[""] ?? []).length;
    return v_flex().id("settings-menu").track_focus(this.handle).size_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e) => { if (e.key === "escape") closeOverlay(props().overlay); })
      .child(this.row("herdr-settings", "settings", "Herdr settings…", () => run("app.settings")))
      .child(this.row("harnesses", "layers", "Harnesses…", () => openOverlay({ mod: "harnesses", kind: "popup", width: 320, height: Math.min(480, 56 + Math.max(1, known) * 31) })));
  }
}
