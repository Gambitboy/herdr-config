import { openOverlay } from "herdr";

// A path from a terminal on another machine: Herdr gives no `link.path`, so take it from the text that was clicked,
// less a `file://host` start, punctuation around it, and a `:line`, `:line:column`, `#L…` or `:line-line` end, relative to that terminal's folder.
function remotePath(link, source) {
  let path = link.raw.replace(/^file:\/\/[^/]*/, "");
  try { path = decodeURIComponent(path); } catch {}
  // Sentence punctuation and quotes around it (`…/notes.md.`, `(…/notes.md)`) are not part of the path.
  path = path.replace(/^[("'`\[<]+/, "").replace(/[.,;:!?)"'`\]>]+$/, "");
  path = path.replace(/#L\d+(-L?\d+)?$/, "").replace(/(:\d+(-\d+)?){1,2}$/, "");
  if (path.startsWith("~/") || path.startsWith("/")) return path;
  return source.cwd ? `${source.cwd.replace(/\/+$/, "")}/${path.replace(/^\.\//, "")}` : null;
}

export function handleLink({ link, source }) {
  const machine = link.path ? null : source.machine;
  const path = link.path ?? (machine ? remotePath(link, source) : null);
  if (!path) return "pass";
  openOverlay({ mod: "link-menu", kind: "popup", width: 260, height: 241, props: { path, machine } });
  return "handled";
}
