// Listening ports and the processes holding them, opened from the status bar's plug button.
// Refreshes every 3 s. Favorites are shared("ports.favorites"): [port].
// Keys (while not typing): ↑/↓ or j/k move, space expand, enter open, f favorite, x end (twice), c copy,
// / search, p ports, t TCP, u UDP, a addresses, s sort, d direction, r refresh, Esc closes (or leaves a box).

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, exec, shared, setShared, spaces, panes, home } from "herdr";

const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const paint = (color, t) => (color?.startsWith("#") ? color : (MARK[color] ?? t[color] ?? t.accent));
const ADDRESSES = [["all", "All addresses"], ["local", "Local only"], ["network", "Network"]];
const SORTS = [["name", "Name"], ["pid", "PID"], ["port", "Port"]];
const WILD = new Set(["*", "0.0.0.0", "::", "[::]"]);
const LOCAL = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);
const favorites = () => shared("ports.favorites") ?? [];

const out = async (cmd, args) => {
  const r = await exec(cmd, args).catch(() => null);
  return r ? r.stdout : "";
};

// A tab's label, as the sidebar shows it (the same rule as saved-spaces).
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
function tabLabel(tab, ps) {
  const lead = ps.find((p) => p.tab === tab.id && p.program?.agent) ?? ps.find((p) => p.tab === tab.id);
  const prog = lead?.program?.name;
  const fallback = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return fallback;
  const live = clean(lead.title);
  const path = /^[~/]/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : fallback;
}

// `lsof -F pcn` output: p<pid>, c<command>, n<host:port> lines.
function parse(text, proto, into) {
  let pid = null;
  for (const line of text.split("\n")) {
    if (line[0] === "p") pid = line.slice(1);
    else if (line[0] === "n" && pid) {
      const m = /^(.*):(\d+)$/.exec(line.slice(1));
      if (m) (into[pid] ??= []).push({ proto, host: m[1], port: Number(m[2]) });
    }
  }
}

