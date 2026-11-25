// Keeps the computer awake per shared("awake.mode"): "on" always, "agent" while an agent is working,
// "off" (the default) never. macOS runs caffeinate (-i -s, as Orca does); Linux holds a systemd idle and
// sleep inhibitor. Either is tied to the Herdr app's pid, so it ends when Herdr quits.
import { exec, window } from "herdr";
import { out } from "./linked.js";

const MAC = {
  app: /\/Herdr\.app\/Contents\/MacOS\/Herdr$/,
  argv: (app) => ["/usr/bin/caffeinate", "-i", "-s", "-w", app],
};
const LINUX = {
  app: /(^|\/)herdr-app$/,
  argv: (app) => ["/usr/bin/systemd-inhibit", "--what=idle:sleep", "--who=Herdr", "--why=Keep awake", "/usr/bin/tail", `--pid=${app}`, "-f", "/dev/null"],
};
const os = () => (window()?.platform === "linux" ? LINUX : MAC);

// Omarchy's stay-awake switch (its coffee icon): whether it is on, or null without Omarchy.
export async function icon() {
  if (window()?.platform !== "linux") return null;
  const r = await exec("sh", ["-c", 'command -v omarchy-toggle-idle >/dev/null || exit 2; [ -f "$HOME/.local/state/omarchy/indicators/stay-awake" ]']).catch(() => null);
  return r?.code === 0 ? true : r?.code === 1 ? false : null;
}
export const setIcon = (on) => exec("omarchy-toggle-idle", [on ? "stay-awake" : "allow-idle"]).catch(() => null);

// The running keeper this file started (tied to the Herdr app's pid), and that pid.
async function find() {
  const { app: name, argv } = os();
  const ps = await out("ps", ["-axo", "pid=,command="]);
  const rows = ps.split("\n").map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean);
  const app = rows.find((m) => name.test(m[2]))?.[1];
  const mine = app && rows.find((m) => m[2] === argv(app).join(" "))?.[1];
  return { app, mine };
}

// Starts or stops the keeper to match `want`; returns whether it is running.
export async function awake(want) {
  const { app, mine } = await find();
  if (want && !mine && app) {
    const cmd = os().argv(app).map((a) => `'${a}'`).join(" ");
    await exec("sh", ["-c", `nohup ${cmd} >/dev/null 2>&1 &`]).catch(() => null);
    return Boolean((await find()).mine);
  }
  if (!want && mine) {
    await exec("kill", [mine]).catch(() => null);
    return false;
  }
  return Boolean(mine);
}
