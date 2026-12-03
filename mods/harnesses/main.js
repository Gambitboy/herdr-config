// Harnesses: which agents the tab bar's + menu offers. Switched-off agents' program keys
// are shared("harnesses.off"); saved-new-menu leaves them out.

import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, knownAgents, props, closeOverlay, shared, setShared } from "herdr";

// saved-new-menu's cache of knownAgents() per machine ("" is this computer), shown while it checks again.
const KNOWN = "new-menu.agents";
const OFF = "harnesses.off";

export default class Harnesses extends View {
  init(_props, cx) {
    this.agents = shared(KNOWN)?.[""] ?? [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async cx => {
      try {
        this.agents = await knownAgents();
        setShared(KNOWN, { ...shared(KNOWN), "": this.agents });
      }
      catch { this.failed = true; }
      cx.notify();
    });
  }
  toggle(t, id, on, action) {
    return div().id(id).w(36).h(20).rounded(10).p(2).flex().flex_none().cursor_pointer()
      .bg(on ? t.accent : t.hover).when(on, el => el.justify_end())
      .on_click(action)
      .child(div().w(16).h(16).rounded(8).bg(on ? t.accent_foreground : t.muted));
  }
  render() {
    const t = theme();
    const off = shared(OFF) ?? [];
    const flip = key => setShared(OFF, off.includes(key) ? off.filter(k => k !== key) : [...off, key]);
    const note = this.failed || this.agents.length === 0;
    // A popup is as tall as its content, so the list needs a height to scroll in. 56 is the frame, padding
    // and the 44px header, and matches the opener's (saved-settings-menu) height.
    return v_flex().id("harnesses").track_focus(this.handle).w_full().h(Math.min(480, 56 + (this.agents.length + (note ? 1 : 0)) * 31)).min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e) => { if (e.key === "escape") closeOverlay(props().overlay); })
      .child(v_flex().h(44).flex_none().px(9).pt(4).gap(2)
        .child(div().font_semibold().text_color(t.foreground).child("Harnesses"))
        .child(div().text_size(11.5).text_color(t.dim).child("Agents offered in the + menu")))
      .child(v_flex().flex_1().min_h(0).id("harness-list").overflow_y_scrollbar()
        .children(this.agents.map(a => h_flex().id(`harness-${a.key}`).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
          .child(a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14))
          .child(div().flex_1().min_w(0).truncate().text_color(a.installed ? t.foreground : t.dim).child(a.name))
          .when(!a.installed, el => el.child(div().text_size(11).text_color(t.dim).child("not installed")))
          .child(this.toggle(t, `switch-${a.key}`, !off.includes(a.key), () => flip(a.key)))))
        .when(note, el => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? "Could not check installed agents" : "Checking installed agents…"))));
  }
}
