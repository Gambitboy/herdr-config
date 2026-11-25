// A file's changes as rows: inline (one column) or split (old left, new right).

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Inline rows from unified diff lines: { kind: "@" | "+" | "-" | " ", old?, new?, text }.
export function inlineRows(lines) {
  let old = 0, next = 0;
  const rows = [];
  for (const line of lines) {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; rows.push({ kind: "@", text: line }); continue; }
    const kind = line[0], text = untab(line.slice(1)) || " ";
    if (kind === "-") rows.push({ kind, old: old++, text });
    else if (kind === "+") rows.push({ kind, new: next++, text });
    else if (kind === " ") rows.push({ kind, old: old++, new: next++, text });
  }
  return rows;
}

// Every line of a file as added: a file Git doesn't track yet.
export const addedRows = (text) => text.replace(/\n$/, "").split("\n").map((line, i) => ({ kind: "+", new: i + 1, text: untab(line) || " " }));

// Split rows from inline rows: { kind: "@", text } or { left, right }, each side { kind, n, text } or null.
// Removed and added lines next to each other share rows, removed on the left.
export function splitRows(rows) {
  const out = [];
  let dels = [], adds = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
      const d = dels[i], a = adds[i];
      out.push({ left: d ? { kind: "-", n: d.old, text: d.text } : null, right: a ? { kind: "+", n: a.new, text: a.text } : null });
    }
    dels = []; adds = [];
  };
  for (const row of rows) {
    if (row.kind === "-") { if (adds.length) flush(); dels.push(row); }
    else if (row.kind === "+") adds.push(row);
    else {
      flush();
      out.push(row.kind === "@" ? row : { left: { kind: " ", n: row.old, text: row.text }, right: { kind: " ", n: row.new, text: row.text } });
    }
  }
  flush();
  return out;
}
