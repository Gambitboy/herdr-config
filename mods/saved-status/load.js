// The Mac's CPU and memory load. The status bar polls this and shares it as shared("resources.mac") for the Resources popup.
import { window } from "herdr";
import { out } from "./linked.js";

// CPU: every process's share (ps) over the core count. Memory: app memory, wired and compressed (as Activity Monitor counts it) over the total.
// On Linux, CPU is the busy share of /proc/stat since the last poll (`last` keeps that poll's counters),
// and memory is MemTotal less MemAvailable (/proc/meminfo).
export async function load(last) {
  if (window()?.platform === "linux") return loadLinux(last);
  const [ps, vm, sys] = await Promise.all([
    out("ps", ["-axo", "pcpu="]),
    out("vm_stat", []),
    out("sysctl", ["-n", "hw.ncpu", "hw.memsize"]),
  ]);
  const [cores, total] = sys.split("\n").map(Number);
  if (!cores || !total) return null;
  const pages = (name) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(vm)?.[1] ?? 0);
  const size = Number(/page size of (\d+)/.exec(vm)?.[1] ?? 16384);
  const used = (pages("Anonymous pages") - pages("Pages purgeable") + pages("Pages wired down") + pages("Pages occupied by compressor")) * size;
  const cpu = ps.split("\n").reduce((sum, v) => sum + (Number(v.replace(",", ".")) || 0), 0) / cores;
  return { cpu: Math.min(100, cpu), used, total, mem: (used / total) * 100 };
}

async function loadLinux(last) {
  const [stat, meminfo] = await Promise.all([out("cat", ["/proc/stat"]), out("cat", ["/proc/meminfo"])]);
  const ticks = (/^cpu\s+(.*)$/m.exec(stat)?.[1] ?? "").split(/\s+/).map(Number);
  if (ticks.length < 5) return null;
  const all = ticks.reduce((a, b) => a + b, 0);
  const idle = ticks[3] + ticks[4];
  const cpu = last.all && all > last.all ? (1 - (idle - last.idle) / (all - last.all)) * 100 : 0;
  Object.assign(last, { all, idle });
  const kb = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(meminfo)?.[1] ?? 0);
  const total = kb("MemTotal") * 1024;
  if (!total) return null;
  const used = total - kb("MemAvailable") * 1024;
  return { cpu: Math.max(0, Math.min(100, cpu)), used, total, mem: (used / total) * 100 };
}
