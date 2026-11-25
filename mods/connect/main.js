// What the Herdr mobile app needs to connect to this Mac, opened from the status bar's Connect button.
// Click a row to copy its value. Esc closes.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, exec, shared } from "herdr";

const out = async (cmd, args) => {
  const r = await exec(cmd, args).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : "";
};

// The SSH port sshd is set to (22 unless its config says otherwise), and whether anything answers on it.
async function ssh() {
  const conf = await out("sh", ["-c", "cat /etc/ssh/sshd_config /etc/ssh/sshd_config.d/* 2>/dev/null"]);
  const port = /^\s*Port\s+(\d+)/im.exec(conf)?.[1] ?? "22";
  const r = await exec("nc", ["-z", "-G", "1", "127.0.0.1", port]).catch(() => null);
  return { port, on: r?.code === 0 };
}

export default class Connect extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.copied = null;
    this.rows = null;
    // props().demo: a sample { phones, machine, wifi, tailscale, user, port } for the Features page's screenshots,
    // shown instead of this computer's.
    const d = props()?.demo;
    if (d) {
      this.rows = [["Machine", d.machine], ["Wi-Fi IP", d.wifi], ["Tailscale IP", d.tailscale], ["Username", d.user], ["Port", d.port]];
      return;
    }
    cx.spawn(async (cx) => {
      const [name, user, wifi, tailscale, port] = await Promise.all([
        out("scutil", ["--get", "ComputerName"]), out("id", ["-un"]),
        out("ipconfig", ["getifaddr", "en0"]), out("tailscale", ["ip", "-4"]), ssh(),
      ]);
      this.rows = [
        ["Machine", name],
        ["Wi-Fi IP", wifi],
        ["Tailscale IP", tailscale.split("\n")[0]],
        ["Username", user],
        ["Port", port.port, port.on ? null : "Remote Login is off"],
      ];
      cx.notify();
    });
  }

  render() {
    const t = theme();
    // Counted by the status bar (saved-status/linked.js).
    this.phones = props()?.demo ? props().demo.phones : shared("connect.phones") ?? null;
    const row = ([label, value, note], i) => h_flex().id(`row-${i}`).h(30).px(8).gap(10).items_center().rounded(6)
      .when(Boolean(value), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { cx.write_to_clipboard(value); this.copied = i; cx.notify(); }))
      .child(div().w(90).flex_none().text_color(t.muted).child(label))
      .child(div().flex_1().min_w(0).truncate().text_color(value ? t.foreground : t.dim).child(value || "—"))
      .when(Boolean(note), (el) => el.child(div().flex_none().text_size(11).text_color(t.blocked).child(note)))
      .when(this.copied === i, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("Copied")));
    return v_flex().id("connect").track_focus(this.handle).size_full().min_h(0).bg(t.popover).p(8).text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        closeOverlay(props()?.overlay);
        cx.stop_propagation();
      })
      .child(h_flex().h(30).px(8).gap(10).items_center()
        .child(div().w(90).flex_none().text_color(t.muted).child("Phone"))
        .child(div().size(6).flex_none().rounded(3).bg(this.phones ? t.ansi2 : t.ansi1))
        .child(div().text_color(t.foreground).child(this.phones === null ? "Checking…" : this.phones ? (this.phones === 1 ? "Connected" : `${this.phones} connected`) : "Not connected")))
      .child(div().h(1).mx(8).my(4).bg(t.border))
      .children(this.rows ? this.rows.map(row) : [div().p(8).text_color(t.dim).child("Reading…")]);
  }
}
