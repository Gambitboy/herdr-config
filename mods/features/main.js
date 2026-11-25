// The Features page: every feature built on top of Herdr, with screenshots of it in several states.
// It is the `features` block in layouts/saved-spaces.json, shown in place of `main`; the status bar's icon toggles it.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, run } from "herdr";
import { FEATURES } from "./features.js";
import { SHOTS } from "./shots.js";

// Shows the terminals again in place of this page.
export function closeFeatures() {
  run("layout.hide", { id: "features" });
  run("layout.show", { id: "main" });
}

const SHOT_H = 520; // shots show at their own size, up to this height

export default class Features extends View {
  init() {
    this.picked = FEATURES[0].id;
  }

  render() {
    const t = theme();
    const f = FEATURES.find((x) => x.id === this.picked);
    const shots = SHOTS[f.id] ?? [];

    const nav = v_flex().id("nav").w(220).h_full().flex_none().p(8).gap(2).border_r(1).border_color(t.border).overflow_y_scroll()
      .children(FEATURES.map((x) => h_flex().id(`nav-${x.id}`).h(30).px(10).items_center().rounded(7).cursor_pointer()
        .bg(x.id === this.picked ? t.selected : t.background).text_color(x.id === this.picked ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.picked = x.id; cx.notify(); })
        .child(div().flex_1().truncate().child(x.name))
        .child(div().text_size(11).text_color(t.dim).child(String((SHOTS[x.id] ?? []).length || "")))));

    const shot = (s) => v_flex().gap(6).flex_none()
      .child(div().rounded(8).border_1().border_color(t.border).overflow_hidden()
        .child(image(`mods/features/shots/${s.file}`).w(Math.round((s.w / s.h) * Math.min(SHOT_H, s.h))).h(Math.min(SHOT_H, s.h))))
      .child(div().text_size(11.5).text_color(t.muted).child(s.caption));

    const detail = v_flex().id("detail").h_full().flex_1().min_w(0).px(24).py(20).gap(14).overflow_y_scroll()
      .child(div().text_size(18).font_semibold().child(f.name))
      .child(div().text_color(t.muted).child(f.about))
      .child(h_flex().gap(8).text_size(12).child(div().text_color(t.dim).child("Open")).child(div().child(f.open)))
      .when(f.keys.length > 0, (el) => el.child(h_flex().gap(10).flex_wrap().text_size(12)
        .children(f.keys.map(([k, what]) => h_flex().gap(6).items_center()
          .child(div().px(6).rounded(4).border_1().border_color(t.border).bg(t.raised).font_family("Menlo").text_size(11).child(k))
          .child(div().text_color(t.muted).child(what))))))
      .child(div().h(1).bg(t.border))
      .child(shots.length
        ? h_flex().gap(16).flex_wrap().items_start().children(shots.map(shot))
        : div().text_color(t.dim).child("No screenshots yet."));

    return v_flex().size_full().min_h(0).rounded(10).border_1().border_color(t.border).bg(t.background).text_size(13).text_color(t.foreground).overflow_hidden()
      .child(h_flex().h(40).flex_none().px(14).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().font_semibold().child("Features"))
        .child(div().id("close").size(24).rounded(6).flex().items_center().justify_center().text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => closeFeatures())
          .child(svg("mods/workspace-chrome/x.svg").size(14))))
      .child(h_flex().flex_1().min_h(0).child(nav).child(detail));
  }
}
