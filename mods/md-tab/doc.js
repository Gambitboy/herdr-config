// Find in a file, rendered Markdown and saving edits, shared by the Files panel's viewer and the Markdown tab.
// Kept identical in mods/saved-files/doc.js and mods/md-tab/doc.js: Herdr loads a mod's modules only from its own folder.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, TextView } from "gpui-base";
import { exec, writeTextFile, watchFolder, window, appHome, readTextFile, settings } from "herdr";

const linux = () => window()?.platform === "linux";
export const isMarkdown = (path) => /\.(md|markdown)$/i.test(path ?? "");
export const unsavedLabel = () => (linux() ? "Unsaved · Ctrl+S" : "Unsaved · ⌘S");
const STALE = "Changed on disk since it was opened. Not saved.";
// The chord with Cmd on macOS and Ctrl on Linux: chord("s") is cmd-s or ctrl-s.
export const chord = (key) => `${linux() ? "ctrl" : "cmd"}-${key}`;

export const codeSyntax = (t) => ({ keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 });
export const markdownSyntax = (t) => ({ heading: t.ansi4, strong: t.foreground, emphasis: t.foreground, code: t.ansi2, quote: t.muted, list: t.ansi5, link: t.ansi6 });

const MAX_MATCHES = 10000;

// Every case-insensitive occurrence of query in text: [{ start, end }] in UTF-16 offsets.
export function findMatches(text, query) {
  if (!query || !text) return [];
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), out = [];
  for (let m; out.length < MAX_MATCHES && (m = re.exec(text)); ) out.push({ start: m.index, end: m.index + m[0].length });
  return out;
}

// The find bar: its field, the matches in the text it was last given, and which one is current.
// reveal is the owner's: it shows the current match after the query or the current one changes.
export class Find {
  constructor(reveal) {
    this.reveal = reveal;
    this.input = InputState.new({ placeholder: "Find" });
    this.input.on("change", (_e, cx) => { if (this.input.value() !== this.query) { this.index = 0; this.reveal(cx); } cx.notify(); });
    this.input.on("submit", (e, cx) => this.step(e.shift ? -1 : 1, cx));
    this.shown = false; this.matches = []; this.index = 0; this.text = null; this.query = "";
  }

  // Recomputes the matches when the text or the query changed.
  sync(text) {
    const query = this.shown ? this.input.value() : "";
    if (text === this.text && query === this.query) return;
    if (query !== this.query) this.index = 0;
    this.text = text; this.query = query;
    this.matches = findMatches(text ?? "", query);
    if (this.index >= this.matches.length) this.index = 0;
  }

  current() {
    return this.matches[this.index] ?? null;
  }

  step(by, cx) {
    const n = this.matches.length;
    if (n) { this.index = (this.index + by + n) % n; this.reveal(cx); }
    cx.notify();
  }

  open() {
    this.shown = true;
    this.input.set_selected_range({ start: 0, end: this.input.value().length });
    this.input.focus();
  }

  focus() {
    this.input.focus();
  }

  close() {
    this.shown = false;
    this.input.blur();
  }

  // Markdown cut into blocks, kept for the last text asked about.
  blocksOf(text) {
    if (this.blocksFor !== text) { this.blocksFor = text; this.blocks = parts(text).flatMap((p) => p.code === undefined ? blocks(p.text).map((b) => ({ start: p.start + b.start, text: b.text })) : [p]); }
    return this.blocks;
  }

  // Under a viewer's title bar: the field, "N of M", previous, next and close.
  bar(t, close) {
    const n = this.matches.length;
    const count = !this.query ? "" : n ? `${this.index + 1} of ${n}${n >= MAX_MATCHES ? "+" : ""}` : "No matches";
    const button = (id, icon, tip, action) => div().id(id).size(24).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer()
      .text_color(t.dim).tooltip(tip).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => action(cx)).child(svg(icon).size(13));
    return h_flex().id("find-bar").h(38).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border).bg(t.chrome)
      .child(h_flex().flex_1().min_w(0).h(26).px(8).gap(6).items_center().rounded(7).border_1().border_color(t.accent).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).h_full().flex().items_center().child(Input.new(this.input).h_full().text_size(12.5).text_color(t.foreground))))
      .child(div().min_w(52).flex_none().text_right().text_size(11.5).text_color(t.dim).child(count))
      .child(button("find-prev", "mods/saved-files/chevron-up.svg", "Previous (⇧Enter)", (cx) => this.step(-1, cx)))
      .child(button("find-next", "mods/saved-files/chevron-down.svg", "Next (Enter)", (cx) => this.step(1, cx)))
      .child(button("find-close", "mods/workspace-chrome/x.svg", "Close (Esc)", close));
  }
}

