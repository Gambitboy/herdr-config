// Opens props().open (an openOverlay spec, as a dialog) for the Features page's screenshot script, mods/features/shots.py.
// The script splits a pane with this mod, takes the shot, then closes the dialog and the pane.

import { View, div } from "gpui-kit";
import { props, openOverlay, panes, run } from "herdr";

export default class Stage extends View {
  init(_props, cx) {
    // props.sweep: close every stage pane, this one included.
    if (props()?.sweep) cx.timer.after(50, () => panes().filter((p) => p.mod === "stage").forEach((p) => run("pane.close", { pane: p.pane })));
    const spec = props()?.open;
    if (spec) cx.timer.after(50, () => openOverlay({ kind: "dialog", ...spec }));
  }

  render() {
    return div().size_full();
  }
}