export default class Ports extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.search = InputState.new({ placeholder: "Process name, path or pid" });
    this.range = InputState.new({ placeholder: "Ports, e.g. 3000-3999" });
    for (const input of [this.search, this.range]) {
      input.on("change", (_e, cx) => { this.at = 0; cx.notify(); });
      input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
      input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
      input.on("submit", (_e, cx) => { input.blur(); this.handle.focus(); cx.notify(); });
    }
    this.typing = false;
    this.procs = [];
    this.pids = {}; // terminal address -> its shell's pid
    this.open = new Set(); // expanded pids
    this.tcp = true;
    this.udp = false;
    this.onlyFavorites = false;
    this.addresses = "all";
    this.sort = "name";
    this.desc = false;
    this.at = 0;
    this.ending = null; // pid pressed End on once
    this.note = null;
    // props().demo: a sample for the Features page's screenshots, drawn instead of live data: { procs: [{ pid, path,
    // addrs: [{ proto, host, port }], space, tab, color }], favorites: [port], search, range, udp, onlyFavorites,
    // addresses, sort, desc, open, ending }. A sample copy polls nothing and writes no shared state.
    this.demo = props()?.demo ?? null;
    if (this.demo) {
      const d = this.demo;
      if (d.search) this.search.set_value(d.search);
      if (d.range) this.range.set_value(d.range);
      for (const k of ["udp", "onlyFavorites", "addresses", "sort", "desc"]) if (k in d) this[k] = d[k];
      this.procs = (d.procs ?? []).map((p) => ({ ...p, name: p.path.split("/").pop(), terminal: null }));
      this.updated = new Date();
      this.applyDemo();
      return;
    }
    cx.spawn((cx) => this.refresh(cx));
    cx.timer.every(3000, (cx) => { cx.spawn((cx) => this.refresh(cx)); });
  }

  // Every listening TCP port and open UDP port, its process, and the Herdr tab it runs in.
  async refresh(cx) {
    if (this.demo) return;
    const [tcp, udp, ps] = await Promise.all([
      out("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]),
      out("lsof", ["-nP", "-iUDP", "-F", "pcn"]),
      out("ps", ["-axo", "pid=,ppid=,comm="]),
    ]);
    const bound = {};
    parse(tcp, "tcp", bound);
    parse(udp, "udp", bound);
    const info = new Map();
    for (const line of ps.split("\n")) {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (m) info.set(m[1], { ppid: m[2], path: m[3] });
    }
    const terms = [...new Set(panes().map((p) => p.terminal).filter(Boolean))];
    await Promise.all(terms.filter((a) => !this.pids[a]).map(async (a) => {
      const pid = JSON.parse((await out(`${home()}/.local/bin/hc`, ["get", a, "--json"])) || "{}").pid;
      if (pid) this.pids[a] = String(pid);
    }));
    const shells = new Map(Object.entries(this.pids).map(([a, pid]) => [pid, a]));
    const terminalOf = (pid) => {
      for (let p = pid, n = 0; p && n < 30; p = info.get(p)?.ppid, n++) if (shells.has(p)) return shells.get(p);
      return null;
    };
    this.procs = Object.entries(bound).map(([pid, addrs]) => {
      const path = info.get(pid)?.path ?? "";
      const seen = new Set();
      return {
        pid: Number(pid), path, name: path.split("/").pop() || "?", terminal: terminalOf(pid),
        addrs: addrs.filter((a) => { const k = `${a.proto} ${a.host}:${a.port}`; return !seen.has(k) && seen.add(k); }),
      };
    });
    this.updated = new Date();
    this.applyDemo();
    cx.notify();
  }

  // The sample's process to expand and to press End on once (by name).
  applyDemo() {
    const named = (name) => this.procs.find((p) => p.name === name);
    if (this.demo?.open && named(this.demo.open)) { this.open.add(named(this.demo.open).pid); this.demo.open = null; }
    if (this.demo?.ending && named(this.demo.ending)) {
      const p = named(this.demo.ending);
      this.ending = p.pid;
      this.note = `Press End again to stop ${p.name} (pid ${p.pid})`;
      this.demo.ending = null;
    }
  }

  // Where a process runs in Herdr: { avatar, color, text } or null.
  where(p, ps, t) {
    if (p.space) return { avatar: [...p.space][0]?.toUpperCase() ?? "?", color: paint(p.color, t), text: `${p.space} › ${p.tab}` };
    const pane = p.terminal && ps.find((x) => x.terminal === p.terminal);
    if (!pane) return null;
    const space = spaces().find((s) => (s.tabs ?? []).some((tab) => tab.id === pane.tab));
    const tab = space?.tabs.find((x) => x.id === pane.tab);
    if (!space || !tab) return null;
    const entry = (shared("saved.spaces") ?? []).find((e) => e.space === space.id);
    const name = entry?.name ?? space.name;
    return { avatar: [...name][0]?.toUpperCase() ?? "?", color: paint((shared("space.colors") ?? {})[entry?.id ?? space.id], t), text: `${name} › ${tabLabel(tab, ps)}` };
  }

  // The ports box: "3000-3999", "5432", or several separated by commas or spaces.
  inRange(port) {
    const text = this.range.value().trim();
    if (!text) return true;
    return text.split(/[\s,]+/).filter(Boolean).some((part) => {
      const [lo, hi] = part.split("-").map(Number);
      return hi ? port >= lo && port <= hi : port === lo;
    });
  }

  favorites() { return this.demo ? this.demo.favorites ?? [] : favorites(); }

  // Processes with the addresses that pass the filters, sorted.
  shown() {
    const q = this.search.value().trim().toLowerCase();
    const favs = new Set(this.favorites());
    const keep = (a) => (a.proto === "tcp" ? this.tcp : this.udp)
      && (this.addresses === "all" || (this.addresses === "local" ? LOCAL.has(a.host) : !LOCAL.has(a.host)))
      && this.inRange(a.port) && (!this.onlyFavorites || favs.has(a.port));
    const list = this.procs
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q) || String(p.pid).includes(q))
      .map((p) => ({ ...p, addrs: p.addrs.filter(keep).sort((a, b) => a.port - b.port) }))
      .filter((p) => p.addrs.length);
    const key = { name: (p) => p.name.toLowerCase(), pid: (p) => p.pid, port: (p) => p.addrs[0].port }[this.sort];
    list.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.pid - b.pid) * (this.desc ? -1 : 1));
    return list;
  }

  // The rows the keyboard moves through: favorites, processes, and the addresses of expanded ones.
  items(list) {
    const rows = this.favorites().map((port) => ({ kind: "fav", port }));
    for (const p of list) {
      rows.push({ kind: "proc", p });
      if (this.open.has(p.pid)) rows.push(...p.addrs.map((a) => ({ kind: "addr", p, a })));
    }
    return rows;
  }

  // The port and pid an item stands for.
  target(it) {
    if (!it) return null;
    if (it.kind === "fav") {
      const p = this.procs.find((x) => x.addrs.some((a) => a.port === it.port));
      return { port: it.port, pid: p?.pid ?? null, name: p?.name };
    }
    return { port: (it.a ?? it.p.addrs[0]).port, pid: it.p.pid, name: it.p.name };
  }

  openPort(port) { exec("open", [`http://localhost:${port}`]); }
  copy(port, cx) { cx.write_to_clipboard(`localhost:${port}`); this.say(`Copied localhost:${port}`, cx); }
  favorite(port) {
    const list = this.favorites();
    if (this.demo) { this.demo.favorites = list.includes(port) ? list.filter((x) => x !== port) : [...list, port]; return; }
    setShared("ports.favorites", list.includes(port) ? list.filter((x) => x !== port) : [...list, port].sort((a, b) => a - b));
  }
  // End asks twice: the first press arms it for that pid.
  end(pid, name, cx) {
    if (!pid) return;
    if (this.ending !== pid) { this.ending = pid; this.say(`Press End again to stop ${name} (pid ${pid})`, cx); return; }
    this.ending = null;
    if (!this.demo) exec("kill", [String(pid)]).then(() => cx.spawn((cx) => this.refresh(cx)));
    this.say(`Stopped ${name} (pid ${pid})`, cx);
  }
  say(text, cx) {
    this.note = text;
    const mine = text;
    cx.timer.after(3000, (cx) => { if (this.note === mine) { this.note = null; this.ending = null; cx.notify(); } });
    cx.notify();
  }

  key(e, cx, rows) {
    const it = rows[this.at];
    const tg = this.target(it);
    const k = e.key;
    if (this.typing) {
      if (k !== "escape" && k !== "down") return;
      this.search.blur(); this.range.blur(); this.handle.focus();
    } else if (k === "escape") return closeOverlay(props().overlay);
    else if (k === "down" || k === "j") this.at = Math.min(rows.length - 1, this.at + 1);
    else if (k === "up" || k === "k") this.at = Math.max(0, this.at - 1);
    else if (k === "space" && it?.p) { this.open.has(it.p.pid) ? this.open.delete(it.p.pid) : this.open.add(it.p.pid); if (it.kind === "addr") this.at = rows.findIndex((r) => r.kind === "proc" && r.p.pid === it.p.pid); }
    else if (k === "enter" && tg?.pid) this.openPort(tg.port);
    else if (k === "f" && tg) this.favorite(tg.port);
    else if (k === "x" && tg) this.end(tg.pid, tg.name, cx);
    else if (k === "c" && tg) this.copy(tg.port, cx);
    else if (k === "/") this.search.focus();
    else if (k === "p") this.range.focus();
    else if (k === "t") this.tcp = !this.tcp;
    else if (k === "u") this.udp = !this.udp;
    else if (k === "a") this.addresses = ADDRESSES[(ADDRESSES.findIndex(([id]) => id === this.addresses) + 1) % ADDRESSES.length][0];
    else if (k === "s") this.sort = SORTS[(SORTS.findIndex(([id]) => id === this.sort) + 1) % SORTS.length][0];
    else if (k === "d") this.desc = !this.desc;
    else if (k === "r") cx.spawn((cx) => this.refresh(cx));
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  render() {
    const t = theme();
    const ps = panes();
    const list = this.shown();
    const rows = this.items(list);
    this.at = Math.min(this.at, Math.max(0, rows.length - 1));
    const favs = this.favorites();
    const ports = new Set(this.procs.flatMap((p) => p.addrs.filter((a) => a.proto === "tcp").map((a) => a.port)));
    const pad = (n) => String(n).padStart(2, "0");
    const time = this.updated ? `${pad(this.updated.getHours())}:${pad(this.updated.getMinutes())}:${pad(this.updated.getSeconds())}` : "–";

    const chip = (id, label, on, click) => h_flex().id(id).h(24).px(9).rounded(6).border_1().items_center().cursor_pointer()
      .border_color(on ? t.accent : t.border).bg(on ? t.selected : t.popover).text_color(on ? t.foreground : t.muted)
      .hover((s) => s.opacity(0.85)).on_click((_e, cx) => { click(); cx.notify(); }).child(label);
    const action = (id, label, click, danger) => div().id(id).px(6).rounded(4).border_1().border_color(danger ? t.ansi1 : t.border)
      .text_size(11).text_color(danger ? t.ansi1 : t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); click(cx); cx.notify(); }).child(label);
    const mono = (text) => div().font_family("Menlo").text_size(12).text_color(t.foreground).child(text);
    const row = (i, id) => h_flex().id(id).h(30).px(8).gap(10).items_center().rounded(7).flex_none()
      .when(i === this.at && !this.typing, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.at = i; this.handle.focus(); cx.notify(); });
    const section = (label, right) => h_flex().px(14).pt(8).pb(4).text_size(11).text_color(t.dim)
      .child(div().flex_1().child(label.toUpperCase())).when(Boolean(right), (el) => el.child(right));
    const star = (on) => div().w(12).text_color(on ? t.ansi3 : t.dim).child(on ? "★" : "☆");

    const favRows = rows.filter((r) => r.kind === "fav").map((r, i) => {
      const tg = this.target(r);
      return row(i, `fav-${r.port}`)
        .child(div().id(`fs-${r.port}`).cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); this.favorite(r.port); cx.notify(); }).child(star(true)))
        .child(div().w(52).child(mono(String(r.port))))
        .child(h_flex().gap(6).items_center().flex_1().text_color(tg.pid ? t.foreground : t.dim)
          .child(div().size(6).rounded(3).bg(tg.pid ? t.ansi2 : t.dim)).child(tg.pid ? tg.name : "offline")
          .when(Boolean(tg.pid), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`pid ${tg.pid}`))))
        .when(Boolean(tg.pid), (el) => el.child(h_flex().gap(4).child(action(`fo-${r.port}`, "Open", () => this.openPort(r.port))).child(action(`fc-${r.port}`, "Copy", (cx) => this.copy(r.port, cx)))));
    });

    const procRows = [];
    rows.forEach((r, i) => {
      if (r.kind === "proc") {
        const p = r.p;
        const uniq = [...new Set(p.addrs.map((a) => a.port))];
        const w = this.where(p, ps, t);
        const shared_ = p.addrs.some((a) => WILD.has(a.host));
        procRows.push(row(i, `p-${p.pid}`)
          .child(svg(`mods/workspace-chrome/chevron-${this.open.has(p.pid) ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim))
          .child(div().flex_none().font_weight(500).text_color(t.foreground).child(p.name))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`pid ${p.pid}`))
          .child(div().flex_none().font_family("Menlo").text_size(12).text_color(t.foreground).child(uniq.slice(0, 3).join(", ")))
          .when(uniq.length > 3, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`+${uniq.length - 3} more`)))
          .child(h_flex().flex_1().min_w(0).justify_end().gap(6).items_center()
            .when(Boolean(w), (el) => el.child(h_flex().min_w(0).gap(5).items_center().text_size(11.5).text_color(t.muted)
              .child(h_flex().size(14).flex_none().rounded(4).items_center().justify_center().text_size(9).font_weight(700).text_color("#ffffff").bg(w.color).child(w.avatar))
              .child(div().min_w(0).truncate().child(w.text))))
            .when(shared_, (el) => el.child(div().flex_none().px(6).rounded(4).border_1().border_color(t.border).bg(t.raised).text_size(10.5).text_color(t.muted).child("Network")))));
      } else if (r.kind === "addr") {
        const { p, a } = r;
        const id = `${p.pid}-${a.proto}-${a.host}-${a.port}`;
        procRows.push(row(i, `a-${id}`).h(26).pl(38)
          .child(div().id(`as-${id}`).cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); this.favorite(a.port); cx.notify(); }).child(star(favs.includes(a.port))))
          .child(div().flex_1().font_family("Menlo").text_size(11.5).text_color(t.muted).child(`${a.proto.toUpperCase()}  ${a.host}:${a.port}`))
          .child(h_flex().gap(4)
            .child(action(`ao-${id}`, "Open", () => this.openPort(a.port)))
            .child(action(`ac-${id}`, "Copy", (cx) => this.copy(a.port, cx)))
            .child(action(`ae-${id}`, this.ending === p.pid ? "End?" : "End", (cx) => this.end(p.pid, p.name, cx), true))));
      }
    });

    const hint = (k, label) => h_flex().gap(4).child(div().text_color(t.accent).child(k)).child(label);
    return v_flex().id("ports").track_focus(this.handle).size_full().min_h(0).bg(t.popover).text_size(12.8).text_color(t.foreground)
      .on_key_down((e, cx) => this.key(e, cx, rows))
      .child(h_flex().px(14).py(12).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().child("Ports"))
        .child(div().flex_1().text_size(12).text_color(t.dim).child(`${ports.size} ports · ${this.procs.length} processes · ${favs.length} favorites`))
        .child(div().text_size(11).text_color(t.dim).child(`Updated ${time} · Esc`)))
      .child(h_flex().px(14).pt(10).pb(4).gap(8)
        .child(div().flex_1().child(Input.new(this.search).h(30).px(10).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12)))
        .child(div().w(170).child(Input.new(this.range).h(30).px(10).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12))))
      .child(h_flex().px(14).pt(6).pb(8).gap(6).items_center().text_size(11.5).text_color(t.dim)
        .child(chip("tcp", "TCP", this.tcp, () => { this.tcp = !this.tcp; }))
        .child(chip("udp", "UDP", this.udp, () => { this.udp = !this.udp; }))
        .child(chip("only-favs", "★", this.onlyFavorites, () => { this.onlyFavorites = !this.onlyFavorites; }))
        .child(chip("addresses", `${ADDRESSES.find(([id]) => id === this.addresses)[1]} ⌄`, this.addresses !== "all",
          () => { this.addresses = ADDRESSES[(ADDRESSES.findIndex(([id]) => id === this.addresses) + 1) % ADDRESSES.length][0]; }))
        .child(div().ml(10).child("Sort"))
        .children(SORTS.map(([id, label]) => chip(`sort-${id}`, label, this.sort === id, () => { this.sort = id; })))
        .child(chip("desc", this.desc ? "↓ desc" : "↑ asc", false, () => { this.desc = !this.desc; })))
      .child(v_flex().id("list").flex_1().min_h(0).overflow_y_scroll().pb(8)
        .when(favRows.length > 0, (el) => el.child(section("Favorites")).child(v_flex().px(8).gap(2).children(favRows)))
        .child(section("Processes", `by ${SORTS.find(([id]) => id === this.sort)[1].toLowerCase()} ${this.desc ? "↓" : "↑"}`))
        .child(v_flex().px(8).gap(2).children(procRows))
        .when(!procRows.length, (el) => el.child(div().px(22).py(8).text_color(t.dim).child("Nothing matches."))))
      .child(h_flex().px(14).py(8).gap(12).flex_wrap().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
        .when(Boolean(this.note), (el) => el.child(div().text_color(t.foreground).child(this.note)))
        .when(!this.note, (el) => el.children([
          hint("↑/↓", "move"), hint("space", "expand"), hint("enter", "open"), hint("f", "favorite"), hint("x", "end"),
          hint("c", "copy"), hint("/", "search"), hint("p", "ports"), hint("t/u/a", "filters"), hint("s", "sort"), hint("r", "refresh"),
        ])));
  }
}
