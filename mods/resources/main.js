// What each open tab uses, laid out like the saved-spaces sidebar, opened from the status bar's CPU · Mem button.
// A view only: it refreshes every 2 s while open. Esc closes.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, exec, shared, spaces, panes, home, window, machines } from "herdr";

const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const paint = (color, t) => (color?.startsWith("#") ? color : (MARK[color] ?? t[color] ?? t.accent));

// Runs a program here, or on another machine (`on`), and gives its output, or "" when it fails.
const out = async (cmd, args, on = null) => {
  const r = await exec(cmd, args, on ? { on } : undefined).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : "";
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

const mb = (kb) => (kb >= 1024 * 1024 ? `${(kb / 1024 / 1024).toFixed(2)} GB` : `${Math.round(kb / 1024)} MB`);
const cpu = (v) => `${v.toFixed(1)}%`;

// Other machines that are connected: their layout is ready and the sidebar doesn't list them as down.
const remotes = () => {
  const down = new Set(shared("machines.down") ?? []);
  return machines().filter((m) => m.name && m.layout === "ready" && !down.has(m.name)).map((m) => m.name);
};

// Each terminal's use (its shell and everything under it) and the herdr processes outside the terminals.
function tally(procs, kids, addresses, pids) {
  const inTerminal = new Set();
  const tree = (pid) => {
    const sum = { cpu: 0, kb: 0 };
    for (const stack = [pid]; stack.length;) {
      const p = stack.pop();
      const info = procs.get(p);
      if (!info || inTerminal.has(p)) continue;
      inTerminal.add(p);
      sum.cpu += info.cpu;
      sum.kb += info.kb;
      stack.push(...(kids.get(p) ?? []));
    }
    return sum;
  };
  const terminals = {};
  for (const a of addresses) if (procs.has(pids[a])) terminals[a] = tree(pids[a]);
  const herdr = { cpu: 0, kb: 0 };
  for (const [pid, p] of procs) {
    if (inTerminal.has(pid) || !/herdr-core|herdr-app|Herdr\.app\//.test(p.cmd)) continue;
    herdr.cpu += p.cpu;
    herdr.kb += p.kb;
  }
  return { terminals, herdr };
}

// Linux, here or on another machine (`on`): each process's CPU is its share of all cores' time since the last
// sample (/proc/<pid>/stat against /proc/stat), as Activity Monitor shows it; the first sample reads 0. Memory is
// its resident pages. `state` keeps the last sample's counters and, in `cpu`, the whole machine's busy share.
// Gives what it read (with /proc/meminfo), or "" when it couldn't.
async function linuxProcs(procs, kids, state, on = null) {
  state.page ||= Number(await out("getconf", ["PAGESIZE"], on)) || 4096;
  const text = await out("sh", ["-c", "cat /proc/stat /proc/meminfo /proc/[0-9]*/stat 2>/dev/null; true"], on);
  const ticks = (/^cpu\s+(.*)$/m.exec(text)?.[1] ?? "").split(/\s+/).map(Number);
  if (ticks.length < 5) return "";
  const total = ticks.reduce((a, b) => a + b, 0);
  const idle = ticks[3] + ticks[4];
  const last = state.last ?? { total: 0, idle: 0, ticks: new Map() };
  const span = total - last.total;
  state.cpu = last.total && span > 0 ? Math.max(0, Math.min(100, (1 - (idle - last.idle) / span) * 100)) : 0;
  const used = new Map();
  for (const line of text.split("\n")) {
    const close = line.lastIndexOf(")");
    const pid = /^(\d+) \(/.exec(line)?.[1];
    if (!pid || close < 0) continue;
    const f = line.slice(close + 2).split(" ");
    const time = Number(f[11]) + Number(f[12]);
    used.set(pid, time);
    const before = last.ticks.get(pid);
    const cpu = last.total && span > 0 && before !== undefined ? Math.max(0, ((time - before) / span) * 100) : 0;
    procs.set(pid, { cpu, kb: (Number(f[21]) * state.page) / 1024, cmd: line.slice(line.indexOf("(") + 1, close) });
    kids.set(f[1], [...(kids.get(f[1]) ?? []), pid]);
  }
  state.last = { total, idle, ticks: used };
  return text;
}

export default class Resources extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.pids = {}; // terminal address -> its shell's pid (from `hc get`), on that terminal's machine
    this.use = null; // { terminals: { address: { cpu, kb } }, herdr: { cpu, kb } }; cpu is a share of the whole Mac
    this.local = {}; // this computer's Linux counters (linuxProcs)
    // Other machines: { [name]: { use: { terminals, herdr }, load: { cpu, used, total } } }; cpu is a share of that machine.
    this.remote = {};
    this.busy = new Set(); // machines being read now
    this.cores = 0;
    // props().demo: a sample for the Features page's screenshots, drawn instead of live data: { spaces, panes,
    // saved, groups, colors, use: { terminals: { address: { cpu, kb } }, herdr: { cpu, kb } }, mac: { cpu, used, total },
    // remote: { [machine]: { use, load } } }. A sample copy polls nothing.
    this.demo = props()?.demo ?? null;
    if (this.demo) { this.use = this.demo.use; this.remote = this.demo.remote ?? {}; return; }
    this.tick(cx);
    cx.timer.every(2000, (cx) => this.tick(cx));
  }

  // This computer, and each other machine on its own (they answer over ssh, slower), one read at a time each.
  tick(cx) {
    cx.spawn((cx) => this.sample(cx));
    for (const m of remotes()) {
      if (this.busy.has(m)) continue;
      this.busy.add(m);
      cx.spawn(async (cx) => {
        try { await this.sampleRemote(m); } finally { this.busy.delete(m); }
        cx.notify();
      });
    }
  }

  // Each terminal's use is its shell and everything under it (CPU as a share of all cores); Herdr's is the app and herdr-core outside the terminals.
  async sample(cx) {
    this.cores ||= Number(await (window()?.platform === "linux" ? out("nproc", []) : out("sysctl", ["-n", "hw.ncpu"]))) || 1;
    const addresses = [...new Set(panes().map((p) => p.terminal).filter((a) => a && !a.includes("/")))];
    const procs = new Map();
    const kids = new Map();
    await this.findPids(addresses);
    if (window()?.platform === "linux") await linuxProcs(procs, kids, this.local);
    else {
      const ps = await out("ps", ["-axo", "pid=,ppid=,pcpu=,rss=,command="]);
      for (const line of ps.split("\n")) {
        const m = /^\s*(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(.*)$/.exec(line);
        if (!m) continue;
        procs.set(m[1], { cpu: Number(m[3].replace(",", ".")) / this.cores, kb: Number(m[4]), cmd: m[5] });
        kids.set(m[2], [...(kids.get(m[2]) ?? []), m[1]]);
      }
    }
    this.use = tally(procs, kids, addresses, this.pids);
    cx.notify();
  }

  // Each terminal's shell pid, from `hc get` (it answers for other machines' terminals too).
  async findPids(addresses) {
    const hc = `${home()}/.local/bin/hc`;
    await Promise.all(addresses.filter((a) => !this.pids[a]).map(async (a) => {
      const pid = JSON.parse((await out(hc, ["get", a, "--json"])) || "{}").pid;
      if (pid) this.pids[a] = String(pid);
    }));
  }

  // Another machine (Linux): its terminals' use, its herdr-core, and its CPU and memory, all read there.
  async sampleRemote(m) {
    const state = (this.remote[m] ??= { use: null, load: null });
    const addresses = [...new Set(panes().map((p) => p.terminal).filter((a) => a?.startsWith(`${m}/`)))];
    await this.findPids(addresses);
    const procs = new Map();
    const kids = new Map();
    const text = await linuxProcs(procs, kids, state, m);
    if (!text) return;
    state.use = tally(procs, kids, addresses, this.pids);
    const kb = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? 0);
    const total = kb("MemTotal") * 1024;
    state.load = total ? { cpu: state.cpu, used: total - kb("MemAvailable") * 1024, total } : null;
  }

  render() {
    const t = theme();
    const use = this.use;
    const d = this.demo;
    const mac = d ? d.mac : shared("resources.mac");
    const ps = d ? d.panes ?? [] : panes();
    const colors = (d ? d.colors : shared("space.colors")) ?? {};
    const live = d ? d.spaces ?? [] : spaces();
    const saved = (d ? d.saved : shared("saved.spaces")) ?? [];
    const groups = (d ? d.groups : shared("saved.groups")) ?? [];

    // A tab's use, and whether an agent runs in it.
    const tabUse = (tab) => {
      // `known`: its machine has been read at least once.
      const sum = { cpu: 0, kb: 0, agent: false, known: false };
      for (const p of ps.filter((p) => p.tab === tab.id && p.terminal)) {
        const m = p.terminal.includes("/") ? p.terminal.split("/")[0] : null;
        const from = m ? this.remote[m]?.use : use;
        if (from) sum.known = true;
        const u = from?.terminals[p.terminal];
        if (!u) continue;
        sum.cpu += u.cpu;
        sum.kb += u.kb;
        if (p.program?.agent || p.status) sum.agent = true;
      }
      return sum;
    };
    const gb = (b) => `${(b / 1024 ** 3).toFixed(1)}`;
    const add = (list) => list.reduce((a, b) => ({ cpu: a.cpu + b.cpu, kb: a.kb + b.kb, known: a.known || b.known }), { cpu: 0, kb: 0, known: false });

    const nums = (u) => [div().w(56).flex_none().text_right().child(u?.known ? cpu(u.cpu) : "–"), div().w(76).flex_none().text_right().child(u?.known ? mb(u.kb) : "–")];
    const line = (id, name, u, style) => h_flex().id(id).h(style === "tab" ? 26 : 28).pl(style === "tab" ? 34 : 8).pr(4).items_center().rounded(7)
      .text_color(style === "foreground" ? t.foreground : t.muted).when(style === "tab", (el) => el.text_size(12.5))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center().children(name)).children(nums(u));

    const spaceRows = (s, colorKey) => {
      const tabs = (s.tabs ?? []).map((tab) => ({ tab, u: tabUse(tab) }));
      const avatar = h_flex().size(18).flex_none().rounded(5).items_center().justify_center().text_size(10.5).font_weight(700)
        .text_color("#ffffff").bg(paint(colors[colorKey], t)).child([...s.name][0]?.toUpperCase() ?? "?");
      return [
        line(`s-${s.id}`, [avatar, div().min_w(0).truncate().child(s.name)], add(tabs.map((x) => x.u)), "foreground"),
        ...tabs.map(({ tab, u }) => {
          const lead = ps.find((p) => p.tab === tab.id && p.program?.agent) ?? ps.find((p) => p.tab === tab.id);
          const program = lead?.program;
          const icon = program?.icon ? (program.tint ? svg(program.icon).size(14).flex_none().text_color(t.muted) : image(program.icon).size(14).flex_none()) : div().size(14).flex_none();
          return line(`t-${tab.id}`, [icon, div().min_w(0).truncate().child(tabLabel(tab, ps))], u, "tab");
        }),
      ];
    };
    const open = (id) => live.find((s) => s.id === id && (s.tabs ?? []).length);
    const entryRows = (e) => (open(e.space) ? spaceRows(open(e.space), e.id) : []);
    const linked = new Set(saved.map((e) => e.space));
    const known = new Set(groups.map((g) => g.id));

    // Per machine: its saved spaces (loose, then its groups), its unsaved ones, and its herdr processes. With another
    // machine connected, each machine gets a header with its whole CPU and memory.
    const others = d ? Object.keys(this.remote) : remotes();
    const section = (m) => {
      const on = (x) => (x.machine ?? null) === m;
      const mine = saved.filter(on);
      const out = [...mine.filter((e) => !known.has(e.group)).flatMap(entryRows)];
      for (const g of groups.filter(on)) {
        const members = mine.filter((e) => e.group === g.id && open(e.space));
        if (!members.length) continue;
        const total = add(members.flatMap((e) => (open(e.space).tabs ?? []).map(tabUse)));
        out.push(v_flex().id(`g-${g.id}`).flex_none().p(4).gap(2).rounded(10).border_1().border_color(t.border).bg(t.background)
          .child(line(`gt-${g.id}`, [div().size(8).flex_none().rounded_full().bg(paint(g.color, t)), div().min_w(0).truncate().text_size(11.5).child(g.name)], total, "muted"))
          .children(members.flatMap(entryRows)));
      }
      const unsaved = live.filter((s) => on(s) && !linked.has(s.id) && (s.tabs ?? []).length);
      if (unsaved.length) {
        out.push(h_flex().h(22).px(8).gap(8).items_center().text_size(11).text_color(t.dim).child("Not saved").child(div().flex_1().h(1).bg(t.border)));
        out.push(...unsaved.flatMap((s) => spaceRows(s, s.id)));
      }
      out.push(div().h(1).mx(4).my(2).bg(t.border));
      const herdr = m ? this.remote[m]?.use?.herdr : use?.herdr;
      out.push(line(`herdr-${m ?? "local"}`, [div().child(m ? "herdr-core" : "Herdr (app and core)")], herdr ? { ...herdr, known: true } : null, "muted"));
      if (!others.length) return out;
      const load = m ? this.remote[m]?.load : mac;
      const head = h_flex().id(`machine-${m ?? "local"}`).h(28).flex_none().px(8).pr(4).gap(8).items_center().text_size(12).text_color(t.muted)
        .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none())
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).font_semibold().child(m ?? "This computer"))
        .child(div().w(56).flex_none().text_right().child(load ? `${Math.round(load.cpu)}%` : "–"))
        .child(div().w(76).flex_none().text_right().child(load ? `${gb(load.used)} / ${gb(load.total)} GB` : "–"));
      return [head, ...out];
    };
    const rows = [null, ...others].flatMap((m, i) => [...(i ? [div().h(8).flex_none()] : []), ...section(m)]);

    // Memory by kind: Herdr, terminals running an agent, other terminals.
    const allTabs = live.filter((s) => !s.machine).flatMap((s) => s.tabs ?? []).map(tabUse);
    const kinds = [
      ["Herdr", "#a9c4f5", use?.herdr.kb ?? 0],
      ["Agents", "#5b8def", add(allTabs.filter((u) => u.agent)).kb],
      ["Other terminals", t.dim, add(allTabs.filter((u) => !u.agent)).kb],
    ];
    const whole = kinds.reduce((a, k) => a + k[2], 0) || 1;

    return v_flex().id("resources").track_focus(this.handle).size_full().min_h(0).bg(t.popover).text_size(12.8).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .child(h_flex().px(14).py(12).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(14).font_semibold().child("Resources")).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(v_flex().px(14).pt(12).pb(10).gap(8).text_size(12).text_color(t.muted)
        .child(h_flex().gap(6).child("Mac: CPU").child(div().text_color(t.foreground).child(mac ? `${Math.round(mac.cpu)}%` : "–"))
          .child("Mem").child(div().text_color(t.foreground).child(mac ? `${gb(mac.used)} / ${gb(mac.total)} GB` : "–")))
        .child(h_flex().gap(14).flex_wrap().children(kinds.map(([name, color, kb]) => h_flex().gap(5).items_center()
          .child(div().size(6).rounded(3).bg(color)).child(name).child(div().text_color(t.foreground).child(use ? mb(kb) : "–")))))
        .child(h_flex().h(6).rounded(3).overflow_hidden().bg(t.border)
          .children(use ? kinds.map(([, color, kb]) => div().h_full().w(`${(kb / whole) * 100}%`).bg(color)) : [])))
      .child(h_flex().px(14).py(6).text_size(11.5).text_color(t.dim).border_t(1).border_b(1).border_color(t.border)
        .child(div().flex_1().child("Name")).child(div().w(56).text_right().child("CPU")).child(div().w(76).pr(4).text_right().child("Mem")))
      .child(v_flex().id("list").flex_1().min_h(0).px(10).py(8).gap(6).overflow_y_scroll().children(rows));
  }
}
