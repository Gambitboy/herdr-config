// Workspace spaces: saved spaces first (folders kept in shared("saved.spaces"),
// listed even with nothing open), then the rest under "Not saved". Stable colored
// avatars, worktrees under their checkout, grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. A space with one tab shows that tab's agent
// status; with more, its tabs do. Click to switch, right-click for its menu, drag to reorder.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout, home, settings, checking } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const KEY = "saved.spaces";
// Machines that can't be used now: their layout can't be read, or their core says they're unreachable or need a login.
// shared("machines.down") holds the core's verdict (refreshMachines); machines() is read live.
const DOWN = "machines.down";
const downMachines = () => new Set([...(shared(DOWN) ?? []), ...machines().filter((m) => m.name && m.layout === "unavailable").map((m) => m.name)]);
// Spaces on a machine that is down are left out of the list: nothing in them can be used or closed.
const usable = () => { const down = downMachines(); return spaces().filter((s) => !s.machine || !down.has(s.machine)); };
const GROUPS = "saved.groups";
const saved = () => shared(KEY) ?? [];
const groups = () => shared(GROUPS) ?? [];
const SELECTION = "saved.selection";
const OPEN_ONLY = "saved.openOnly";
const selected = () => new Set(shared(SELECTION) ?? []);
// Shift-click adds a row to the multi-selection, or takes it out again.
const toggle = (key) => {
  const sel = selected();
  sel.has(key) ? sel.delete(key) : sel.add(key);
  setShared(SELECTION, [...sel]);
};
const clearSelection = () => { if (selected().size) setShared(SELECTION, []); };
const bulkMenu = () => openOverlay({ mod: "saved-spaces-menu", kind: "popup", width: 220, height: 220, props: { kind: "bulk" } });
// A new space shows up a moment after space.new; past this, stop waiting for it.
const OPENING = 10000;

