// The Files panel: a lazy tree of the focused pane's folder with Material icons, Git changes
// (+added −removed) and when each file was last edited, a search over every file, and a viewer
// for code and Markdown (read or edit), changes (inline or split), images and PDFs. The panel can
// fill the work area. Edits save with Cmd-S (Ctrl-S on Linux); saving refuses when the file
// changed on disk since it was read. Unsaved edits keep the file open until saved or discarded.
// Cmd-F (Ctrl-F on Linux) finds in the open file. New file opens md-new for the folder shown.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Popover, Editor, EditorState, Input, InputState, Scrollbar, ScrollHandle, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, openOverlay, run, layout, shared, props } from "herdr";
import { ICONS } from "./icons.js";
import { PER_FOLDER, git, directory, lineCounts, allFiles, isMedia, prepareMedia } from "./fs.js";
import { inlineRows, addedRows, splitRows } from "./diff.js";
import { Find, Diagrams, chord, isMarkdown, codeSyntax, markdownSyntax, markdownView, revealMarkdown, saveText, unsavedLabel, followFile } from "./doc.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

// abs as a path from root ("../x" when it is outside it), the way show() takes files.
function relative(root, abs) {
  const a = root.replace(/\/+$/, "").split("/"), b = abs.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}

// props { file, machine }: a tab showing that one file; its folder is the tree's root instead of the focused pane's.
function location(pin) {
  if (pin) return { cwd: pin.cwd, on: pin.on, space: spaces().find(s => s.active)?.id };
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const TOTAL = 5000, MATCHES = 200, DIFF_CONTEXT = 100000, MAX_TEXT = 400000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// The Material icon for a file or folder name.
function iconFor(name, dir, open) {
  const lower = name.toLowerCase();
  if (dir) return (open ? ICONS.foldersOpen : ICONS.folders)[lower] ?? (open ? ICONS.folderOpen : ICONS.folder);
  if (ICONS.names[lower]) return ICONS.names[lower];
  const parts = lower.split(".");
  for (let i = 1; i < parts.length; i++) {
    const hit = ICONS.ext[parts.slice(i).join(".")];
    if (hit) return hit;
  }
  return ICONS.file;
}
const icon = (name, dir, open) => image(`mods/saved-files/icons/${iconFor(name, dir, open)}.svg`).size(16).flex_none();

// When a file was last edited: now, 5m, 3h, then the date (18oct), with the year when it isn't this year (6jun25).
function age(mtime) {
  if (!mtime) return "";
  const s = Date.now() / 1000 - mtime;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  const d = new Date(mtime * 1000);
  const year = d.getFullYear() === new Date().getFullYear() ? "" : String(d.getFullYear()).slice(2);
  return `${d.getDate()}${MONTHS[d.getMonth()]}${year}`;
}

// The Files panel's column in the layout: hidden `main` and a weight while it fills the work area.
const findNode = (n, id) => (n?.id === id ? n : (n?.children ?? []).map((c) => findNode(c, id)).find(Boolean));
const shown = (id) => { const n = findNode(layout(), id); return Boolean(n) && !n.hidden; };
const isFull = () => !shown("main");

const rowHeight = (size) => Math.ceil(size * 1.8), charWidth = (size) => size * 0.64;
const MODES = [["read", "Read"], ["edit", "Edit"], ["inline", "Inline"], ["split", "Split"]];
const NAME_MIN = 32, FOLDED_W = 76;
const GONE = "This file is no longer available";

// A diff line's text with the find bar's matches on it painted, the current one solid.
function marked(text, marks, t) {
  const out = [];
  let at = 0;
  for (const m of marks) {
    if (m.start > at) out.push(div().child(text.slice(at, m.start)));
    out.push(div().rounded(2).bg(m.current ? t.working : t.working + "40").when(m.current, (el) => el.text_color(t.background)).child(text.slice(m.start, m.end)));
    at = m.end;
  }
  if (at < text.length) out.push(div().child(text.slice(at)));
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    this.diagrams = new Diagrams("mods/saved-files");
    const p = props(), file = typeof p?.file === "string" ? p.file : null;
    this.pin = file ? { cwd: file.slice(0, file.lastIndexOf("/")) || "/", on: p.machine ?? null } : null;
    this.saved = new Map();
    this.handle = cx.focus_handle();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {}; this.counts = {};
    this.query = ""; this.allFiles = null;
    this.search = InputState.new({ placeholder: "Search files" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value(); this.loadAllFiles(cx); cx.notify(); });
    this.search.on("submit", (_e, cx) => { const first = this.matches()[0]; if (first) { this.show(first, cx); this.handle.focus(); } });
    this.find = new Find(() => this.reveal());
    // The editor takes Cmd-F for itself, so the chord is bound to an action inside its fields too.
    cx.bind_keys([{ keystroke: chord("f"), action: "saved-files.find", context: "SavedFiles" }, { keystroke: chord("f"), action: "saved-files.find", context: "SavedFiles > Input" }]);
    this.mdScroll = ScrollHandle.new();
    this.modesW = {}; this.modesFolded = false; this.modesOpen = false;
    this.diffScroll = VirtualListScrollHandle.new();
    this.refresh(cx);
    if (file) this.show(file.slice(file.lastIndexOf("/") + 1), cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    this.openRequested(cx);
    // Closing the panel ends full screen.
    if (this.fullOn && !shown("panel")) this.exitFull(cx);
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  // shared("files.open") { path, machine, at }: a file the link menu's Open in viewer asked for, opened while the panel
  // shows that machine (null: this computer). With unsaved edits it asks to discard first and opens once they are
  // saved or discarded.
  openRequested(cx) {
    const want = shared("files.open");
    if (this.pin || !want?.path || want.at <= (this.opened ?? 0) || !this.root || (want.machine ?? null) !== (this.on ?? null)) return;
    // An old request (from before this copy started, kept in shared.json) is not opened.
    if (want.at !== this.seen) { this.seen = want.at; if (Date.now() - want.at > 10000) { this.opened = want.at; return; } }
    if (this.dirty()) { if (!this.confirm) { this.confirm = true; cx.notify(); } return; }
    this.opened = want.at;
    this.show(relative(this.root, want.path), cx);
    cx.notify();
  }

  key() {
    return JSON.stringify(location(this.pin));
  }

  current(context) {
    return this.context === context && this.key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? `${root}/${path}` : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(this.pin), next = this.key();
    const visiting = next !== this.context?.key;
    if (visiting && this.dirty()) return;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file, mode: this.mode === "edit" ? "read" : this.mode });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.counts = {}; this.show(null); this.error = null; this.limited = false;
      this.allFiles = null; if (this.query) { this.query = ""; this.search.set_value(""); }
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx, saved.mode);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing, counts = {};
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[`${root}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
          counts = await lineCounts(root, on, marks).catch(() => ({}));
          if (!this.current(context)) return;
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        // A commit changes the open file's diff against HEAD without the file changing.
        const was = this.file && JSON.stringify(this.counts[`${this.root}/${this.file}`]);
        this.marks = marks; this.counts = counts; this.error = null;
        if (this.rows && !this.dirty() && was !== JSON.stringify(counts[`${this.root}/${this.file}`])) await this.loadDiff(this.file, context);
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  loadAllFiles(cx) {
    if (!this.query.trim() || this.allFiles || !this.root) return;
    const context = this.context;
    this.allFiles = [];
    this.searching = true;
    cx.spawn(async cx => {
      try { const files = await allFiles(this.root, this.on); if (this.current(context)) this.allFiles = files; }
      catch (e) { if (this.current(context)) this.error = String(e); }
      finally { this.searching = false; cx.notify(); }
    });
  }

  // Files whose path holds every word of the search, names that match first.
  matches() {
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length || !this.allFiles) return [];
    const hits = this.allFiles.filter((p) => { const l = p.toLowerCase(); return words.every((w) => l.includes(w)); });
    const inName = (p) => { const n = p.slice(p.lastIndexOf("/") + 1).toLowerCase(); return words.every((w) => n.includes(w)); };
    return hits.sort((a, b) => Number(inName(b)) - Number(inName(a)) || a.length - b.length).slice(0, MATCHES);
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  changed(path) {
    return Boolean(path && this.marks[`${this.root}/${path}`]);
  }

  // Opens a file in the viewer: code or Markdown (read or edit), its changes (inline or split), or a picture.
  show(path, cx, mode) {
    this.follow?.stop(); this.follow = null;
    this.code?.release(); this.code = null; this.editor?.release(); this.editor = null;
    this.text = null; this.disk = null; this.rows = null; this.split = null; this.media = null; this.mediaSum = undefined;
    this.file = path; this.fileError = null; this.saveError = null; this.confirm = false;
    if (!path) this.find.close();
    this.mode = mode === "edit" || ((mode === "inline" || mode === "split") && this.changed(path)) ? mode : "read";
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on, full = `${root}/${path}`;
    cx.spawn(async cx => {
      try {
        if (isMedia(path)) {
          if (on) { this.fileError = "Pictures show for files on this computer only"; return; }
          const media = await prepareMedia(full);
          if (this.file !== path || !this.current(context)) return;
          this.media = media;
          if (!this.follow) this.follow = followFile(full, null, cx, () => Boolean(this.pin) || shown("panel"), (cx) => this.reloadFromDisk(path, context, cx));
          return;
        }
        const text = this.marks[full] === "D" ? "" : await readTextFile(full, { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = GONE; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        this.disk = text;
        this.text = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\n… (file truncated)" : text;
        if (!this.follow) this.follow = followFile(full, on, cx, () => Boolean(this.pin) || shown("panel"), (cx) => this.reloadFromDisk(path, context, cx));
        if (this.mode === "edit" && !this.canEdit()) this.mode = "read";
        if (this.mode === "edit") this.makeEditable(path);        if (this.mode === "read") { if (!isMarkdown(path)) this.makeEditor(path); }
        else await this.loadDiff(path, context);
      } catch (e) { if (this.file === path && this.current(context)) this.fileError = `Cannot show this file: ${e.message ?? e}`; }
      finally { cx.notify(); }
    });
  }

  // The file changed on disk: without unsaved edits, every view shows the new text in place, keeping its scroll and
  // the find bar; a picture or PDF is converted again. A deleted file shows as no longer available, dropping any
  // unsaved edits, and loads from disk when it is back.
  async reloadFromDisk(path, context, cx) {
    const full = `${this.root}/${path}`, stale = () => this.file !== path || !this.current(context);
    if (this.media || (isMedia(path) && this.fileError === GONE)) {
      const r = await exec("sh", ["-c", 'cksum < "$1"', "cksum", full]).catch(() => null);
      const sum = r?.code === 0 ? r.stdout : null;
      if (stale() || !r || sum === this.mediaSum) return;
      this.mediaSum = sum;
      if (sum === null) { this.media = null; this.fileError = GONE; return cx.notify(); }
      const media = await prepareMedia(full).catch(() => null);
      if (stale() || !media) return;
      this.media = media; this.fileError = null;
      return cx.notify();
    }
    const text = await readTextFile(full, { on: this.on }).catch(() => undefined);
    if (stale() || text === undefined || text?.includes("\0")) return;
    if (text === null) {
      if (this.fileError !== GONE) { this.editor?.set_value(this.disk); this.fileError = GONE; this.saveError = null; this.confirm = false; cx.notify(); }
      return;
    }
    if (this.dirty() || (text === this.disk && this.fileError !== GONE)) return;
    this.fileError = null; this.disk = text;
    this.text = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\n… (file truncated)" : text;
    this.editor?.set_value(text);
    this.code?.set_value(this.text);
    if (this.rows) await this.loadDiff(path, context);
    cx.notify();
  }

  // The read-only view: the unsaved edits while there are any, else the file as read.
  makeEditor(path) {
    const t = theme(), ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "txt";
    this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true, value: this.dirty() ? this.editor.value() : this.text, syntax: codeSyntax(t) });
  }

  // The editor holds the whole file, also past what the read view shows.
  makeEditable(path) {
    const t = theme(), ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "txt", md = isMarkdown(path);
    this.editor = EditorState.new({ language: md ? "markdown" : LANG[ext] ?? ext, value: this.disk ?? "", font_family: settings().font_family, soft_wrap: md,
      syntax: md ? markdownSyntax(t) : codeSyntax(t) });
    this.editor.on("change", (_e, cx) => cx.notify());
    if (!this.find.shown) this.editor.focus();
  }

  // Files on this computer only: Herdr writes files here only.
  canEdit() {
    return !this.on && !this.media && !this.fileError && typeof this.disk === "string";
  }

  dirty() {
    return Boolean(this.editor) && this.editor.value() !== this.disk;
  }

  save(cx) {
    if (!this.dirty()) return;
    const value = this.editor.value(), path = this.file, full = `${this.root}/${path}`;
    cx.spawn(async cx => {
      try {
        await saveText(full, value, this.disk, null);
        if (this.file !== path) return;
        this.disk = value;
        this.text = value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) + "\n… (file truncated)" : value;
        this.code?.release(); this.code = null; this.rows = null; this.split = null;
        this.saveError = null;
        if (this.mode === "read" && !isMarkdown(path)) this.makeEditor(path);
        else if (this.mode === "inline" || this.mode === "split") await this.loadDiff(path, this.context);
      } catch (e) {
        if (this.file === path) this.saveError = e.message;
      }
      cx.notify();
    });
  }

  // ← back: with unsaved edits, asks first.
  leave(cx) {
    if (this.dirty()) this.confirm = true;
    else this.show(null);
    cx.notify();
  }

  async loadDiff(path, context) {
    let rows;
    if (this.marks[`${this.root}/${path}`] === "A") rows = addedRows(this.text);
    else {
      const r = await git(["diff", "HEAD", "--no-ext-diff", "--no-textconv", "--no-color", `-U${DIFF_CONTEXT}`, "--", path], this.root, this.on);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      rows = first < 0 ? addedRows(this.text) : inlineRows(all.slice(first)).filter((row) => row.kind !== "@");
    }
    if (this.file !== path || !this.current(context)) return;
    this.rows = rows.slice(0, 20000);
    this.split = splitRows(this.rows);
    this.longest = this.rows.reduce((n, row) => Math.max(n, row.text.length), 0);
  }

  setMode(mode, cx) {
    if (mode === this.mode) return;
    const path = this.file;
    this.mode = mode;
    if (this.text === null) return cx.notify();
    if (mode === "edit") {
      if (!this.editor) this.makeEditable(path);
      if (this.find.shown) this.find.focus(); else this.editor.focus();
      this.reveal(); cx.notify(); return;
    }
    if (mode === "read") {
      if (this.find.shown) this.find.focus(); else this.handle.focus();
      this.code?.release(); this.code = null;
      if (!isMarkdown(path)) this.makeEditor(path);
      this.reveal(); cx.notify(); return;
    }
    if (this.find.shown) this.find.focus(); else this.handle.focus();
    if (this.rows) { this.reveal(); return cx.notify(); }
    const context = this.context;
    cx.spawn(async cx => {
      try { await this.loadDiff(path, context); this.reveal(); }
      catch (e) { if (this.file === path) this.fileError = `Cannot show the changes: ${e.message ?? e}`; }
      finally { cx.notify(); }
    });
    cx.notify();
  }

  // The diff's lines as one text for the find bar (split: each row's old then new side), with where each line starts.
  diffText() {
    const items = this.mode === "split" ? this.split : this.rows;
    if (this.diffFor !== items) {
      const lines = this.mode === "split" ? items.flatMap((row) => [row.left?.text ?? "", row.right?.text ?? ""]) : items.map((row) => row.text);
      let at = 0;
      this.diffFor = items;
      this.diffStarts = lines.map((line) => { const start = at; at += line.length + 1; return start; });
      this.diffJoined = lines.join("\n");
    }
    return this.diffJoined;
  }

  // The text the find bar searches: what the viewer shows in its mode.
  findText() {
    if (!this.file || this.media || this.fileError || this.text === null) return null;
    if (this.mode === "inline" || this.mode === "split") return this.rows ? this.diffText() : null;
    if (this.mode === "edit") return this.editor?.value() ?? null;
    if (isMarkdown(this.file)) return this.dirty() ? this.editor.value() : this.disk;
    return this.code?.value() ?? null;
  }

  // Shows the find bar's current match: selected in an editor, scrolled to in rendered Markdown or a diff.
  reveal() {
    const text = this.findText();
    this.find.sync(text);
    const m = this.find.current();
    if (!m) return;
    if (this.mode === "edit") this.editor.set_selected_range(m);
    else if (this.mode === "read") { if (isMarkdown(this.file)) revealMarkdown(this.find, text, this.mdScroll); else this.code?.set_selected_range(m); }
    else this.diffScroll.scroll_to_item(this.diffStarts.findLastIndex((start) => start <= m.start) >> (this.mode === "split" ? 1 : 0), "center");
  }

  // The find bar's matches on each diff line: Map(line → [{ start, end, current }]).
  diffMarks() {
    const { matches, index } = this.find;
    if (!this.find.shown || !matches.length) return null;
    if (this.marksFor?.matches === matches && this.marksFor.index === index) return this.marksFor.map;
    const starts = this.diffStarts, map = new Map();
    let line = 0;
    matches.forEach((m, i) => {
      while (line + 1 < starts.length && starts[line + 1] <= m.start) line++;
      if (!map.has(line)) map.set(line, []);
      map.get(line).push({ start: m.start - starts[line], end: m.end - starts[line], current: i === index });
    });
    this.marksFor = { matches, index, map };
    return map;
  }

  closeFind(cx) {
    this.find.close();
    if (this.mode === "edit" && this.editor) this.editor.focus(); else this.handle.focus();
    cx.notify();
  }

  newFile() {
    if (!this.root) return;
    openOverlay({ mod: "md-new", kind: "dialog", props: { folder: this.root, machine: this.on ?? null, space: location(this.pin).space ?? null } });
  }

  // The mode buttons fold into one menu button once the name would have under NAME_MIN px left,
  // and unfold once the measured buttons fit again.
  fitModes(cx) {
    const key = this.modeList().map(([mode]) => mode).join(), width = this.modesW[key];
    const fold = this.modesFolded ? !(width && this.nameW - (width - FOLDED_W) >= NAME_MIN) : this.nameW < NAME_MIN;
    if (fold === this.modesFolded) return;
    this.modesFolded = fold;
    if (!fold) this.modesOpen = false;
    cx.notify();
  }

  modeList() {
    const text = Boolean(this.file) && !this.media && this.text !== null && !this.fileError;
    return !text ? [] : MODES.filter(([mode]) => mode === "read" || (mode === "edit" ? this.canEdit() : this.changed(this.file)));
  }

  modesMenu(modes, t) {
    const label = modes.find(([mode]) => mode === this.mode)?.[1] ?? "Read";
    return Popover.new("files-modes-menu").anchor("top_right").open(this.modesOpen)
      .on_open_change((open, cx) => { this.modesOpen = open; cx.notify(); })
      .trigger(h_flex().id("files-modes").w(FOLDED_W).flex_none().p(2).rounded(7).bg(t.raised).text_size(11.5).cursor_pointer()
        .child(h_flex().flex_1().pl(8).pr(5).py(2).gap(4).items_center().justify_between().rounded(5).bg(t.selected).text_color(t.foreground)
          .child(label).child(svg("mods/saved-files/chevron-down.svg").size(11).flex_none().text_color(t.muted))))
      .content(v_flex().id("files-modes-list").w(140).mt(4).p(5).rounded(8).border_1().border_color(t.border).bg(t.popover).shadow_md().text_size(12.8)
        .children(modes.map(([mode, name]) => h_flex().id(`modes-${mode}`).h(31).px(8).rounded(7).items_center().cursor_pointer().text_color(t.foreground)
          .when(mode === this.mode, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { this.modesOpen = false; this.setMode(mode, cx); cx.notify(); }).child(name))));
  }

  exitFull(cx) {
    this.fullOn = false;
    run("layout.show", { id: "main" });
    run("layout.resize", { id: "panel", px: this.width ?? 368 });
    cx.notify();
  }

  toggleFull(cx) {
    if (isFull()) this.exitFull(cx);
    else {
      this.fullOn = true;
      const px = findNode(layout(), "panel")?.size?.px;
      if (px) this.width = px;
      run("layout.hide", { id: "main" });
      run("layout.resize", { id: "panel", weight: 1 });
    }
    cx.notify();
  }

  openMenu(path, dir) {
    const items = dir ? 2 : 6;
    openOverlay({ mod: "link-menu", kind: "popup", width: 240, height: 55 + items * 31, props: { path: `${this.root}/${path}`, files: true, folder: Boolean(dir) } });
  }

  // The changes for a file: added green, removed red, +/− counts.
  changeTags(abs, t) {
    const mark = this.marks[abs], c = this.counts[abs];
    return [
      ...(c?.add ? [div().flex_none().text_size(11).text_color(t.ansi2).child(`+${c.add}`)] : []),
      ...(c?.del ? [div().flex_none().text_size(11).text_color(t.ansi1).child(`−${c.del}`)] : []),
      ...(mark ? [div().flex_none().w(10).text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark)] : []),
    ];
  }

  fileRow(id, path, label, depth, t, { dir, open, mtime, folder } = {}) {
    const abs = `${this.root}/${path}`;
    return h_flex().id(id).h(28).flex_none().pl(8 + depth * 16).pr(8).gap(6).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { if (dir) this.toggle(path, cx); else { this.show(path, cx); this.handle.focus(); } })
      .when(!this.on, el => el.on_mouse_down("right", () => this.openMenu(path, dir)))
      .drag_paths([abs], { on: this.on ?? null })
      .child(dir ? svg(`mods/saved-files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
      .child(icon(label, dir, open))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center().child(div().flex_none().max_w_full().truncate().child(label))
        .when(Boolean(folder), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).text_size(11.5).child(folder))))
      .children(this.changeTags(abs, t))
      .when(!dir && Boolean(mtime), el => el.child(div().w(48).flex_none().whitespace_nowrap().text_right().text_size(11).text_color(t.dim).child(age(mtime))));
  }

  rows_(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path);
      out.push(this.fileRow(`file-${path}`, path, entry.name, depth, t, { dir: entry.dir, open, mtime: entry.mtime }));
      if (entry.dir && open) this.rows_(path, depth + 1, out, t);
    }
    return out;
  }

  tree(t) {
    const searching = Boolean(this.query.trim());
    const matches = searching ? this.matches() : [];
    const note = searching
      ? (this.searching ? "Searching…" : matches.length ? null : "No matching files")
      : (this.error || !this.entries.get("")?.length) ? (this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder")) : null;
    return v_flex().flex_1().min_h(0)
      .child(h_flex().flex_none().mx(8).mt(8).mb(2).h(30).px(9).gap(7).items_center().rounded(8).border_1().border_color(t.border)
        .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).h_full().flex().items_center().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.search).h_full().text_size(12).text_color(t.foreground)))
        .when(searching, el => el.child(div().id("search-clear").cursor_pointer().text_color(t.dim).hover(s => s.text_color(t.foreground))
          .on_click((_e, cx) => { this.query = ""; this.search.set_value(""); cx.notify(); }).child(svg("mods/workspace-chrome/x.svg").size(12)))))
      .child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6)
        .children(searching
          ? matches.map((p) => { const cut = p.lastIndexOf("/"); return this.fileRow(`match-${p}`, p, p.slice(cut + 1), 0, t, { folder: cut > 0 ? p.slice(0, cut) : "" }); })
          : this.rows_("", 0, [], t))
        .when(Boolean(note), el => el.child(div().p(8).text_size(12).text_color(t.dim).child(note)))
        .when(!searching && this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))
        .when(searching && matches.length === MATCHES, el => el.child(div().p(8).text_size(11).text_color(t.dim).child(`Showing the first ${MATCHES} matches`))));
  }

  inlineRow(row, t, size, gutter, marks) {
    const bg = row.kind === "+" ? t.ansi2 + "22" : row.kind === "-" ? t.ansi1 + "22" : null;
    return h_flex().w_full().h(rowHeight(size)).flex_none().gap(8).when(Boolean(bg), e => e.bg(bg))
      .child(div().w(gutter).flex_none().text_right().text_color(t.dim).child(row.old === undefined ? "" : String(row.old)))
      .child(div().w(gutter).flex_none().text_right().text_color(t.dim).child(row.new === undefined ? "" : String(row.new)))
      .child(div().w(10).flex_none().text_color(row.kind === "+" ? t.ansi2 : t.ansi1).child(row.kind === "+" || row.kind === "-" ? row.kind : ""))
      .child(marks ? h_flex().flex_1().min_w(0).whitespace_nowrap().children(marked(row.text, marks, t)) : div().flex_1().min_w(0).whitespace_nowrap().child(row.text));
  }

  splitSide(side, t, gutter, marks) {
    const bg = side ? (side.kind === "+" ? t.ansi2 + "22" : side.kind === "-" ? t.ansi1 + "22" : null) : t.raised;
    return h_flex().flex_1().min_w(0).h_full().pl(6).gap(8).when(Boolean(bg), e => e.bg(bg))
      .child(div().w(gutter).flex_none().text_right().text_color(t.dim).child(side ? String(side.n) : ""))
      .child(marks && side ? h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().children(marked(side.text, marks, t)) : div().flex_1().min_w(0).truncate().child(side?.text ?? ""));
  }

  diffView(t) {
    const font = settings(), size = font.font_size ?? 12;
    const lines = this.rows.length ? (this.rows[this.rows.length - 1].new ?? this.rows[this.rows.length - 1].old ?? 0) : 0;
    const gutter = Math.ceil(Math.max(3, String(Math.max(lines, this.rows.length)).length) * charWidth(size)) + 2;
    const split = this.mode === "split", items = split ? this.split : this.rows, marks = this.diffMarks();
    const list = v_virtual_list("files-diff", items.length, rowHeight(size), (i) => String(i), (range) => items.slice(range.start, range.end).map((row, k) => {
      const i = range.start + k;
      return split
        ? h_flex().w_full().h(rowHeight(size)).flex_none().child(this.splitSide(row.left, t, gutter, marks?.get(2 * i))).child(div().w(1).h_full().bg(t.border)).child(this.splitSide(row.right, t, gutter, marks?.get(2 * i + 1)))
        : this.inlineRow(row, t, size, gutter, marks?.get(i));
    })).size_full().track_scroll(this.diffScroll);
    return div().id("files-diff-area").flex_1().min_h(0).relative().font_family(font.font_family ?? "JetBrains Mono").text_size(size).on_mouse_down("left", () => this.handle.focus())
      .child(split ? div().size_full().child(list)
        : div().id("files-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + gutter * 2 + 40)).h_full().child(list)))
      .child(Scrollbar.vertical("files-diff").viewport_from_layout().absolute().inset_0())
      .when(!items.length, e => e.child(div().absolute().top(8).px(12).text_color(t.dim).child("No changes")));
  }

  // Pictures fit the viewer's width: the panel's, or the work area's while it fills it.
  mediaView(t) {
    const { pages, more } = this.media;
    const width = this.pin ? this.width_ ?? 600 : isFull()
      ? globalThis.window.viewport_size().width - (findNode(layout(), "sidebar")?.hidden ? 0 : findNode(layout(), "sidebar")?.size?.px ?? 268) - 16
      : findNode(layout(), "panel")?.size?.px ?? 368;
    const fit = Math.max(80, width - 28);
    return v_flex().id("files-media").flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(12).items_center()
      .children(pages.map((p) => {
        const w = p.w ? Math.min(p.w, fit) : Math.min(fit, 400);
        return image(p.src).w(w).h(p.w && p.h ? Math.round(w * p.h / p.w) : w).flex_none().rounded(4);
      }))
      .when(more, el => el.child(div().text_size(11.5).text_color(t.dim).child("Showing the first 50 pages")));
  }

  viewer(t, cx) {
    if (this.fileError) return div().p(12).text_color(t.dim).child(this.fileError);
    if (this.media) return this.mediaView(t);
    if ((this.mode === "inline" || this.mode === "split") && this.rows) return this.diffView(t);
    if (this.mode === "edit" && this.editor) {
      const font = settings();
      return Editor.new(this.editor).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
    }
    if (this.mode === "read" && this.text !== null && isMarkdown(this.file)) {
      return markdownView(`md-${this.root}/${this.file}`, this.dirty() ? this.editor.value() : this.disk, this.find, this.mdScroll, t, this.diagrams, cx).on_mouse_down("left", () => this.handle.focus());
    }
    if (this.mode === "read" && this.code) {
      const font = settings();
      return Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
    }
    return div().p(12).text_color(t.dim).child("Loading file…");
  }

  // A file tab names its pane after the file when it is the only saved-files pane in the shown tab and has no name.
  namePane() {
    if (!this.pin || this.named) return;
    const mine = panes().filter((p) => p.mod === "saved-files" && p.tab === focused()?.tab);
    if (mine.length !== 1) return;
    this.named = true;
    const file = props().file;
    if (!mine[0].name) run("pane.rename", { pane: mine[0].pane, name: file.slice(file.lastIndexOf("/") + 1) });
  }

  render(cx) {
    this.namePane();
    if (this.key() !== this.context?.key && !this.dirty()) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), full = isFull();
    const name = this.file?.split("/").pop();
    const text = Boolean(this.file) && !this.media && this.text !== null && !this.fileError;
    const modes = this.modeList();
    // Buttons never measured for this file's modes show unfolded once, to be measured.
    if (this.modesFolded && !this.modesW[modes.map(([mode]) => mode).join()]) this.modesFolded = false;
    const dirty = this.dirty();
    if (this.find.shown) this.find.sync(this.findText());
    const button = (id, label, color, action) => div().id(id).px(8).py(2).rounded(5).cursor_pointer().bg(t.raised).text_color(color)
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx)).child(label);
    return v_flex().id("files").key_context("SavedFiles").track_focus(this.handle).on_size_change((size, cx) => { this.width_ = size.width / (settings().zoom ?? 1); cx.notify(); }).size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => {
        if (!this.file) return;
        if (e.keystroke === chord("s")) this.save(cx);
        else if (e.keystroke === "escape" && this.find.shown) this.closeFind(cx);
        else return;
        cx.stop_propagation();
      })
      .on_action("saved-files.find", (_e, cx) => { if (!text) return; this.find.open(); this.reveal(); cx.notify(); })
      .child(h_flex().h(42).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el
          .child(div().id("files-back").size(24).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => this.leave(cx)).child("←"))
          .child(icon(name, false))
          // The folder wraps onto a second, clipped line when it can't fit beside the name, so it hides whole.
          .child(h_flex().id("files-name").flex_1().min_w(0).h(18).flex_wrap().content_start().overflow_hidden().gap_x(6).items_center()
            .on_size_change((size, cx) => { this.nameW = size.width / (settings().zoom ?? 1); this.fitModes(cx); })
            .child(div().flex_initial().min_w(0).max_w(260).h(18).flex().items_center().font_semibold().child(div().truncate().child(name)))
            .when(this.file.includes("/"), el => el.child(div().flex_none().h(18).flex().items_center().whitespace_nowrap().text_size(11.5).text_color(t.dim).child(this.file.slice(0, this.file.lastIndexOf("/"))))))
          .children(this.changeTags(`${this.root}/${this.file}`, t))
          .when(modes.length > 1, el => el.child(this.modesFolded ? this.modesMenu(modes, t) : h_flex().id("files-modes").flex_none().p(2).gap(2).rounded(7).bg(t.raised).text_size(11.5)
            .on_size_change((size, cx) => { this.modesW[modes.map(([mode]) => mode).join()] = size.width / (settings().zoom ?? 1); })
            .children(modes.map(([mode, label]) => div().id(`mode-${mode}`).px(8).py(2).rounded(5).cursor_pointer()
              .bg(this.mode === mode ? t.selected : t.raised).text_color(this.mode === mode ? t.foreground : t.muted).hover(s => s.text_color(t.foreground))
              .on_click((_e, cx) => this.setMode(mode, cx)).child(label))))))
        .when(!this.file, el => el
          .child(div().font_semibold().child("Files"))
          .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.root?.split(/[\\/]/).pop() ?? "")))
        .when(!this.file, el => el.child(div().id("files-new").size(24).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer().text_color(t.dim)
          .tooltip("New file").hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.newFile()).child(svg("mods/saved-files/file-plus.svg").size(13))))
        .when(!this.pin, el => el.child(div().id("files-full").size(24).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer().text_color(t.dim)
          .tooltip(full ? "Exit full screen" : "Full screen").hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.toggleFull(cx)).child(svg(`mods/saved-files/${full ? "minimize" : "maximize"}.svg`).size(13)))))
      .when(Boolean(this.file) && this.find.shown, el => el.child(this.find.bar(t, cx => this.closeFind(cx))))
      .when(Boolean(this.file) && (dirty || Boolean(this.saveError)), el => el.child(h_flex().h(30).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
        .when(dirty && !this.confirm, el => el.child(h_flex().flex_none().gap(5).items_center().text_color(t.working)
          .child(div().size(7).rounded(4).bg(t.working)).child(unsavedLabel())))
        .when(Boolean(this.saveError) && !this.confirm, el => el.child(div().flex_1().min_w(0).truncate().text_color(t.blocked).child(this.saveError)))
        .when(dirty && this.confirm, el => el
          .child(div().flex_1().min_w(0).truncate().text_color(t.blocked).child("Discard unsaved changes?"))
          .child(button("files-keep", "Cancel", t.foreground, cx => { this.confirm = false; cx.notify(); }))
          .child(button("files-discard", "Discard", t.blocked, cx => { this.show(null); cx.notify(); })))))
      .child(this.file ? this.viewer(t, cx) : this.tree(t));
  }
}
