// Claude usage per account, opened from the status bar's Usage button. `saved-status` fetches it
// (shared("usage.accounts")); opening this asks for a fresh fetch (shared("usage.poll")). Esc closes.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, shared, setShared, run, home } from "herdr";

// What to give an agent when usage.json is missing.
const SETUP = "Set up the Usage button in my Herdr app on this machine: write ~/.config/herdr-app/usage.json listing every Claude Code account here, as the Usage section of ~/.config/herdr-app/AGENTS.local.md describes.";

// Bars as the Claude status line colours them: green under 33%, amber under 67%, red above.
const tone = (t, pct) => (pct < 33.333 ? t.ansi2 : pct < 66.666 ? t.ansi3 : t.ansi1);
const left = (at) => {
  const m = Math.max(0, Math.round((at - Date.now()) / 60000));
  return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
};
// Time until the login runs out: 27d from 10 days, then 7d 23h, then 16h 15min under a day.
const loginLeft = (at) => {
  const m = Math.floor((at - Date.now()) / 60000);
  if (m <= 0) return null;
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return d >= 10 ? `${d}d` : d >= 1 ? `${d}d ${h}h` : `${h}h ${m % 60}min`;
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (at) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

export default class Usage extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!props()?.demo) setShared("usage.poll", Date.now());
    cx.timer.every(1000, (cx) => cx.notify());
  }

  // Signs the account in again in a new tab (Claude Code opens the browser); the tab closes when it's done.
  renew(a) {
    const claude = "claude";
    run("tab.new", { folder: home(), argv: a.dir ? ["env", `CLAUDE_CONFIG_DIR=${a.dir}`, claude, "auth", "login"] : [claude, "auth", "login"] });
    closeOverlay(props().overlay);
  }

  render() {
    const t = theme();
    // props().demo: sample { accounts, shown } for the Features page's screenshots.
    const demo = props()?.demo;
    const all = demo?.accounts ?? shared("usage.accounts") ?? {};
    const order = Object.keys(all);
    const shown = demo?.shown ?? shared("usage.shown") ?? order[0];
    const setup = !demo && shared("usage.setup");
    const meter = (label, l, week) => h_flex().gap(10).items_center().text_size(12).text_color(t.muted)
      .child(div().w(76).flex_none().child(label))
      .child(div().flex_1().h(6).rounded(3).bg(t.border).overflow_hidden()
        .when(Boolean(l), (el) => el.child(div().h_full().rounded(3).w(`${Math.min(100, l.pct)}%`).bg(tone(t, l.pct)))))
      .child(div().w(44).flex_none().text_right().text_color(l && l.pct >= 100 ? t.ansi1 : l ? t.foreground : t.dim).child(l ? `${Math.round(l.pct)}%` : "–"))
      .child(div().w(150).flex_none().text_right().text_color(t.dim)
        .child(!l?.resets ? "not started" : week ? `${DAYS[new Date(l.resets).getDay()]} ${clock(l.resets)} · ${left(l.resets)}` : `in ${left(l.resets)}`));

    const card = (alias, i) => {
      const a = all[alias] ?? { alias };
      return v_flex().px(14).py(12).gap(9).when(i > 0, (el) => el.border_t(1).border_color(t.border))
        .child(h_flex().gap(8).items_center().whitespace_nowrap()
          .child(div().font_semibold().font_family("Menlo").text_size(12.5).child(alias))
          .when(Boolean(a.plan), (el) => el.child(div().px(6).rounded(4).border_1().border_color(t.border).bg(t.raised).text_size(10.5).text_color(t.muted).child(a.plan)))
          .when(alias === shown, (el) => el.child(div().text_size(10.5).text_color(t.ansi2).child("● in use here")))
          .child(div().flex_1().text_right().text_size(12).text_color(t.dim).truncate().child(a.email ? (a.loginUntil && loginLeft(a.loginUntil) ? `${a.email} (${loginLeft(a.loginUntil)})` : a.email) : "")))
        .when(Boolean(a.expired), (el) => el.child(h_flex().gap(8).items_center().text_size(11.5).text_color(t.ansi3)
          .child(div().flex_1().child(a.at ? `Login expired · numbers from ${clock(a.at)}` : "Login expired"))
          .child(div().id(`renew-${alias}`).px(10).py(2).rounded(6).border_1().border_color(t.border).bg(t.raised).text_color(t.foreground)
            .cursor_pointer().hover((s) => s.opacity(0.85)).on_click(() => this.renew(a)).child("Renew"))))
        .when(Boolean(a.error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(a.error)))
        .child(meter("5 hours", a.five, false))
        .child(meter("Week", a.week, true))
        .child(meter("Fable week", a.fable, true));
    };

    return v_flex().id("usage").track_focus(this.handle).size_full().min_h(0).bg(t.popover).text_size(12.8).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .child(h_flex().px(14).py(12).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(14).font_semibold().child("Claude usage")).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .when(!setup, (el) => el.child(v_flex().flex_1().min_h(0).children(order.map(card))))
      .when(Boolean(setup), (el) => el.child(v_flex().px(14).py(12).gap(10).text_size(12)
        .child(div().text_color(t.muted).child("Usage needs setup on this machine: it lists the Claude accounts in ~/.config/herdr-app/usage.json, which isn't there yet. Give your agent this:"))
        .child(div().p(10).rounded(6).border_1().border_color(t.border).bg(t.raised).font_family("JetBrains Mono").text_size(11.5).child(SETUP))
        .child(h_flex().child(div().id("copy-setup").px(10).py(2).rounded(6).border_1().border_color(t.border).bg(t.raised)
          .cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => cx.write_to_clipboard(SETUP)).child("Copy")))));
  }
}
