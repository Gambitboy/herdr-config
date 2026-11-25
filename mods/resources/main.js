// What each open tab uses, laid out like the saved-spaces sidebar, opened from the status bar's CPU · Mem button.
// A view only: it refreshes every 2 s while open. Esc closes.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, exec, shared, spaces, panes, home, window } from "herdr";

const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const paint = (color, t) => (color?.startsWith("#") ? color : (MARK[color] ?? t[color] ?? t.accent));

const out = async (cmd, args) => {
  const r = await exec(cmd, args).catch(() => null);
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

export default class Resources extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.pids = {}; // terminal address -> its shell's pid (from `hc get`)
    this.use = null; // { terminals: { address: { cpu, kb } }, herdr: { cpu, kb } }; cpu is a share of the whole Mac
    this.cores = 0;
    // props().demo: a sample for the Features page's screenshots, drawn instead of live data: { spaces, panes,
    // saved, groups, colors, use: { terminals: { address: { cpu, kb } }, herdr: { cpu, kb } }, mac: { cpu, used, total } }.
    // A sample copy polls nothing.
    this.demo = props()?.demo ?? null;
    if (this.demo) { this.use = this.demo.use; return; }
    cx.spawn((cx) => this.sample(cx));
    cx.timer.every(2000, (cx) => { cx.spawn((cx) => this.sample(cx)); });
  }

  // Each terminal's use is its shell and everything under it (CPU as a share of all cores); Herdr's is the app and herdr-core outside the terminals.
  async sample(cx) {
    this.cores ||= Number(await (window()?.platform === "linux" ? out("nproc", []) : out("sysctl", ["-n", "hw.ncpu"]))) || 1;
    const hc = `${home()}/.local/bin/hc`;
    const addresses = [...new Set(panes().map((p) => p.terminal).filter(Boolean))];
    await Promise.all(addresses.filter((a) => !this.pids[a]).map(async (a) => {
      const pid = JSON.parse((await out(hc, ["get", a, "--json"])) || "{}").pid;
      if (pid) this.pids[a] = String(pid);
    }));
    const procs = new Map();
    const kids = new Map();
    if (window()?.platform === "linux") await this.linuxProcs(procs, kids);
    else {
      const ps = await out("ps", ["-axo", "pid=,ppid=,pcpu=,rss=,command="]);
      for (const line of ps.split("\n")) {
        const m = /^\s*(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(.*)$/.exec(line);
        if (!m) continue;
        procs.set(m[1], { cpu: Number(m[3].replace(",", ".")) / this.cores, kb: Number(m[4]), cmd: m[5] });
        kids.set(m[2], [...(kids.get(m[2]) ?? []), m[1]]);
      }
    }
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
    for (const a of addresses) if (procs.has(this.pids[a])) terminals[a] = tree(this.pids[a]);
    const herdr = { cpu: 0, kb: 0 };
    for (const [pid, p] of procs) {
      if (inTerminal.has(pid) || !/herdr-core|herdr-app|Herdr\.app\//.test(p.cmd)) continue;
      herdr.cpu += p.cpu;
      herdr.kb += p.kb;
    }
    this.use = { terminals, herdr };
    cx.notify();
  }

  // Linux: each process's CPU is its share of all cores' time since the last sample (/proc/<pid>/stat
  // against /proc/stat), as Activity Monitor shows it; the first sample reads 0. Memory is its resident pages.
  async linuxProcs(procs, kids) {
    this.page ||= Number(await out("getconf", ["PAGESIZE"])) || 4096;
    const text = await out("sh", ["-c", "cat /proc/stat /proc/[0-9]*/stat 2>/dev/null; true"]);
    const total = (/^cpu\s+(.*)$/m.exec(text)?.[1] ?? "").split(/\s+/).map(Number).reduce((a, b) => a + b, 0);
    const last = this.last ?? { total: 0, ticks: new Map() };
    const span = total - last.total;
    const ticks = new Map();
    for (const line of text.split("\n")) {
      const close = line.lastIndexOf(")");
      const pid = /^(\d+) \(/.exec(line)?.[1];
      if (!pid || close < 0) continue;
      const f = line.slice(close + 2).split(" ");
      const used = Number(f[11]) + Number(f[12]);
      ticks.set(pid, used);
      const before = last.ticks.get(pid);
      const cpu = last.total && span > 0 && before !== undefined ? Math.max(0, ((used - before) / span) * 100) : 0;
      procs.set(pid, { cpu, kb: (Number(f[21]) * this.page) / 1024, cmd: line.slice(line.indexOf("(") + 1, close) });
      kids.set(f[1], [...(kids.get(f[1]) ?? []), pid]);
    }
    this.last = { total, ticks };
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
      const sum = { cpu: 0, kb: 0, agent: false };
      for (const p of ps.filter((p) => p.tab === tab.id && p.terminal)) {
        const u = use?.terminals[p.terminal];
        if (!u) continue;
        sum.cpu += u.cpu;
        sum.kb += u.kb;
        if (p.program?.agent || p.status) sum.agent = true;
      }
      return sum;
    };
    const add = (list) => list.reduce((a, b) => ({ cpu: a.cpu + b.cpu, kb: a.kb + b.kb }), { cpu: 0, kb: 0 });

    const nums = (u) => [div().w(56).flex_none().text_right().child(use ? cpu(u.cpu) : "–"), div().w(76).flex_none().text_right().child(use ? mb(u.kb) : "–")];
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

    const rows = [...saved.filter((e) => !known.has(e.group)).flatMap(entryRows)];
    for (const g of groups) {
      const members = saved.filter((e) => e.group === g.id && open(e.space));
      if (!members.length) continue;
      const total = add(members.flatMap((e) => (open(e.space).tabs ?? []).map(tabUse)));
      rows.push(v_flex().id(`g-${g.id}`).flex_none().p(4).gap(2).rounded(10).border_1().border_color(t.border).bg(t.background)
        .child(line(`gt-${g.id}`, [div().size(8).flex_none().rounded_full().bg(paint(g.color, t)), div().min_w(0).truncate().text_size(11.5).child(g.name)], total, "muted"))
        .children(members.flatMap(entryRows)));
    }
    const unsaved = live.filter((s) => !linked.has(s.id) && (s.tabs ?? []).length);
    if (unsaved.length) {
      rows.push(h_flex().h(22).px(8).gap(8).items_center().text_size(11).text_color(t.dim).child("Not saved").child(div().flex_1().h(1).bg(t.border)));
      rows.push(...unsaved.flatMap((s) => spaceRows(s, s.id)));
    }
    rows.push(div().h(1).mx(4).my(2).bg(t.border));
    rows.push(line("herdr", [div().child("Herdr (app and core)")], use?.herdr ?? { cpu: 0, kb: 0 }, "muted"));

    // Memory by kind: Herdr, terminals running an agent, other terminals.
    const allTabs = live.flatMap((s) => s.tabs ?? []).map(tabUse);
    const kinds = [
      ["Herdr", "#a9c4f5", use?.herdr.kb ?? 0],
      ["Agents", "#5b8def", add(allTabs.filter((u) => u.agent)).kb],
      ["Other terminals", t.dim, add(allTabs.filter((u) => !u.agent)).kb],
    ];
    const whole = kinds.reduce((a, k) => a + k[2], 0) || 1;
    const gb = (b) => `${(b / 1024 ** 3).toFixed(1)}`;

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
