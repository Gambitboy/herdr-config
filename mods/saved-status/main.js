import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, agents, theme, run, window, keys, openOverlay, shared, setShared, exec, layout, props } from "herdr";
import { linked } from "./linked.js";
import { load } from "./load.js";
import { usage, accountOf } from "./usage.js";
import { awake, icon, setIcon } from "./awake.js";

const USAGE_EVERY = 5 * 60 * 1000;

export default class WorkspaceStatus extends View {
  // Connect is green while a phone is connected (an SSH session running `herdr-core connect`), else red.
  // The Mac's CPU and memory load shows beside it, shared as shared("resources.mac") for the Resources popup.
  init(_props, cx) {
    this.phones = null;
    this.load = null;
    this.ticks = {};
    // props().demo: sample { phones, load, ports, branch, agents, needs, awake: { mode, active }, usage: { accounts, shown } } for the
    // Features page's screenshots. A sample bar shows only that and polls nothing (no caffeinate, no fetch).
    this.demo = props()?.demo ?? null;
    if (this.demo) {
      Object.assign(this, { phones: this.demo.phones, load: this.demo.load, ports: this.demo.ports, shownAccount: this.demo.usage?.shown });
      return;
    }
    const poll = async (cx) => {
      const [n, l] = await Promise.all([linked(), load(this.ticks)]);
      if (n !== this.phones) { this.phones = n; setShared("connect.phones", n); }
      this.load = l;
      setShared("resources.mac", l);
      // Omarchy's coffee icon mirrors whether Herdr keeps the computer awake, and switching it sets the mode:
      // a change Herdr didn't make (or the icon lit when Herdr starts) turns the mode On or Off.
      let mode = shared("awake.mode") ?? "off";
      const working = agents().some((a) => a.status === "working");
      const lit = await icon();
      if (lit !== null && lit !== this.iconSeen) {
        const active = mode === "on" || (mode === "agent" && working);
        if (this.iconSeen === undefined ? lit && !active : lit !== active) setShared("awake.mode", (mode = lit ? "on" : "off"));
      }
      const on = await awake(mode === "on" || (mode === "agent" && working));
      if (lit !== null && lit !== on) await setIcon(on);
      this.iconSeen = lit === null ? null : on;
      if (on !== shared("awake.active")) setShared("awake.active", on);
      // Listening TCP ports, counted by port.
      const tcp = await exec("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "n"]).catch(() => null);
      this.ports = new Set((tcp?.stdout ?? "").split("\n").filter((l) => l[0] === "n").map((l) => l.split(":").pop())).size;
      cx.notify();
    };
    cx.spawn(poll);
    cx.timer.every(3000, (cx) => { cx.spawn(poll); cx.spawn((cx) => this.claude(cx)); });
    cx.spawn((cx) => this.claude(cx));
  }

  // Claude usage: every 5 minutes, or soon after the Usage popup asks (shared("usage.poll")), for all accounts,
  // shared as shared("usage.accounts"). The button shows the account the shown tab's Claude Code runs under, else the first.
  // shared("usage.setup") is true while usage.json has no accounts.
  async claude(cx) {
    const asked = shared("usage.poll") ?? 0;
    if (!this.fetching && (Date.now() - (this.fetched ?? 0) > USAGE_EVERY || asked > (this.fetched ?? 0))) {
      this.fetching = true;
      this.fetched = Date.now();
      const fetched = await usage(shared("usage.accounts") ?? {});
      setShared("usage.setup", !fetched);
      setShared("usage.accounts", fetched ?? {});
      this.fetching = false;
    }
    const space = spaces().find((s) => s.active);
    const tab = space?.tabs?.find((t) => t.active);
    const term = panes().find((p) => p.tab === tab?.id && p.app === "claude-code")?.terminal ?? null;
    if (term !== this.term) {
      this.term = term;
      this.shownAccount = term ? await accountOf(term) : null;
      setShared("usage.shown", this.shownAccount);
    }
    cx.notify();
  }

  // Keep awake: its mode, and a dot that is green while the Mac is being kept awake.
  awakeButton(t) {
    const mode = this.demo?.awake?.mode ?? shared("awake.mode") ?? "off";
    const active = this.demo ? this.demo.awake?.active : shared("awake.active");
    return h_flex().id("awake").gap(6).items_center().text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.muted))
      .on_click(() => openOverlay({ mod: "awake", kind: "popup", width: 260, height: 196 }))
      .child(svg("mods/awake/coffee.svg").size(13))
      .child({ on: "On", agent: "Agent", off: "Off" }[mode] ?? "Off")
      .child(div().size(6).rounded(3).bg(active ? t.ansi2 : t.dim));
  }

  // 5h % | resets in | Wk % | resets in, for one account; the 5h part hides once the week is used up.
  usageButton(t) {
    const all = this.demo?.usage?.accounts ?? shared("usage.accounts") ?? {};
    const first = Object.keys(all)[0];
    const alias = this.shownAccount ?? first;
    const setup = !this.demo && shared("usage.setup");
    const a = all[alias];
    const left = (at) => {
      const m = Math.max(0, Math.round((at - Date.now()) / 60000));
      return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
    };
    const sep = () => div().text_color(t.border).child("|");
    // As the popup's bars: green under 33%, amber under 67%, red above.
    const tone = (pct) => (pct < 33.333 ? t.ansi2 : pct < 66.666 ? t.ansi3 : t.ansi1);
    const part = (label, l) => [div().text_color(t.muted).child(label), div().text_color(tone(l?.pct ?? 0)).child(l ? `${Math.round(l.pct)}%` : "0%"),
      ...(l?.resets ? [sep(), div().text_color(t.dim).child(left(l.resets))] : [])];
    const full = (a?.week?.pct ?? 0) >= 100;
    return h_flex().id("usage").gap(5).items_center().cursor_pointer().hover((s) => s.opacity(0.8))
      .on_click(() => openOverlay({ mod: "usage", kind: "popup", width: 540 }))
      .child(svg("mods/saved-status/anthropic.svg").size(12).flex_none().text_color("#d97757"))
      .when(Boolean(alias) && alias !== first, (el) => el.child(div().text_color(t.dim).child(alias)))
      .when(!a?.week, (el) => el.child(div().text_color(t.dim).child(setup ? "Usage needs setup" : "Usage")))
      .when(Boolean(a?.week) && !full, (el) => el.children([...part("5h", a.five), sep()]))
      .when(Boolean(a?.week), (el) => el.children(part("Wk", a.week)));
  }

  // Toggles the Features page in place of the terminals (the layout's `features` and `main` blocks).
  featuresButton(t) {
    const find = (n, id) => (n?.id === id ? n : (n?.children ?? []).map((c) => find(c, id)).find(Boolean));
    const shown = () => { const n = find(layout(), "features"); return Boolean(n) && !n.hidden; };
    return div().id("features").text_color(shown() ? t.foreground : t.dim).cursor_pointer().hover((s) => s.text_color(t.muted))
      .on_click((_e, cx) => {
        const open = shown();
        run(open ? "layout.hide" : "layout.show", { id: "features" });
        run(open ? "layout.show" : "layout.hide", { id: "main" });
        cx.notify();
      })
      .child(svg("mods/workspace-chrome/layers.svg").size(13));
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render() {
    const t = theme();
    const pct = (v) => (v == null ? "–" : `${Math.round(v)}%`);
    // Amber from 70%, red from 90%.
    const heat = (v) => (v >= 90 ? t.ansi1 : v >= 70 ? t.ansi3 : t.foreground);
    const d = this.demo;
    const space = d ? { machine: null, branch: d.branch } : spaces().find(s => s.active);
    const count = d ? d.agents : agents().length;
    const needs = d ? d.needs : agents().filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), el => el.child(label("branch", space.branch)))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${count} ${count === 1 ? "agent" : "agents"}`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .child(div().w(1).h(12).bg(t.border))
      .child(div().id("connect").text_color(this.phones === null ? t.dim : this.phones ? t.ansi2 : t.ansi1).cursor_pointer().hover((s) => s.opacity(0.8))
        .on_click(() => openOverlay({ mod: "connect", kind: "popup", width: 320, height: 220 })).child("Connect"))
      .child(div().w(1).h(12).bg(t.border))
      .child(h_flex().id("resources").gap(4).items_center().text_color(t.foreground).cursor_pointer().hover((s) => s.opacity(0.8))
        .on_click(() => openOverlay({ mod: "resources", kind: "popup", width: 460, height: 480 }))
        .child("CPU").child(div().text_color(heat(this.load?.cpu)).child(pct(this.load?.cpu)))
        .child("· Mem").child(div().text_color(heat(this.load?.mem)).child(pct(this.load?.mem))))
      .child(div().w(1).h(12).bg(t.border))
      .child(this.usageButton(t))
      .child(div().flex_1())
      .child(this.awakeButton(t))
      .child(div().w(1).h(12).bg(t.border))
      .child(h_flex().id("ports").gap(6).items_center().text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.muted))
        .on_click(() => openOverlay({ mod: "ports", kind: "popup", width: 640, height: 560 }))
        .child(svg("mods/ports/plug.svg").size(13)).child(String(this.ports ?? "–")))
      .child(div().w(1).h(12).bg(t.border))
      .child(div().id("hotkeys").text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.muted))
        .on_click(() => openOverlay({ mod: "hotkeys", kind: "popup", width: 600, height: 400 })).child("Hotkeys"))
      .child(div().w(1).h(12).bg(t.border))
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t)))
      .child(this.featuresButton(t));
  }
}
