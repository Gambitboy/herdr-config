// The status bar polls this and shares the count as shared("connect.phones") for the Connect popup.
import { exec } from "herdr";

export const out = async (cmd, args) => {
  const r = await exec(cmd, args).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : "";
};

// How many SSH sessions are running `herdr-core connect` (`hc connect`), which is what the mobile app runs on this Mac.
export async function linked() {
  const ps = await out("ps", ["-axo", "pid=,ppid=,command="]);
  const procs = new Map(ps.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], { ppid: m[2], cmd: m[3] }]));
  const viaSsh = (pid) => {
    for (let p = procs.get(pid), n = 0; p && n < 20; p = procs.get(p.ppid), n++) if (/(^|\/)sshd\b/.test(p.cmd)) return true;
    return false;
  };
  return [...procs].filter(([pid, p]) => /(^|[\/\s'"])(hc|herdr-core)\s+connect\b/.test(p.cmd) && viaSsh(pid)).length;
}

