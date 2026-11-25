import { openOverlay } from "herdr";

export function handleLink({ link, source }) {
  if (!link.path) return "pass";
  openOverlay({ mod: "link-menu", kind: "popup", width: 260, height: 260, props: { path: link.path, pane: source.pane } });
  return "handled";
}
