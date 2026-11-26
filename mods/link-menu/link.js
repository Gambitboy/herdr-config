import { openOverlay } from "herdr";

export function handleLink({ link }) {
  if (!link.path) return "pass";
  openOverlay({ mod: "link-menu", kind: "popup", width: 260, height: 180, props: { path: link.path } });
  return "handled";
}