// A tab's label, as the tab bar shows it: a name the person gave, else its agent's live title, else its program.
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
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
// A saved space with nothing open: its own folder, looked at so it can list its worktrees.
const savedWhere = (e) => JSON.stringify([e.machine ?? null, e.folder]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// `git worktree list --porcelain`: the repo's worktrees (less missing ones), as { path, branch }.
function worktrees(out) {
  return out.split("\n\n").map((block) => {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    const ref = lines.find((l) => l.startsWith("branch "))?.slice(7);
    if (!path || lines.includes("bare") || lines.some((l) => l.startsWith("prunable"))) return null;
    return { path, branch: ref ? ref.replace(/^refs\/heads\//, "") : "(detached)" };
  }).filter(Boolean);
}
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const paint = (color, t) => (color.startsWith("#") ? color : (MARK[color] ?? t[color]));

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

// The room an agent status takes on a row, with its gap: "Needs you", or a 7-12px glyph.
const statusRoom = (st) => (st === "blocked" ? 62 : st ? 14 + 8 : 0);

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked, trees }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(usable().map((s) => s.id));
    this.before = new Set(this.shown);
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.pressedSaved = null;
    this.overSaved = null;
    this.pressedGroup = null;
    this.overGroup = null;
    this.tabsOpen = new Set(); // saved entry ids whose tab list is unfolded
    this.treesOpen = new Set(); // saved entry ids whose worktree list is unfolded (never both lists at once)
    this.branchHover = null; // the space, tab or worktree whose branch tag the pointer is over
    this.tagWidth = {}; // branch -> { cut, full }: its text's measured width, cut to 10 characters and whole
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    this.refreshMachines(cx);
    cx.timer.every(5000, cx => this.refreshMachines(cx));
    // Disk use and ping of connected remote machines: every 5 s for the first minute, then every 30 s.
    this.health = {};
    cx.spawn(async (cx) => {
      for (let n = 0; ; n++) {
        await this.checkHealth(cx);
        await cx.sleep(n < 12 ? 5000 : 30000);
      }
    });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    this.link();
    this.leaveDown();
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // The shown space is on a machine that went down: show the first open space in the sidebar instead.
  leaveDown() {
    const active = spaces().find((s) => s.active);
    if (!active?.machine || !downMachines().has(active.machine)) return;
    if (this.left?.id === active.id && Date.now() - this.left.at < 2000) return;
    const target = this.firstOpen();
    if (!target) return;
    this.left = { id: active.id, at: Date.now() };
    run("space.select", { id: target });
  }

  // The first open space in sidebar order: per machine (this computer first), its saved spaces (loose, then by
  // group), then its unsaved ones.
  firstOpen() {
    const open = new Set(usable().map((s) => s.id));
    const entries = saved();
    const gs = groups();
    const known = new Set(gs.map((g) => g.id));
    const linked = new Set(entries.map((e) => e.space).filter(Boolean));
    const rows = this.ordered().filter((r) => !linked.has(r.w.id));
    const names = [null, ...[...new Set([...entries.map((e) => e.machine), ...rows.map((r) => r.w.machine)].filter(Boolean))].sort()];
    for (const m of names) {
      const here = entries.filter((e) => (e.machine ?? null) === m);
      const list = [...here.filter((e) => !known.has(e.group)), ...gs.filter((g) => (g.machine ?? null) === m).flatMap((g) => here.filter((e) => e.group === g.id))];
      const e = list.find((e) => open.has(e.space));
      if (e) return e.space;
      const r = rows.find((r) => (r.w.machine ?? null) === m);
      if (r) return r.w.id;
    }
    return null;
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const ids = new Set(sp.map((s) => s.id));
    const keys = new Set([...Object.values(at), ...saved().filter((e) => !ids.has(e.space)).map(savedWhere)].filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      const down = this.machines.filter((m) => m.state === "unreachable" || m.state === "needs_login").map((m) => m.name).sort();
      if (JSON.stringify(down) !== JSON.stringify(shared(DOWN) ?? [])) setShared(DOWN, down);
      cx.notify();
    });
  }

  // One `hc exec --on <machine> df -P /` per connected remote machine: its round trip is a ping sample
  // (the last 10 are averaged), its output the root filesystem's use.
  async checkHealth(cx) {
    if (checking()) return;
    for (const m of this.machines.filter((k) => k.state === "connected").map((k) => k.name)) {
      const start = Date.now();
      const r = await hc(["exec", "--on", m, "sh", "-c", "df -P /; head -1 /proc/stat; grep -E '^Mem(Total|Available):' /proc/meminfo"]).catch(() => null);
      const ms = Date.now() - start, h = this.health[m] ?? (this.health[m] = { pings: [] });
      if (!r?.stdout) continue;
      h.pings = [...h.pings, ms].slice(-10);
      const lines = r.stdout.trim().split("\n");
      const f = lines.find((l) => /\s\/$/.test(l))?.split(/\s+/);
      if (f) h.disk = { pct: parseInt(f[4], 10), free: Number(f[3]) * 1024, size: Number(f[1]) * 1024 };
      // CPU: the busy share of /proc/stat since the last check. Memory: MemTotal less MemAvailable.
      const cpu = lines.find((l) => l.startsWith("cpu "))?.trim().split(/\s+/).slice(1).map(Number);
      if (cpu) {
        const idle = cpu[3] + (cpu[4] || 0), total = cpu.reduce((a, b) => a + b, 0);
        if (h.stat && total > h.stat.total) h.cpu = Math.round(100 * (1 - (idle - h.stat.idle) / (total - h.stat.total)));
        h.stat = { idle, total };
      }
      const kb = (k) => Number(lines.find((l) => l.startsWith(k))?.match(/\d+/)?.[0]);
      const memTotal = kb("MemTotal:"), memFree = kb("MemAvailable:");
      if (memTotal && memFree >= 0) h.mem = Math.round(100 * (memTotal - memFree) / memTotal);
    }
    cx.notify();
  }

  // Storage % and average ping after a connected remote machine's name; amber and red past their limits.
  healthTags(m, t) {
    const h = this.health[m];
    if (!h?.disk || !h.pings.length) return [];
    const ping = Math.round(h.pings.reduce((a, b) => a + b, 0) / h.pings.length), pct = h.disk.pct;
    const level = (v, amber, red) => (v >= red ? t.ansi1 : v >= amber ? t.blocked : t.dim);
    const gb = (b) => `${(b / 1e9).toFixed(b < 1e10 ? 1 : 0)} GB`;
    return [h_flex().id(`machine-health-${m}`).flex_none().gap(6).items_center()
      .tooltip(`Disk /: ${pct}% used, ${gb(h.disk.free)} free of ${gb(h.disk.size)} · ping ${ping} ms (average of the last ${h.pings.length})`)
      .when(h.cpu != null, (el) => el.child(h_flex().gap(3).items_center().text_color(level(h.cpu, 70, 90))
        .child(svg("mods/saved-spaces/cpu.svg").size(11).flex_none()).child(`${h.cpu}%`)))
      .when(h.mem != null, (el) => el.child(h_flex().gap(3).items_center().text_color(level(h.mem, 70, 90))
        .child(svg("mods/saved-spaces/memory.svg").size(11).flex_none()).child(`${h.mem}%`)))
      .child(h_flex().gap(3).items_center().text_color(level(pct, 80, 90))
        .child(svg("mods/saved-spaces/hard-drive.svg").size(11).flex_none()).child(`${pct}%`))
      .child(div().text_color(level(ping, 150, 300)).child(`${ping} ms`))];
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [[branch, counts], list] = await both(both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      ), exec("git", ["worktree", "list", "--porcelain"], { cwd, on }));
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git`, trees: list.code === 0 ? worktrees(list.stdout) : [] };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "saved-spaces-menu", kind: "popup", width: 200, height: 260, props: { kind: "unsaved", space: w.id } });
  }

  // Ties each saved space to the live space opened for it; one whose space closed goes back to none.
  link() {
    const list = saved();
    const sp = spaces();
    const ids = new Set(sp.map((s) => s.id));
    const claimed = new Set(list.map((e) => e.space).filter((id) => ids.has(id)));
    // Only a space that appeared since the last look can be the one just opened.
    const fresh = new Set(sp.map((s) => s.id).filter((id) => !this.before.has(id)));
    this.before = ids;
    // Until a machine's layout is ready its spaces are missing from spaces(): keep their links.
    const ready = new Set(machines().filter((m) => m.name && m.layout === "ready").map((m) => m.name));
    const next = list.map((e) => {
      if (ids.has(e.space) || (e.machine && !ready.has(e.machine))) return e;
      if (!e.opening) return e.space ? { ...e, space: null } : e;
      const s = sp.find((s) => fresh.has(s.id) && (s.machine ?? null) === (e.machine ?? null) && !claimed.has(s.id) && (s.folder || (s.machine ? "" : home())) === (e.openAt ?? e.folder) && s.name === e.name);
      if (s) { claimed.add(s.id); return { ...e, space: s.id, opening: null, openAt: null }; }
      return Date.now() - e.opening > OPENING ? { ...e, space: null, opening: null, openAt: null } : e;
    });
    if (next.some((e, i) => e !== list[i])) setShared(KEY, next);
    const keys = new Set([...next.map((e) => `e:${e.id}`), ...sp.map((s) => `s:${s.id}`)]);
    const sel = shared(SELECTION) ?? [];
    if (sel.some((k) => !keys.has(k))) setShared(SELECTION, sel.filter((k) => keys.has(k)));
  }

  // Opens a saved space on its machine with its first terminal in its folder, or in `at` (one of its worktrees).
  open(e, at = null) {
    if (e.opening && Date.now() - e.opening < OPENING) return;
    setShared(KEY, saved().map((x) => (x.id === e.id ? { ...x, opening: Date.now(), openAt: at } : x)));
    run("space.new", { folder: at ?? e.folder, name: e.name, machine: e.machine ?? "" });
  }

  savedRow(e, n, t, ps, collapsed) {
    const s = usable().find((x) => x.id === e.space);
    const on = Boolean(s?.active);
    const fill = this.fill(e.id, t);
    const g = s ? (this.git[where(s, ps)] ?? null) : null;
    // Its repo's worktrees other than its own folder, wherever its terminal is now.
    const trees = ((s ? g : this.git[savedWhere(e)])?.trees ?? []).filter((x) => x.path !== e.folder);
    const from = saved().findIndex((x) => x.id === this.pressedSaved);
    const avatar = h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(spaceAvatar(e.name));
    const el = (collapsed ? h_flex().w(RAIL_CELL).h(26).rounded(6).justify_center() : v_flex().px(8).h(rowHeight({})).justify_center().rounded(8))
      .relative()
      .id(`saved-${e.id}`)
      .flex_none()
      .when(!s, (el) => el.opacity(0.42))
      .border_1().border_color(this.picked(`e:${e.id}`) ? t.accent : "#00000000")
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((st) => st.bg(t.hover)))
      .when(this.pressedSaved !== null && this.overSaved === e.id && this.pressedSaved !== e.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(from < n, (line) => line.bottom(0))
          .when(from > n, (line) => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressedSaved = e.id;
        this.overSaved = e.id;
      })
      .on_mouse_move((_ev, cx) => {
        const source = saved().find((x) => x.id === this.pressedSaved);
        const over = source && (source.group ?? null) === (e.group ?? null) && (source.machine ?? null) === (e.machine ?? null) ? e.id : null;
        if (this.pressedSaved !== null && this.overSaved !== over) {
          this.overSaved = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (ev, cx) => {
        const from = this.pressedSaved;
        const over = this.overSaved;
        if (ev.modifiers.shift && from === e.id) {
          this.pressedSaved = null;
          this.overSaved = null;
          toggle(`e:${e.id}`);
          cx.notify();
          return;
        }
        this.pressedSaved = null;
        this.overSaved = null;
        if (from !== null && from !== e.id && over === e.id) {
          const list = saved();
          const moving = list.find((x) => x.id === from);
          const rest = list.filter((x) => x.id !== from);
          if (moving) {
            rest.splice(list.findIndex((x) => x.id === e.id), 0, moving);
            setShared(KEY, rest);
          }
        } else if (from === e.id) {
          clearSelection();
          if (s) run("space.select", { id: s.id });
          else this.open(e);
        }
        cx.notify();
      })
      .on_mouse_down("right", () => (selected().size > 1 ? bulkMenu() : openOverlay({ mod: "saved-spaces-menu", kind: "popup", width: 200, height: 270, props: { kind: "saved", entry: e } })));
    if (collapsed) return railCell(el.child(avatar));
    const tabs = s?.tabs ?? [];
    const status = tabs.length === 1 ? tabs[0].status : null;
    const inCard = groups().some((x) => x.id === e.group);
    const { tail, tip } = g ? this.gitTail(g, null, e.name, t, tabs.length > 1, `saved-${e.id}`, { trees: trees.length, status, inCard }) : { tail: div().flex_1(), tip: null };
    const row = el.child(h_flex().gap(9).items_center()
      .child(avatar)
      .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(t.foreground).child(e.name))
      .child(tail)
      .when(trees.length > 0, (el) => el.child(this.treeCount(e.id, trees, t)))
      .when(tabs.length > 1, (el) => el.child(this.tabCount(e.id, s, t)))
      .when(Boolean(status), (el) => el.child(this.status(status, t))));
    const head = tip ? v_flex().flex_none().child(row).child(tip) : row;
    return this.withTrees(this.withTabs(head, e.id, s, t, ps, inCard), e, s, trees, t, ps, inCard);
  }

  picked(key) { return selected().has(key); }

  // What a tab or worktree row gives everything but its branch tag: sidebar and card padding, indent,
  // icon, a few letters of the title, the status it shows, and the gaps between them.
  subRowTaken(inCard, status) {
    return 20 + (inCard ? 10 : 0) + 35 + (14 + 8) + 24 + 8 + statusRoom(status) + 8;
  }

  // What a space row gives everything but its branch tag: padding, avatar (or a worktree's indent and icon),
  // its whole name (about 7.2px a character), repo, ahead/behind, worktree count and status.
  spaceRowTaken(name, repo, g, trees, status, inCard, tree) {
    const counts = [g.ahead, g.behind].filter((n) => n > 0).reduce((sum, n) => sum + 5 + (String(n).length + 1) * 6.5, 0);
    return 20 + (inCard ? 10 : 0) + 16 + (tree ? 22 + 13 + 9 : 18 + 9) + name.length * 7.2 + 9 + (repo ? repo.length * 6.8 + 5 : 0) + counts
      + (trees ? 9 + 25 + String(trees).length * 6.5 : 0) + statusRoom(status);
  }

  // A space with 2+ tabs: its tab count on the row; clicking it unfolds the tabs under the row.
  tabCount(key, s, t) {
    const stop = (_ev, cx) => cx.stop_propagation();
    return h_flex().id(`tabs-count-${key}`).flex_none().h(20).px(5).gap(3).items_center().rounded(5)
      .text_size(11).text_color(t.dim).cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_mouse_up("left", (_ev, cx) => {
        cx.stop_propagation();
        if (this.tabsOpen.has(key)) this.tabsOpen.delete(key);
        else { this.tabsOpen.add(key); this.treesOpen.delete(key); }
        cx.notify();
      })
      .child(String(s.tabs.length))
      .child(svg(`mods/workspace-chrome/chevron-${this.tabsOpen.has(key) ? "down" : "right"}.svg`).size(10).flex_none());
  }

  withTabs(row, key, s, t, ps, inCard = false) {
    const tabs = s?.tabs ?? [];
    if (tabs.length < 2 || !this.tabsOpen.has(key)) return row;
    return v_flex().flex_none().gap(4).child(row).children(tabs.map((tab, i) => {
      const lit = s.active && tab.active;
      const lead = ps.find((p) => p.tab === tab.id && p.program?.agent) ?? ps.find((p) => p.tab === tab.id);
      const program = lead?.program;
      const branch = lead?.branch;
      const status = tab.status;
      const { tag, tip } = branch ? this.branchTag(tab.id, branch, this.subRowTaken(inCard, status), t) : {};
      const item = h_flex().id(`tab-${tab.id}`).h(24).pl(35).pr(8).gap(8).items_center().rounded(6).text_size(12)
        .text_color(lit ? t.foreground : t.muted)
        .when(lit, (el) => el.bg(t.hover))
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(() => {
          run("space.select", { id: s.id });
          run("tab.select", { id: tab.id });
        })
        .on_mouse_down("right", () => openOverlay({ mod: "saved-spaces-menu", kind: "popup", width: 200, height: 150,
          props: { kind: "tab", path: lead?.cwd || s.folder || home(), on: s.machine ?? null, branch: lead?.branch ?? null } }))
        .when(Boolean(program?.icon), (el) => el.child(program.tint ? svg(program.icon).size(14).flex_none().text_color(t.muted) : image(program.icon).size(14).flex_none()))
        .child(div().flex_1().min_w(0).truncate().child(tabLabel(tab, ps)))
        .when(Boolean(tag), (el) => el.child(tag))
        .when(Boolean(status), (el) => el.child(this.status(status, t)));
      return tip ? v_flex().flex_none().child(item).child(tip) : item;
    }));
  }

  // A git branch as a tag, cut to 10 characters: { tag, tip }. Hovering shows it whole: the tag widens
  // when the whole name fits beside the rest of the row (`taken` px), else `tip` opens under the row.
  // Both slide. Herdr can't measure text ahead, so two hidden copies of it report their widths once drawn;
  // until then the widths are estimated at ~6.3px a character.
  branchTag(id, branch, taken, t) {
    const tag = div().id(`branch-${id}`).flex_none().h(16).px(5).rounded(4)
      .border_1().border_color(t.foreground + "26").bg(t.foreground + "14")
      .text_size(10.5).text_color(t.muted).flex().items_center();
    if (branch.length <= 10) return { tag: tag.child(branch), tip: null };
    const short = `${branch.slice(0, 10)}\u2026`;
    const size = this.tagWidth[branch];
    const known = size?.cut != null && size?.full != null;
    const sidebar = find(layout(), "sidebar")?.size?.px ?? 0;
    const fits = (known ? size.full : branch.length * 6.3) + 12 <= sidebar - taken;
    const open = this.branchHover === id;
    const measure = (which, text) => div().id(`branch-${id}-${which}`).absolute().left(0).top(0).opacity(0).whitespace_nowrap().child(text)
      .on_size_change((s, cx) => {
        const width = s.width / (settings().zoom || 1);
        if (this.tagWidth[branch]?.[which] === width) return;
        this.tagWidth[branch] = { ...this.tagWidth[branch], [which]: width };
        cx.notify();
      });
    // The text is cut by characters, not by GPUI's truncate, whose ellipsis can land before the tenth
    // character; the width only animates the reveal. The extra pixel absorbs measuring rounding.
    const el = tag.relative().overflow_hidden()
      .on_hover((over, cx) => {
        this.branchHover = over ? id : (this.branchHover === id ? null : this.branchHover);
        cx.notify();
      })
      .when(known, (el) => el.w((open && fits ? size.full : size.cut) + 12 + 1).transition("width", 120)
        .child(div().flex_none().whitespace_nowrap().child(open && fits ? branch : short)))
      .when(!known, (el) => el.child(short).child(measure("cut", short)).child(measure("full", branch)));
    const tip = fits ? null : v_flex().id(`branch-tip-${id}`).flex_none().overflow_hidden()
      .h(open ? 28 : 0).opacity(open ? 1 : 0).transition("height", 120).transition("opacity", 120)
      .child(h_flex().pt(4).pr(8).justify_end().child(div().h(24).px(8).flex().items_center().rounded(6).border_1()
        .border_color(t.border).bg(t.popover).text_size(11.5).text_color(t.foreground).whitespace_nowrap().child(branch)));
    return { tag: el, tip };
  }

  // A saved space in a repo with other worktrees: their count on the row; clicking it unfolds them under the row.
  treeCount(key, trees, t) {
    const stop = (_ev, cx) => cx.stop_propagation();
    return h_flex().id(`trees-count-${key}`).flex_none().h(20).px(5).gap(3).items_center().rounded(5)
      .text_size(11).text_color(t.dim).cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground))
      .when(this.treesOpen.has(key), (el) => el.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_mouse_up("left", (_ev, cx) => {
        cx.stop_propagation();
        if (this.treesOpen.has(key)) this.treesOpen.delete(key);
        else { this.treesOpen.add(key); this.tabsOpen.delete(key); }
        cx.notify();
      })
      .child(String(trees.length))
      .child(svg("mods/workspace-chrome/branch.svg").size(12).flex_none());
  }

  // The unfolded worktree list. A worktree with a tab in it (a terminal there or below) is lit,
  // and clicking it shows that tab (the active one when it is there); else clicking opens a new
  // tab in this space in its folder, or opens the space there when nothing is open in it.
  withTrees(row, e, s, trees, t, ps, inCard = false) {
    const key = e.id;
    if (!trees.length || !this.treesOpen.has(key)) return row;
    return v_flex().flex_none().gap(4).child(row).children(trees.map((tree) => {
      const id = `tree-${key}-${tree.path}`;
      const inside = (cwd) => cwd === tree.path || cwd?.startsWith(`${tree.path}/`);
      const there = (s?.tabs ?? []).filter((tab) => ps.some((p) => p.tab === tab.id && inside(p.cwd)));
      const lit = there.length > 0;
      const { tag, tip } = this.branchTag(id, tree.branch, this.subRowTaken(inCard, null), t);
      const item = h_flex().id(id).h(24).pl(35).pr(8).gap(8).items_center().rounded(6).text_size(12)
        .text_color(lit ? t.foreground : t.muted)
        .when(lit, (el) => el.bg(t.hover))
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("right", () => openOverlay({ mod: "saved-spaces-menu", kind: "popup", width: 200, height: 120,
          props: { kind: "tree", repo: e.folder, on: e.machine ?? null, path: tree.path, branch: tree.branch, tabs: there.map((tab) => tab.id) } }))
        .on_click(() => {
          if (!s) return this.open(e, tree.path);
          run("space.select", { id: s.id });
          if (lit) run("tab.select", { id: (there.find((tab) => tab.active) ?? there[0]).id });
          else run("tab.new", { space: s.id, folder: tree.path });
        })
        .child(svg("mods/workspace-chrome/branch.svg").size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(base(tree.path)))
        .child(tag);
      return tip ? v_flex().flex_none().child(item).child(tip) : item;
    }));
  }

  // A tab's agent status, drawn as the agents list draws it.
  status(st, t) {
    if (st === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (st === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    if (st === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(t.done ?? t.dim);
  }

  fill(id, t) {
    return paint((shared("space.colors") ?? {})[id] ?? "ansi6", t);
  }

  // A group as a card: a title bar (click folds, drag reorders groups, right-click for its menu) over its spaces.
  // On the rail, a colored bar over its spaces.
  groupCard(gr, members, t, ps, collapsed, entries) {
    const color = paint(gr.color, t);
    const rows = gr.folded ? [] : members.map((e) => this.savedRow(e, entries.indexOf(e), t, ps, collapsed));
    if (collapsed) return [railCell(div().id(`group-${gr.id}`).w(18).h(2).my(5).rounded(1).bg(color)), ...rows];
    const list = groups();
    const at = list.findIndex((g) => g.id === gr.id);
    const from = list.findIndex((g) => g.id === this.pressedGroup);
    const title = h_flex().id(`group-title-${gr.id}`).h(24).px(6).gap(7).items_center().rounded(6)
      .text_size(11.5).text_color(t.muted).cursor_pointer().hover((st) => st.bg(t.hover))
      .on_mouse_down("left", () => {
        this.pressedGroup = gr.id;
        this.overGroup = gr.id;
      })
      .on_mouse_up("left", (_ev, cx) => {
        const from = this.pressedGroup;
        const over = this.overGroup;
        this.pressedGroup = null;
        this.overGroup = null;
        if (from === gr.id) setShared(GROUPS, groups().map((g) => (g.id === gr.id ? { ...g, folded: !g.folded } : g)));
        else if (from !== null && over === gr.id) this.moveGroup(from, gr.id);
        cx.notify();
      })
      .on_mouse_down("right", () => openOverlay({ mod: "saved-spaces-menu", kind: "popup", width: 200, height: 220, props: { kind: "group", group: gr } }))
      .child(div().size(8).flex_none().rounded_full().bg(color))
      .child(div().flex_1().min_w(0).truncate().child(gr.name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(members.length)))
      .child(svg(`mods/workspace-chrome/chevron-${gr.folded ? "right" : "down"}.svg`).size(11).flex_none());
    return [v_flex().id(`group-${gr.id}`).relative().flex_none().mt(8).mb(2).p(4).rounded(10)
      .border_1().border_color(t.border).bg(t.background)
      .on_mouse_move((_ev, cx) => {
        if (this.pressedGroup !== null && this.overGroup !== gr.id) {
          this.overGroup = gr.id;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_ev, cx) => {
        const from = this.pressedGroup;
        const over = this.overGroup;
        if (from === null || from === gr.id) return;
        this.pressedGroup = null;
        this.overGroup = null;
        if (over === gr.id) this.moveGroup(from, gr.id);
        cx.notify();
      })
      .when(this.pressedGroup !== null && this.overGroup === gr.id && this.pressedGroup !== gr.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(from < at, (line) => line.bottom(-6))
          .when(from > at, (line) => line.top(-6)),
      ))
      .child(title)
      .children(rows)];
  }

  moveGroup(from, to) {
    const list = groups();
    const moving = list.find((g) => g.id === from);
    if (!moving) return;
    const rest = list.filter((g) => g.id !== from);
    rest.splice(list.findIndex((g) => g.id === to), 0, moving);
    setShared(GROUPS, rest);
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = usable(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The list: per machine, its saved spaces (`savedFor(machine)`: { rows, active }), then "Not saved" and
  // the rest. Under a header per machine once one isn't this computer; without one, the list as it always was.
  grouped(t, collapsed, savedFor, openOnly) {
    const linked = new Set(saved().map((e) => e.space).filter(Boolean));
    const rows = this.ordered().filter((r) => !linked.has(r.w.id));
    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...saved().map(e => e.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const divider = (m, unsaved) => openOnly || !unsaved ? [] : !collapsed
      ? [h_flex().id(`not-saved-${m ?? "local"}`).h(26).flex_none().px(8).pt(6).gap(8).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_none().child("Not saved")).child(div().flex_1().h(1).bg(t.border))]
      : [railCell(div().id(`not-saved-${m ?? "local"}`).w(18).h(1).my(6).bg(t.border))];
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || usable().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      const mine = savedFor(null), line = mine.rows.length ? divider(null, rows.length) : [];
      // A space just opened for a saved entry counts as new for a moment; "Not saved" mustn't flash for it.
      const at = rows.findIndex(r => r.w.active);
      this.activeAt = mine.active >= 0 ? mine.active : at >= 0 ? mine.rows.length + line.length + at : -1;
      return [...mine.rows, ...line, ...rows.map(draw)];
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_initial().min_w(0).truncate().child(m ?? "This computer"))
          .when(Boolean(m) && connected, el => el.children(this.healthTags(m, t)))
          .child(div().flex_1())
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(`Add a folder on ${m ?? "this computer"}`)
            .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "saved-folders", kind: "dialog", width: 520, height: 480, props: { machine: m } }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const kept = savedFor(m), line = kept.rows.length ? divider(m, mine.length) : [];
      const body = kept.rows.length || mine.length ? [...kept.rows, ...line, ...mine.map(draw)] : [loading(m) ? loadingRow(m) : cell(empty)];
      const items = [cell(head), ...guidance, ...(folded ? [] : body)];
      const first = folded ? -1 : kept.active >= 0 ? kept.active : mine.some(r => r.w.active) ? kept.rows.length + line.length + mine.findIndex(r => r.w.active) : -1;
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Only what's unusual, after the name: "herdr [spike] \u21912 \u21931", the branch as a tag: { tail, tip }. The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  // With 2 or more tabs the branch shows on each tab instead.
  gitTail(g, tree, name, t, tabbed, id, { trees = 0, status = null, inCard = false } = {}) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = tabbed || same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const { tag, tip } = branch ? this.branchTag(id, branch, this.spaceRowTaken(name, repo, g, trees, status, inCard, tree), t) : {};
    const tail = h_flex()
      .flex_auto()
      .min_w(repo || branch ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(repo), (el) => el.child(div().min_w(0).truncate().child(repo)))
      .when(Boolean(tag), (el) => el.child(tag))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
    return { tail, tip };
  }

  row({ w, i, g, tree }, t) {
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : usable().findIndex(s => s.id === this.pressed);
    const fill = this.fill(w.id, t);
    const status = w.tabs.length === 1 ? w.tabs[0].status : null;
    const { tail, tip } = g ? this.gitTail(g, tree, w.name, t, w.tabs.length > 1, `space-${w.id}`, { status }) : { tail: div().flex_1(), tip: null };
    const el = v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .border_1().border_color(this.picked(`s:${w.id}`) ? t.accent : "#00000000")
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (ev, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (ev.modifiers.shift && from === w.id) toggle(`s:${w.id}`);
        else if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) {
          clearSelection();
          run("space.select", { id: w.id });
        }
        cx.notify();
      })
      .on_mouse_down("right", () => (selected().size > 1 ? bulkMenu() : this.menu(w)))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(spaceAvatar(w.name))))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(t.foreground).child(w.name))
          .child(tail)
          .when(w.tabs.length > 1, (el) => el.child(this.tabCount(w.id, w, t)))
          .when(Boolean(status), (el) => el.child(this.status(status, t))),
      );
    return this.withTabs(tip ? v_flex().flex_none().child(el).child(tip) : el, w.id, w, t, panes());
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = usable();
    const entries = saved();
    // Spaces hidden while their machine is down keep their colours.
    const ids = new Set([...spaces().map(p => p.id), ...entries.map(e => e.id)]);
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    for (const e of entries) {
      if (kept[e.id] || e.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[e.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    const ps = panes();
    const gs = groups();
    const known = new Set(gs.map((g) => g.id));
    const inGroup = (e) => known.has(e.group);
    const isActive = (e) => sp.some((p) => p.id === e.space && p.active);
    // Open only (shared("saved.openOnly")): the saved spaces with something open, in sidebar order, then the
    // unsaved ones, in one list without group cards or the "Not saved" divider.
    const openOnly = Boolean(shared(OPEN_ONLY));
    const isOpen = (e) => sp.some((p) => p.id === e.space && (p.tabs ?? []).length);
    // One machine's saved spaces: loose ones, then its own group cards (each group belongs to one machine).
    const savedFor = (m) => {
      const here = entries.filter((e) => (e.machine ?? null) === m);
      const loose = here.filter((e) => !inGroup(e));
      const mineGs = gs.filter((g) => (g.machine ?? null) === m);
      const flat = openOnly ? [...loose, ...mineGs.flatMap((g) => here.filter((e) => e.group === g.id))].filter(isOpen) : loose;
      const rows = flat.map((e) => this.savedRow(e, entries.indexOf(e), t, ps, collapsed));
      let active = flat.findIndex(isActive);
      for (const g of openOnly ? [] : mineGs) {
        const members = here.filter((e) => e.group === g.id);
        const card = this.groupCard(g, members, t, ps, collapsed, entries);
        if (active < 0 && members.some(isActive)) {
          active = rows.length + (collapsed ? (g.folded ? 0 : 1 + members.findIndex(isActive)) : 0);
        }
        rows.push(...card);
      }
      return { rows, active };
    };
    this.activeAt = -1;
    const list = this.grouped(t, collapsed, savedFor, openOnly);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child(div().flex_1().child("Spaces"))
          .child(div().id("open-only").size(26).flex_none().flex().items_center().justify_center().rounded(6)
            .when(openOnly, (d) => d.bg(t.hover).text_color(t.foreground)).hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(openOnly ? "Show all spaces" : "Show open spaces only")
            .on_click(() => setShared(OPEN_ONLY, !openOnly)).child(svg("mods/saved-spaces/filter.svg").size(14))))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => openOverlay({ mod: "saved-spaces-menu", kind: "popup", width: 200, height: saved().some((e) => !e.machine && e.folder === home()) ? 58 : 100, props: { kind: "add" } })).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; this.pressedSaved = null; this.overSaved = null; this.pressedGroup = null; this.overGroup = null; cx.notify(); })
        .children(list));
  }
}
