// Keep computer awake: pick On, Agent or Off (shared("awake.mode")); saved-status runs caffeinate to match.
// ↑/↓ move, Enter picks, Esc closes.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, shared, setShared } from "herdr";

const MODES = [
  ["on", "On", "Keep this computer awake continuously"],
  ["agent", "Agent", "Stay awake while an agent is working"],
  ["off", "Off", "Allow normal system sleep behavior"],
];

export default class Awake extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    // props().demo: a sample { mode, active } for the Features page's screenshots.
    this.demo = props()?.demo ?? null;
    this.at = Math.max(0, MODES.findIndex(([id]) => id === (this.demo?.mode ?? shared("awake.mode") ?? "off")));
  }

  pick(i) {
    setShared("awake.mode", MODES[i][0]);
    closeOverlay(props().overlay);
  }

  render() {
    const t = theme();
    const mode = this.demo?.mode ?? shared("awake.mode") ?? "off";
    const name = MODES.find(([id]) => id === mode)?.[1] ?? "Off";
    return v_flex().id("awake").track_focus(this.handle).size_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % MODES.length;
        else if (e.key === "up") this.at = (this.at + MODES.length - 1) % MODES.length;
        else if (e.key === "enter") this.pick(this.at);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .child(h_flex().px(8).h(28).items_center().text_size(11.5)
        .child(div().flex_1().font_semibold().text_color(t.foreground).child("Keep computer awake"))
        .child(div().text_color(t.dim).child(`${name}${(this.demo ? this.demo.active : shared("awake.active")) ? " · Active" : ""}`)))
      .children(MODES.map(([id, label, detail], i) => h_flex().id(`mode-${id}`).px(8).py(6).gap(10).rounded(7).items_start()
        .when(i === this.at, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).cursor_pointer()
        .on_click(() => this.pick(i))
        .child(h_flex().w(8).h(18).flex_none().items_center().justify_center().when(id === mode, (el) => el.child(div().size(7).rounded_full().bg(t.foreground))))
        .child(v_flex().gap(1).child(div().text_color(t.foreground).child(label)).child(div().text_size(11.5).text_color(t.dim).child(detail)))));
  }
}
