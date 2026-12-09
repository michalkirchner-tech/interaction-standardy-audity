// Obrat 104 – export do PDF (tisk prohlížeče) a do Excelu (čísla jako čísla, 2 listy)
import { zip } from "./export.js?v=20261209b";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const kc = v => v == null || isNaN(v) ? "" : Number(v).toLocaleString("cs-CZ", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

// d = { year, services:[{id,name}], plan(s), actual(s), monthly: {sid:[12]}, items:[...], filterNote }
function summaryRows(d) {
  return d.services.map(s => { const a = d.actual(s.id), p = d.plan(s.id); const r2 = v => Math.round(v * 100) / 100; return [s.name, p, r2(a), p ? r2(a - p) : null, p ? a / p : null]; });
}

export function exportObratPdf(d) {
  let box = document.getElementById("printExport");
  if (!box) { box = document.createElement("div"); box.id = "printExport"; document.body.appendChild(box); }
  const sr = summaryRows(d);
  const tp = sr.reduce((t, r) => t + (r[1] || 0), 0), ta = sr.reduce((t, r) => t + r[2], 0);
  const pct = v => v == null ? "" : Math.round(v * 100) + " %";
  const mt = MONTHS.map((m, k) => { const vals = d.services.map(s => d.monthly[s.id][k]); return [m, ...vals, vals.reduce((t, v) => t + v, 0)]; });
  let cum = 0; mt.forEach(r => { cum += r[r.length - 1]; r.push(cum); });
  box.innerHTML = `
    <div class="px-head"><img src="assets/interaction-logo.png" alt=""><div><h1>Obrat střediska 104 – rok ${d.year}</h1><p>Vytištěno ${new Date().toLocaleDateString("cs-CZ")} · částky v Kč bez DPH</p></div></div>
    <h2 class="px-h2">Souhrn proti plánu</h2>
    <table class="px-table px-num"><thead><tr><th>Služba</th><th>Plán</th><th>Skutečnost</th><th>Rozdíl</th><th>Plnění</th></tr></thead><tbody>
    ${sr.map(r => `<tr><td>${esc(r[0])}</td><td>${kc(r[1])}</td><td>${kc(r[2])}</td><td>${kc(r[3])}</td><td>${pct(r[4])}</td></tr>`).join("")}
    <tr class="px-tot"><td>Celkem</td><td>${kc(tp)}</td><td>${kc(ta)}</td><td>${tp ? kc(ta - tp) : ""}</td><td>${tp ? pct(ta / tp) : ""}</td></tr></tbody></table>
    <h2 class="px-h2">Vývoj po měsících</h2>
    <table class="px-table px-num"><thead><tr><th>Měsíc</th>${d.services.map(s => `<th>${esc(s.name)}</th>`).join("")}<th>Celkem</th><th>Od začátku roku</th></tr></thead><tbody>
    ${mt.map(r => `<tr><td>${r[0]}</td>${r.slice(1).map(v => `<td>${v ? kc(v) : ""}</td>`).join("")}</tr>`).join("")}</tbody></table>
    <h2 class="px-h2 px-break">Položky${d.filterNote ? ` (${esc(d.filterNote)})` : ""}</h2>
    <table class="px-table"><thead><tr><th>Měsíc</th><th>Služba</th><th>Školení / popis</th><th>Zákazník</th><th style="text-align:right">Částka</th><th>Faktura</th></tr></thead><tbody>
    ${d.items.map(i => `<tr><td>${MONTHS[i.month - 1]}</td><td>${esc(d.svName(i.service))}${i.client ? " · " + esc(i.client) : ""}</td><td>${esc(i.course || "")}</td><td>${esc(i.customer || "")}</td><td style="text-align:right;white-space:nowrap">${kc(i.amount)}</td><td>${esc(i.invoice_no || "")}</td></tr>`).join("")}
    <tr class="px-tot"><td colspan="4">Celkem ${d.items.length} položek</td><td style="text-align:right;white-space:nowrap">${kc(d.items.reduce((t, i) => t + Number(i.amount), 0))}</td><td></td></tr></tbody></table>`;
  printBox(box, `Obrat_104_${d.year}`);
}
export function printHtml(html, title) {
  let box = document.getElementById("printExport");
  if (!box) { box = document.createElement("div"); box.id = "printExport"; document.body.appendChild(box); }
  box.innerHTML = html; printBox(box, title);
}
function printBox(box, title) {
  const page = document.createElement("style");
  page.textContent = "@page{size:A4 portrait;margin:10mm}";
  document.head.appendChild(page);
  document.body.classList.add("printing-export");
  const prevTitle = document.title;
  document.title = title;
  let done = false;
  const cleanup = () => { if (done) return; done = true; document.body.classList.remove("printing-export"); page.remove(); document.title = prevTitle; window.removeEventListener("afterprint", cleanup); };
  window.addEventListener("afterprint", cleanup);
  setTimeout(() => window.print(), 60);
  setTimeout(cleanup, 20000);
}

// ---------- Excel ----------
const escX = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const col = i => { let s = ""; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
// buňka: string | number | null | {v, s} (s = styl)
function sheetXml(rows, widths, freeze) {
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => {
    if (c == null || c === "") return "";
    const o = typeof c === "object" ? c : { v: c };
    const ref = col(ci) + (ri + 1), st = o.s ?? (typeof o.v === "number" ? 4 : 3);
    return typeof o.v === "number" ? `<c r="${ref}" s="${st}"><v>${o.v}</v></c>` : `<c r="${ref}" t="inlineStr" s="${st}"><is><t xml:space="preserve">${escX(o.v)}</t></is></c>`;
  }).join("")}</row>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : ""}<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${body}</sheetData></worksheet>`;
}

export function exportObratXlsx(d) {
  const H = v => ({ v, s: 2 }), T = v => ({ v, s: 1 }), B = v => ({ v, s: typeof v === "number" ? 6 : 7 }), P = v => v == null ? "" : { v, s: 5 };
  const sr = summaryRows(d);
  const tp = sr.reduce((t, r) => t + (r[1] || 0), 0), ta = sr.reduce((t, r) => t + r[2], 0);
  const s1 = [[T(`Obrat střediska 104 – rok ${d.year}`)], ["Částky v Kč bez DPH"], [],
    [H("Služba"), H("Plán"), H("Skutečnost"), H("Rozdíl"), H("Plnění")],
    ...sr.map(r => [r[0], r[1] ?? "", r[2], r[3] ?? "", P(r[4])]),
    [B("Celkem"), B(tp), B(Math.round(ta * 100) / 100), B(Math.round((ta - tp) * 100) / 100), tp ? { v: ta / tp, s: 5 } : ""], [],
    [H("Měsíc"), ...d.services.map(s => H(s.name)), H("Celkem"), H("Od začátku roku")]];
  let cum = 0;
  MONTHS.forEach((m, k) => { const vals = d.services.map(s => d.monthly[s.id][k]); const t = vals.reduce((a, b) => a + b, 0); cum += t; s1.push([m, ...vals, t, cum]); });
  const s2 = [[T(`Položky ${d.year}${d.filterNote ? " (" + d.filterNote + ")" : ""}`)], [],
    [H("Měsíc"), H("Služba"), H("Zadavatel"), H("Školení / popis"), H("Zákazník"), H("Částka (Kč)"), H("Faktura"), H("Poznámka")],
    ...d.items.map(i => [MONTHS[i.month - 1], d.svName(i.service), i.client || "", i.course || "", i.customer || "", Number(i.amount), i.invoice_no || "", i.note || ""]),
    [B("Celkem"), "", "", "", "", B(d.items.reduce((t, i) => t + Number(i.amount), 0)), "", ""]];

  writeBook([[`Souhrn ${d.year}`, s1, [22, ...d.services.map(() => 16), 16, 18], 0], [`Položky ${d.year}`, s2, [11, 16, 12, 30, 30, 15, 16, 30], 3]], `Obrat_104_${d.year}.xlsx`);
}
// sheets = [[název, řádky, šířky, zmrazit řádků]]; buňky: hodnota nebo {v, s}: s 1 nadpis, 2 hlavička, 5 procenta, 6 tučné číslo, 7 tučný text
export const XS = { T: v => ({ v, s: 1 }), H: v => ({ v, s: 2 }), B: v => ({ v, s: typeof v === "number" ? 6 : 7 }), P: v => v == null ? "" : { v, s: 5 } };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="0%"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E1E1E"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFD0D0D0"/></left><right style="thin"><color rgb="FFD0D0D0"/></right><top style="thin"><color rgb="FFD0D0D0"/></top><bottom style="thin"><color rgb="FFD0D0D0"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="164" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
export function writeBook(sheets, filename) {
  const enc = new TextEncoder();
  const ws = sheets.map(([n, rows, w, f]) => [n, sheetXml(rows, w, f)]);
  const files = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${ws.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${ws.map(([n], i) => `<sheet name="${escX(n.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ws.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${ws.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES],
    ...ws.map(([, x], i) => [`xl/worksheets/sheet${i + 1}.xml`, x]),
  ].map(([name, s]) => ({ name, data: enc.encode(s) }));
  const blob = zip(files);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
