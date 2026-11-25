// Reading folders, Git changes and media files for the Files panel.
import { exec, window } from "herdr";

export const PER_FOLDER = 500;
export const SEARCH_LIMIT = 40000;
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
export const git = (args, cwd, on) => exec("git", [...READ, ...args], { cwd, on });

// One folder's entries: { name, dir, mtime } (mtime in seconds, absent on Windows).
export async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=$_.PSIsContainer; mtime=[int][double]::Parse((Get-Date $_.LastWriteTimeUtc -UFormat %s)) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows") return windowsDirectory();
  // Kind and name pairs, an empty field, then one mtime per line in the same order (GNU or BSD stat).
  const script = 'cd "$1" || exit 1; n=0; set --; for p in * .[!.]* ..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; [ "$p" = .git ] && continue; if [ -d "$p" ]; then k=d; else k=f; fi; printf "%s\\0%s\\0" "$k" "$p"; set -- "$@" "$p"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; printf "\\0"; [ $# -gt 0 ] || exit 0; if stat -c %Y / >/dev/null 2>&1; then stat -c %Y -- "$@"; else stat -f %m -- "$@"; fi; true';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const cut = r.stdout.startsWith("\0") ? 0 : r.stdout.indexOf("\0\0") + 1;
  const fields = r.stdout.slice(0, cut).split("\0"), times = r.stdout.slice(cut + 1).split("\n"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d", mtime: Number(times[i / 2]) || undefined });
  return out;
}

// Lines added and removed per changed file, keyed by absolute path, against HEAD.
// Untracked files count every line as added.
export async function lineCounts(root, on, marks) {
  const counts = {};
  const head = (await git(["rev-parse", "--verify", "-q", "HEAD"], root, on)).code === 0;
  const results = head ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"], root, on)]
    : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"], root, on), await git(["diff", "--numstat", "-z", "--no-renames"], root, on)];
  for (const result of results) for (const entry of result.stdout.split("\0")) {
    const [a, d, ...parts] = entry.split("\t");
    if (!parts.length) continue;
    const c = counts[`${root}/${parts.join("\t")}`] ??= { add: 0, del: 0 };
    c.add += Number(a) || 0; c.del += Number(d) || 0;
  }
  const untracked = Object.keys(marks).filter((p) => marks[p] === "A" && !counts[p]).slice(0, 300);
  if (untracked.length) {
    const r = await exec("sh", ["-c", 'for f; do if [ -f "$f" ] && grep -Iq . "$f"; then wc -l < "$f"; else echo 0; fi; done', "count", ...untracked], { on });
    r.stdout.split("\n").forEach((n, i) => { if (untracked[i]) counts[untracked[i]] = { add: Number(n.trim()) || 0, del: 0 }; });
  }
  return counts;
}

const SKIP = ["node_modules", ".git", ".venv", "__pycache__", "target", "dist", ".next", "build"];

// Every file under the folder, relative to it: Git's list (ignored files left out) or, outside a repository, find.
export async function allFiles(cwd, on) {
  const inRepo = await git(["rev-parse", "--is-inside-work-tree"], cwd, on).catch(() => null);
  if (inRepo?.code === 0) {
    const r = await git(["ls-files", "-co", "--exclude-standard", "-z"], cwd, on);
    if (r.code === 0) return r.stdout.split("\0").filter(Boolean).slice(0, SEARCH_LIMIT);
  }
  const prune = SKIP.flatMap((n, i) => [...(i ? ["-o"] : []), "-name", n]);
  const r = await exec("find", [".", "-maxdepth", "12", "(", ...prune, ")", "-prune", "-o", "-type", "f", "-print"], { cwd, on });
  return r.stdout.split("\n").filter(Boolean).slice(0, SEARCH_LIMIT).map((p) => p.replace(/^\.\//, ""));
}

// Media the viewer draws as pictures. Herdr only draws images from its own folder, so each is copied into .cache.
export const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg|ico)$/i;
export const CONVERT = /\.(heic|heif|tiff?|avif)$/i;
export const PDF = /\.pdf$/i;
export const isMedia = (path) => IMAGE.test(path) || CONVERT.test(path) || PDF.test(path);
const CACHE = "mods/saved-files/.cache";
const PDF_PAGES = 50;

// { pages: [{ src, w, h }], more } with src relative to the app folder.
export async function prepareMedia(file) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const script = `set -e; export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"; c="$HOME/.config/herdr-app/${CACHE}"; mkdir -p "$c"; find "$c" -mindepth 1 -maxdepth 1 -mmin +1 -exec rm -rf {} +; cd "$c"
    case "$2" in
      image) ext="\${1##*.}"; cp "$1" "$3.$ext"; set -- "$3.$ext" ;;
      convert) sips -s format png "$1" --out "$3.png" >/dev/null; set -- "$3.png" ;;
      pdf) mkdir "$3"; pdftoppm -png -r 110 -l ${PDF_PAGES} "$1" "$3/p"; set -- "$3"/*.png ;;
    esac
    for f; do printf "%s\\t%s\\n" "$f" "$(sips -g pixelWidth -g pixelHeight "$f" 2>/dev/null | awk '/pixel/ { printf "%s ", $2 }')"; done`;
  const kind = IMAGE.test(file) ? "image" : CONVERT.test(file) ? "convert" : "pdf";
  const r = await exec("sh", ["-c", script, "media", file, kind, id]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot show this file");
  const pages = r.stdout.trim().split("\n").filter(Boolean).map((line) => {
    const [name, size = ""] = line.split("\t"), [w, h] = size.trim().split(" ").map(Number);
    return { src: `${CACHE}/${name}`, w: w || undefined, h: h || undefined };
  });
  let more = false;
  if (kind === "pdf") {
    const info = await exec("sh", ["-c", 'PATH="/opt/homebrew/bin:/usr/local/bin:$PATH" pdfinfo "$1"', "pdfinfo", file]).catch(() => null);
    more = Number(/Pages:\s+(\d+)/.exec(info?.stdout ?? "")?.[1]) > PDF_PAGES;
  }
  return { pages, more };
}