// Markdown cut at blank lines outside fenced code; a block indented under the one before stays with it.
// Reference definitions and footnotes need the whole text, so such a file stays one block.
function blocks(source) {
  if (/^ {0,3}\[[^\]\n]+\]:/m.test(source)) return [{ start: 0, text: source }];
  const out = [];
  let start = 0, pos = 0, fence = null, blank = false;
  for (const line of source.split("\n")) {
    const at = pos, open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    pos += line.length + 1;
    if (fence) { if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null; continue; }
    if (!line.trim()) { blank = true; continue; }
    if (blank && at > start && !/^\s/.test(line)) { out.push({ start, text: source.slice(start, at) }); start = at; }
    blank = false;
    if (open) fence = open[1];
  }
  out.push({ start, text: source.slice(start) });
  return out;
}

// Markdown cut around its ```mermaid fences: [{ start, text }] for Markdown, [{ start, text, code }] for a diagram.
function parts(source) {
  const out = [];
  let start = 0, pos = 0, fence = null, diagram = null;
  for (const line of source.split("\n")) {
    const at = pos, open = /^ {0,3}(`{3,}|~{3,})\s*(\S*)/.exec(line);
    pos += line.length + 1;
    if (fence) {
      if (open && !open[2] && open[1][0] === fence[0] && open[1].length >= fence.length) {
        if (diagram) { const end = Math.min(pos, source.length); out.push({ start: diagram.start, text: source.slice(diagram.start, end), code: source.slice(diagram.body, at) }); start = end; }
        fence = null; diagram = null;
      }
      continue;
    }
    if (!open) continue;
    fence = open[1];
    if (open[2].toLowerCase() === "mermaid") {
      if (at > start) out.push({ start, text: source.slice(start, at) });
      diagram = { start: at, body: Math.min(pos, source.length) };
    }
  }
  if (start < source.length) out.push({ start, text: source.slice(start) });
  return out.filter((p) => p.code !== undefined || p.text.trim());
}

// Mermaid diagrams drawn to SVG by mmdr, in the dark or default theme as the appearance is, cached under dir
// (a folder in the app home) by theme and text. A diagram is drawn once; render asks again until it is ready.
export class Diagrams {
  constructor(dir) { this.dir = `${dir}/.cache/mermaid`; this.done = new Map(); this.busy = new Set(); this.showCode = new Set(); this.width = 0; }

  get(code, cx) {
    const dark = settings().dark, key = `${dark ? "dark" : "light"}-${hash(code)}`;
    if (this.done.has(key) || this.busy.has(key)) return this.done.get(key);
    this.busy.add(key);
    cx.spawn(async (cx) => {
      const rel = `${this.dir}/${key}.svg`, abs = `${appHome()}/${rel}`;
      let result;
      try {
        let svgText = await readTextFile(abs).catch(() => null);
        if (!svgText) {
          const r = await exec("sh", ["-c", 'mkdir -p "$(dirname "$2")" && printf "%s" "$1" | PATH="$HOME/.cargo/bin:$PATH" mmdr -i - -o "$2" -t "$3"', "sh", code, abs, dark ? "dark" : "default"]);
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || "mmdr failed");
          svgText = await readTextFile(abs);
        }
        const size = /<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/.exec(svgText);
        result = { src: rel, w: Number(size?.[1]) || 400, h: Number(size?.[2]) || 300 };
      } catch (e) {
        result = { error: String(e?.message ?? e) };
      }
      this.busy.delete(key);
      this.done.set(key, result);
      cx.notify();
    });
  }

  // A diagram with Code (or Diagram, while its code shows) and Copy above it.
  view(id, code, t, cx) {
    const key = `${id}:${hash(code)}`, showCode = this.showCode.has(key), d = this.get(code, cx);
    const button = (bid, label, action) => div().id(`${id}-${bid}`).h(22).px(8).flex().items_center().rounded(6).cursor_pointer()
      .text_size(11.5).text_color(t.dim).border_1().border_color(t.border).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => action(cx)).child(label);
    const bar = h_flex().gap(6).pb(4)
      .child(button("toggle", showCode ? "Diagram" : "Code", (cx) => { if (showCode) this.showCode.delete(key); else this.showCode.add(key); cx.notify(); }))
      .child(button("copy", this.copied === key ? "Copied" : "Copy", (cx) => {
        cx.write_to_clipboard(code);
        this.copied = key;
        cx.notify();
        cx.spawn(async (cx) => { await cx.sleep(1500); if (this.copied === key) { this.copied = null; cx.notify(); } });
      }));
    const source = () => TextView.markdown(`${id}-src`, "```\n" + code + "```").selectable(true);
    const body = showCode ? source()
      : !d ? div().text_size(12).text_color(t.dim).child("Drawing diagram…")
      : d.error ? v_flex().gap(4).child(div().text_size(12).text_color(t.blocked).child(`Diagram failed: ${d.error}`)).child(source())
      : (() => { const w = Math.min(d.w, this.width > 0 ? Math.max(80, this.width) : 600); return image(d.src).w(w).h(Math.round(w * d.h / d.w)).flex_none(); })();
    return v_flex().py(6).child(bar).child(body);
  }
}

function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

// The level of the heading a block starts with, 0 for none; with only, 0 unless the block is that heading alone.
function headingLevel(text, only) {
  const lines = text.trimEnd().split("\n");
  const atx = /^ {0,3}(#{1,6})(\s|$)/.exec(lines[0])?.[1].length;
  if (atx) return !only || lines.length === 1 ? atx : 0;
  const setext = /^ {0,3}=+\s*$/.test(lines[1] ?? "") ? 1 : /^ {0,3}-+\s*$/.test(lines[1] ?? "") ? 2 : 0;
  return !only || lines.length === 2 ? setext : 0;
}

// TextView's own space above a heading and below one, by level, and between other blocks (px at text size 14),
// so the text cut into blocks sits where it does in one view.
const ABOVE = [0, 27.5, 29.5, 22, 19.5, 18, 16.5], BELOW = [9.5, 9, 6.5, 5.5, 5, 4.5, 4];

// Rendered Markdown in a scroll area tracked by scroll. While the find bar has matches they are painted and the
// text is cut into blocks, so revealMarkdown can scroll to the current one; otherwise one view keeps selection
// working across the whole text.
// ```mermaid fences show as diagrams; with any, the text is cut around them.
export function markdownView(id, source, find, scroll, t, diagrams, cx) {
  const area = v_flex().id(`${id}-area`).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(scroll).px(20).py(14).text_size(14).text_color(t.foreground)
    .on_size_change((size, cx) => { const w = size.width / (settings().zoom || 1) - 40; if (Math.abs(w - diagrams.width) > 1) { diagrams.width = w; cx.notify(); } });
  const matches = find.shown ? find.matches : [];
  if (!matches.length) {
    const cut = parts(source);
    if (!cut.some((p) => p.code !== undefined)) return area.child(TextView.markdown(id, source).selectable(true));
    return area.children(cut.map((p, n) => p.code !== undefined ? diagrams.view(`${id}-${n}`, p.code, t, cx) : TextView.markdown(`${id}-${n}`, p.text).selectable(true)));
  }
  const parts_ = find.blocksOf(source);
  let i = 0;
  return area.children(parts_.map((b, n) => {
    if (b.code !== undefined) {
      for (; i < matches.length && matches[i].start < b.start + b.text.length; i++);
      return diagrams.view(`${id}-${n}`, b.code, t, cx);
    }
    const level = headingLevel(b.text, false);
    const space = n === 0 ? 0 : level ? ABOVE[level] : BELOW[headingLevel(parts_[n - 1].text, true)];
    let view = TextView.markdown(`${id}-${n}`, b.text).selectable(true);
    const end = b.start + b.text.length;
    for (; i < matches.length && matches[i].start < end; i++) {
      view = view.highlight_range(matches[i].start - b.start, matches[i].end - b.start, i === find.index ? t.working : t.working + "40");
    }
    return div().pt(space).child(view);
  }));
}

// Scrolls a markdownView to the block holding the current match.
export function revealMarkdown(find, source, scroll) {
  const m = find.current();
  if (!m) return;
  const n = find.blocksOf(source).findLastIndex((b) => b.start <= m.start);
  if (n >= 0) scroll.scroll_to_item(n);
}

// Calls reload(cx) whenever the file may have changed on disk, until stop(). On this computer that is when its
// folder reports a change to it; on another machine, when its cksum changes, checked every 3 s while the window
// is visible and shown() holds. reload compares the text itself, so a false alarm costs one read. Deleting the file is a
// change too.
export function followFile(path, on, cx, shown, reload) {
  const cut = path.lastIndexOf("/"), dir = path.slice(0, cut) || "/", name = path.slice(cut);
  const follow = { stopped: false, pending: null, stop() { this.stopped = true; this.pending?.cancel?.(); } };
  const poll = async (cx) => {
    let last;
    while (!follow.stopped) {
      await cx.sleep(3000);
      if (follow.stopped || window()?.visible === false || !shown()) continue;
      const r = await exec("sh", ["-c", 'cksum < "$1"', "cksum", path], { on }).catch(() => null);
      // A failing cksum is the file gone, a change too.
      const sum = r?.code === 0 ? r.stdout : null;
      if (follow.stopped || !r || sum === last) continue;
      last = sum;
      await reload(cx);
    }
  };
  cx.spawn(async (cx) => {
    if (on) return poll(cx);
    try {
      while (!follow.stopped) {
        follow.pending = watchFolder(dir);
        const paths = await follow.pending;
        // macOS reports /tmp paths as /private/tmp, and a path at or above the folder means anything in it.
        if (!follow.stopped && paths.some((p) => p.endsWith(name) || dir.endsWith(p) || p.endsWith(dir))) await reload(cx);
      }
    } catch {
      if (!follow.stopped) await poll(cx);
    }
  });
  return follow;
}

// Writes text over path only while the file still holds expected (null: only while it doesn't exist).
// Herdr writes files on this computer only, so on another machine a shell there checks the file's cksum and
// replaces it, the text going as base64 arguments.
export async function saveText(path, text, expected, on) {
  if (!on) {
    try { return await writeTextFile(path, text, expected); }
    catch { throw new Error(STALE); }
  }
  const data = base64(utf8(text)), parts = [];
  for (let i = 0; i < data.length; i += 65536) parts.push(data.slice(i, i + 65536));
  const script = 'f=$1; want=$2; shift 2; if [ -n "$want" ]; then [ -f "$f" ] && [ "$(cksum < "$f" | awk \'{ print $1 " " $2 }\')" = "$want" ] || exit 3; else [ ! -e "$f" ] || exit 3; fi; t="$f.herdr-save-$$"; if { [ ! -e "$f" ] || cp -p "$f" "$t"; } && printf %s "$@" | base64 -d > "$t" && mv "$t" "$f"; then exit 0; fi; rm -f "$t"; exit 1';
  const r = await exec("sh", ["-c", script, "save", path, expected === null ? "" : cksum(utf8(expected)), ...parts], { on });
  if (r.code === 3) throw new Error(STALE);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot save this file");
}

function utf8(text) {
  const out = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "=");
  }
  return out;
}

// POSIX cksum of bytes, "crc length" as `cksum < file` prints them.
function cksum(bytes) {
  let crc = 0;
  const add = (b) => {
    crc ^= b << 24;
    for (let k = 0; k < 8; k++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
    crc >>>= 0;
  };
  for (const b of bytes) add(b);
  for (let n = bytes.length; n > 0; n = Math.floor(n / 256)) add(n & 255);
  return `${~crc >>> 0} ${bytes.length}`;
}
