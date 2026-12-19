export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < String(text).length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += ch;
  }
  if (quoted) throw new TypeError("CSV contains an unclosed quoted field");
  if (field.length || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  if (!rows.length) return [];
  const headers = rows.shift().map(v => v.trim().toLowerCase());
  const required = ["utr", "amount", "date"];
  if (required.some(key => !headers.includes(key))) throw new TypeError("CSV headers must include utr, amount, date");
  return rows.filter(r => r.some(v => v.trim() !== "")).map(r => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").trim()])));
}
