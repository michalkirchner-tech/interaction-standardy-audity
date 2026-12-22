// Náklady střediska 104 – spotřeba materiálu podle výdejek (jen pro administrátora)
import { supabase } from "./supabase.js?v=20261209b";
import { printHtml, writeBook, XS } from "./obrat-out.js?v=20261204e";
import { loadPairGroups, pairSelectHtml, pairTag, openPairing } from "./parovani.js?v=20261210a";
import { openImport, openLinesImport, showLines } from "./naklady-import.js?v=20261222b";
let lineDocs = new Set();
async function loadLineDocs() { const { data } = await supabase.from("cost_line_docs").select("doc_no"); lineDocs = new Set((data || []).map(d => d.doc_no)); }
let pgroups = [];

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
export const CATS = [
  { id: "skoleni", name: "Školení", color: "#E91929" },
  { id: "testovani", name: "Testování", color: "#0D4798" },
  { id: "predvadecka", name: "Předváděčka", color: "#2e9e5b" },
  { id: "ostatni", name: "Ostatní", color: "#f0a000" },
];
const CV = Object.fromEntries(CATS.map(c => [c.id, c]));
const kc = v => Number(v || 0).toLocaleString("cs-CZ", { maximumFractionDigits: 0 }) + " Kč";
const kc2 = v => Number(v).toLocaleString("cs-CZ", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const parseNum = s => { const t = String(s ?? "").replace(/\s| /g, "").replace(/kč/i, "").replace(",", "."); if (t === "") return null; const n = Number(t); return isNaN(n) ? NaN : n; };

let items = [], plans = [], year = new Date().getFullYear(), filt = { c: "", m: "", q: "" }, editId = null;
export async function loadCostPlans() {
  const { data, error } = await supabase.from("cost_plans").select("*");
  if (error) throw error; return data;
}
export const costPlan = (pl, y) => { const r = pl.find(r => r.year === y); return r?.plan != null ? Number(r.plan) : null; };
// u nákladů je dobře zůstat pod plánem
export function costPlanText(tot, p, kcf) {
  if (!p) return "plán nezadán";
  return `plán ${kcf(p)} · ${tot <= p ? `<b class="ob-ok">zbývá ${kcf(p - tot)}</b>` : `<b class="ob-bad">plán překročen o ${kcf(tot - p)}</b>`}`;
}
// Spotřeba = všechny výdejky (i ty, co patří jinému středisku); uhrazený materiál není výdejka.
export const grossVal = i => i.kind === "uhrazeno" ? 0 : Number(i.amount || 0);
// Spotřeba po odečtení: bez výdejek jiných středisek a minus uhrazený materiál
export const costVal = i => i.kind === "uhrazeno" ? -Number(i.amount || 0) : (i.paid || i.other_center) ? 0 : Number(i.amount || 0);
export const isEntry = i => i.kind === "uhrazeno";          // samostatně zadaný uhrazený materiál (není výdejka)
export const isPaid = i => isEntry(i) || !!i.paid;          // 1. uhrazený materiál (samostatný záznam nebo výdejka označená „uhrazeno“)
export const isOther = i => !!i.other_center && !isPaid(i); // 2. výdejka jiného střediska
export const isVyd = i => !isPaid(i) && !isOther(i);
export async function loadCosts() {
  const { data, error } = await supabase.from("cost_items").select("*").order("month").order("created_at");
  if (error) throw error; return data;
}

export async function renderNaklady(app) {
  document.title = "Náklady 104 | INTERACTION";
  app.innerHTML = `
    <section class="brand-page wide-page ob-page">
      <a class="back" href="#stredisko">← Zpět na Středisko 104</a>
      <div class="brand-head brand-head-plain"><div><h2>Náklady střediska 104</h2>
        <p>Spotřeba materiálu podle výdejek – školení, testování, předváděčky, ostatní. Vidí jen administrátor.</p></div></div>
      <div id="nkBox"><div class="empty">Načítám…</div></div>
    </section>`;
  try { [items, plans, pgroups] = await Promise.all([loadCosts(), loadCostPlans(), loadPairGroups().catch(() => []), loadLineDocs().catch(() => {})]); } catch (e) { document.getElementById("nkBox").innerHTML = `<div class="empty">Chyba načtení: ${esc(e.message)}</div>`; return; }
  if (!items.some(i => i.year === year) && items.length) year = Math.max(...items.map(i => i.year));
  draw();
}

const sumOf = arr => arr.reduce((t, i) => t + grossVal(i), 0);
const netSum = arr => arr.reduce((t, i) => t + costVal(i), 0);
const rawSum = arr => arr.reduce((t, i) => t + Number(i.amount || 0), 0);
// řádek s tím, co se od spotřeby odečítá
function deductHtml(yi) {
  const pd = yi.filter(isPaid), ot = yi.filter(isOther);
  if (!pd.length && !ot.length) return "";
  return `<div class="nk-net">Spotřeba po odečtení: <b>${kc(netSum(yi))}</b></div><div class="ob-hp nk-ded">${pd.length ? `<span>1. uhrazený materiál: <b>−${kc(rawSum(pd))}</b> (${pd.length} pol.)</span>` : ""}${ot.length ? `<span>2. nepatří mně (jiná střediska): <b>−${kc(rawSum(ot))}</b> (${ot.length} výd.)</span>` : ""}</div>`;
}
function draw() {
  const box = document.getElementById("nkBox"); if (!box) return;
  const yl = [...new Set([...items.map(i => i.year), new Date().getFullYear()])].sort((a, b) => b - a);
  const yi = items.filter(i => i.year === year), tot = sumOf(yi), last = sumOf(items.filter(i => i.year === year - 1));
  const yv = yi.filter(i => !isEntry(i)), months = new Set(yv.map(i => i.month)).size;
  const p = costPlan(plans, year), net = netSum(yi), pct = p ? Math.round(net / p * 100) : null, pNote = p && yi.some(i => !isVyd(i)) ? " <small>(po odečtení 1. a 2.)</small>" : "";
  box.innerHTML = `
    <div class="ob-top">
      <label>Rok <select id="nkYear">${yl.map(y => `<option${y === year ? " selected" : ""}>${y}</option>`).join("")}</select></label>
      <span class="ob-exp"><button type="button" class="btn-logout" id="nkPdf">⬇ PDF</button><button type="button" class="btn-logout" id="nkXls">⬇ Excel</button></span>
      <button type="button" class="btn-logout" id="nkPlanBtn">✎ Upravit plán ${year}</button>
      <button type="button" class="btn-logout" id="nkAddPaid" title="Materiál, který je ve spotřebě, ale je uhrazený – odečte se od spotřeby">+ Uhrazený materiál</button>
      <button type="button" class="btn-logout" id="nkImpL" title="Načíst jednotlivé položky výdejek ze souboru Položky zboží (xlsx)">📦 Import položek zboží</button>
      <button type="button" class="btn-logout" id="nkImp" title="Načíst výdejky ze souboru xlsx od účtárny">📥 Import z účtárny</button>
      <button type="button" class="btn-save ob-addbtn" id="nkAdd">+ Přidat výdejku</button>
    </div>
    <div id="nkPlan"></div>
    <div class="ob-hero nk-hero">
      <div><div class="ob-hl">Náklady ${year} celkem</div><div class="ob-hv">${kc(tot)}</div>
        <div class="ob-hp">${costPlanText(net, p, kc)}${pNote}</div>
        <div class="ob-hp">${yv.length} výdejek · průměr ${kc(months ? tot / months : 0)} za měsíc s výdejkou</div>${deductHtml(yi)}</div>
      <div class="ob-ring nk-ring${p && net > p ? " over" : ""}" style="--p:${p ? Math.min(net / p * 100, 100) : 0}">${pct != null ? `<b>${pct} %</b><small>plánu</small>` : ""}</div>
      <div class="ob-hs"><div class="ob-hl">Rok ${year - 1}</div><div class="ob-hv2">${last ? kc(last) : "–"}</div>
        <div class="ob-hp">${last ? "" : "za loňský rok nejsou náklady zadané"}</div></div>
    </div>
    <div class="ob-cards">${CATS.map(c => { const v = sumOf(yi.filter(i => i.category === c.id)); return `<div class="ob-card" style="border-top-color:${c.color}">
      <div class="ob-cn">${c.name}</div><div class="ob-cv">${kc(v)}</div><div class="ob-cp">${tot ? Math.round(v / tot * 100) : 0} % nákladů</div>
      <div class="ob-bar"><i style="width:${tot ? v / tot * 100 : 0}%;background:${c.color}"></i></div></div>`; }).join("")}</div>
    <div id="nkForm"></div>
    <h3 class="ob-h3">Výdejky ${year}</h3>
    ${yi.length ? `<div class="ob-filt">
      <select id="fC"><option value="">Všechny skupiny</option>${CATS.map(c => `<option value="${c.id}"${filt.c === c.id ? " selected" : ""}>${c.name}</option>`).join("")}
        <option value="@paid"${filt.c === "@paid" ? " selected" : ""}>— jen uhrazený materiál</option><option value="@other"${filt.c === "@other" ? " selected" : ""}>— jen výdejky jiných středisek</option></select>
      <select id="fM"><option value="">Všechny měsíce</option>${MONTHS.map((m, k) => `<option value="${k + 1}"${+filt.m === k + 1 ? " selected" : ""}>${m}</option>`).join("")}</select>
      <input id="fQ" type="search" placeholder="Hledat zákazníka, akci, číslo výdejky…" value="${esc(filt.q)}">
    </div><div id="nkList"></div>` : `<div class="empty">Za rok ${year} nejsou zadané žádné výdejky.</div>`}`;
  document.getElementById("nkYear").onchange = e => { year = +e.target.value; editId = null; draw(); };
  document.getElementById("nkAdd").onclick = () => { editId = null; form(); };
  document.getElementById("nkAddPaid").onclick = () => { editId = null; form("uhrazeno"); };
  document.getElementById("nkPlanBtn").onclick = planForm;
  document.getElementById("nkImpL").onclick = () => { editId = null; openLinesImport(document.getElementById("nkForm"), items, async () => { await loadLineDocs(); draw(); }); };
  document.getElementById("nkImp").onclick = () => { editId = null; openImport(document.getElementById("nkForm"), items, CATS, year, (recs, y) => { items = items.concat(recs); year = y; draw(); }); };
  document.getElementById("nkPdf").onclick = exportPdf;
  document.getElementById("nkXls").onclick = exportXls;
  if (yi.length) {
    document.getElementById("fC").onchange = e => { filt.c = e.target.value; list(); };
    document.getElementById("fM").onchange = e => { filt.m = e.target.value; list(); };
    document.getElementById("fQ").oninput = e => { filt.q = e.target.value; list(); };
    list();
  }
}

function filtered() {
  const q = filt.q.trim().toLowerCase();
  const cOk = i => !filt.c || (filt.c === "@paid" ? isPaid(i) : filt.c === "@other" ? isOther(i) : i.category === filt.c);
  return items.filter(i => i.year === year && cOk(i) && (!filt.m || i.month === +filt.m)
    && (!q || [i.customer, i.action, i.doc_no, i.note, i.other_center].some(x => String(x || "").toLowerCase().includes(q))))
    .sort((a, b) => a.month - b.month || CATS.findIndex(c => c.id === a.category) - CATS.findIndex(c => c.id === b.category));
}
function list() {
  const rows = filtered();
  document.getElementById("nkList").innerHTML = rows.length ? `
    <div class="ob-sum">${rows.length} položek · spotřeba <b>${kc2(sumOf(rows))} Kč</b>${rows.some(i => !isVyd(i)) ? ` · po odečtení uhrazeného a jiných středisek <b>${kc2(netSum(rows))} Kč</b>` : ""}</div>
    <div class="ob-tw"><table class="res-table ob-table"><thead><tr><th>Měsíc</th><th>Skupina</th><th>Zákazník / popis</th><th>Název akce</th><th>Výdejka</th><th class="num">Částka (Kč)</th><th>Párování</th><th></th></tr></thead><tbody>
    ${rows.map(i => `<tr class="${[i.id === editId ? "ob-edit" : "", isOther(i) ? "nk-other" : "", isPaid(i) ? "nk-paid" : ""].join(" ").trim()}"><td>${MONTHS[i.month - 1]}</td>
      <td><span class="ob-dot" style="background:${CV[i.category].color}"></span>${CV[i.category].name}</td>
      <td>${isEntry(i) ? `<span class="nk-tag nk-tag-paid">Uhrazený materiál</span>` : i.paid ? `<span class="nk-tag nk-tag-paid">Uhrazeno</span>` : ""}${isOther(i) ? `<span class="nk-tag nk-tag-other">Patří: ${esc(i.other_center)}</span>` : ""}${esc(i.customer || "")}${i.note ? `<div class="ob-note">${esc(i.note)}</div>` : ""}</td><td>${esc(i.action || "")}</td><td>${i.doc_no && lineDocs.has(i.doc_no) ? `<button type="button" class="nl-doc" data-ln="${i.id}" title="Zobrazit položky výdejky">📄 ${esc(i.doc_no)}</button>` : esc(i.doc_no || "")}</td>
      <td class="num">${isEntry(i) ? `<b class="ob-ok">−${kc2(i.amount)}</b>` : kc2(i.amount)}</td>
      <td class="pv-cell">${pgroups.length ? (pairTag(i, "cost", pgroups) || `<button type="button" class="pv-pairbtn" data-pair="${i.id}" title="Spárovat s ${"obratem"}">🔗 spárovat</button>`) : ""}</td>
      <td class="ob-act">${isEntry(i) ? "" : `<button type="button" class="btn-logout${isOther(i) ? " nk-on" : ""}" data-oc="${i.id}" title="${isOther(i) ? "Změnit / zrušit středisko" : "Patří jinému středisku"}">⇄</button>`}<button type="button" class="btn-logout" data-ed="${i.id}" title="Upravit">✎</button><button type="button" class="btn-del" data-dl="${i.id}" title="Smazat">✕</button></td></tr>`).join("")}
    </tbody></table></div>` : `<div class="empty">Žádná výdejka neodpovídá filtru.</div>`;
  document.querySelectorAll("#nkList [data-pair]").forEach(b => b.onclick = () => openPairing(items.find(x => x.id === b.dataset.pair), "cost"));
  document.querySelectorAll("#nkList [data-ln]").forEach(b => b.onclick = () => showLines(items.find(x => x.id === b.dataset.ln)));
  document.querySelectorAll("#nkList [data-ed]").forEach(b => b.onclick = () => { editId = b.dataset.ed; form(); });
  document.querySelectorAll("#nkList [data-oc]").forEach(b => b.onclick = async () => {
    const i = items.find(x => x.id === b.dataset.oc);
    const v = prompt(`Výdejka ${i.doc_no || ""} (${kc2(i.amount)} Kč) patří jinému středisku.\nNapiš název nebo číslo střediska, kam patří.\n(Prázdné = zrušit označení.)`, i.other_center || "");
    if (v === null) return;
    const oc = v.trim() || null;
    const { error } = await supabase.from("cost_items").update({ other_center: oc, updated_at: new Date().toISOString() }).eq("id", i.id);
    if (error) { alert("Uložení se nepovedlo: " + error.message); return; }
    i.other_center = oc; draw();
  });
  document.querySelectorAll("#nkList [data-dl]").forEach(b => b.onclick = async () => {
    const i = items.find(x => x.id === b.dataset.dl);
    if (!confirm(`Smazat ${isEntry(i) ? "uhrazený materiál" : "výdejku " + (i.doc_no || "")} „${i.customer || i.action || i.note || ""}“ za ${kc2(i.amount)} Kč?`)) return;
    const { error } = await supabase.from("cost_items").delete().eq("id", i.id);
    if (error) { alert("Smazání se nepovedlo: " + error.message); return; }
    items = items.filter(x => x.id !== i.id); draw();
  });
}

function form(newKind) {
  const i = editId ? items.find(x => x.id === editId) : { year, month: Math.min(new Date().getMonth() + 1, 12), category: "skoleni", kind: newKind || "vydejka" };
  const paid = isEntry(i);
  const box = document.getElementById("nkForm");
  box.innerHTML = paid ? `<form class="ob-form" id="nkF"><h3>${editId ? "Upravit uhrazený materiál" : "Uhrazený materiál"} <small class="muted">– částka se odečte od spotřeby</small></h3>
    <div class="ob-grid">
      <label>Rok<input name="year" type="number" value="${i.year}" required></label>
      <label>Měsíc<select name="month">${MONTHS.map((m, k) => `<option value="${k + 1}"${i.month === k + 1 ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label>Skupina<select name="category">${CATS.map(c => `<option value="${c.id}"${i.category === c.id ? " selected" : ""}>${c.name}</option>`).join("")}</select></label>
      <label>Částka (Kč)<input name="amount" inputmode="decimal" value="${i.amount != null ? kc2(i.amount) : ""}" required></label>
      <label>Zákazník / kdo uhradil<input name="customer" value="${esc(i.customer || "")}"></label>
      <label>Číslo dokladu (nepovinné)<input name="doc_no" value="${esc(i.doc_no || "")}"></label>
      <label class="ob-wide">Komentář – o co jde<input name="note" value="${esc(i.note || "")}" required placeholder="např. materiál na školení uhrazený zákazníkem fakturou 2026xxxx"></label>
      <input type="hidden" name="action" value="${esc(i.action || "")}">
    </div><div class="ob-msg" id="nkMsg"></div>
    <button type="submit" class="btn-save">Uložit</button><button type="button" class="btn-logout" id="nkCancel">Zrušit</button></form>`
  : `<form class="ob-form" id="nkF"><h3>${editId ? "Upravit výdejku" : "Nová výdejka"}</h3>
    <div class="ob-grid">
      <label>Rok<input name="year" type="number" value="${i.year}" required></label>
      <label>Měsíc<select name="month">${MONTHS.map((m, k) => `<option value="${k + 1}"${i.month === k + 1 ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label>Skupina<select name="category">${CATS.map(c => `<option value="${c.id}"${i.category === c.id ? " selected" : ""}>${c.name}</option>`).join("")}</select></label>
      <label>Zákazník / popis<input name="customer" value="${esc(i.customer || "")}"></label>
      <label>Název akce<input name="action" value="${esc(i.action || "")}"></label>
      <label>Číslo výdejky<input name="doc_no" value="${esc(i.doc_no || "")}" placeholder="např. 26VYD0900123"></label>
      <label>Částka (Kč)<input name="amount" inputmode="decimal" value="${i.amount != null ? kc2(i.amount) : ""}" required></label>
      <label class="ob-wide">Poznámka<input name="note" value="${esc(i.note || "")}"></label>
      <label class="ob-wide nk-chk"><input type="checkbox" name="paid"${i.paid ? " checked" : ""}> <span><b>Uhrazeno</b> – materiál je zaplacený; výdejka zůstane ve spotřebě, ale odečte se ve „spotřebě po odečtení“ (do poznámky napiš, o co jde)</span></label>
      <label class="ob-wide">Patří jinému středisku <small>(vyplň název – výdejka zůstane ve spotřebě, ale odečte se ve „spotřebě po odečtení“)</small><input name="other_center" value="${esc(i.other_center || "")}" placeholder="prázdné = moje výdejka"></label>
      ${pgroups.length ? `<label class="ob-pair">Skupina párování <small>(proti ${"obratu"})</small>${pairSelectHtml(i, "cost", pgroups)}</label>` : ""}
    </div><div class="ob-msg" id="nkMsg"></div>
    <button type="submit" class="btn-save">Uložit</button><button type="button" class="btn-logout" id="nkCancel">Zrušit</button></form>`;
  const f = document.getElementById("nkF");
  document.getElementById("nkCancel").onclick = () => { editId = null; box.innerHTML = ""; list(); };
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  f.onsubmit = async e => {
    e.preventDefault();
    const amt = parseNum(f.amount.value), msg = document.getElementById("nkMsg");
    if (amt == null || isNaN(amt)) { msg.textContent = "Zadej částku jako číslo."; return; }
    const doc = f.doc_no.value.trim();
    if (!paid && doc && !editId && items.some(x => x.doc_no === doc) && !confirm(`Výdejka ${doc} už je uložená. Přesto uložit znovu?`)) return;
    if ((paid || f.paid?.checked) && !f.note.value.trim()) { msg.textContent = paid ? "Napiš komentář, o co jde." : "U uhrazené výdejky napiš do poznámky, o co jde."; f.note.focus(); return; }
    const rec = { pair_group: f.pair_group ? f.pair_group.value || null : (editId ? items.find(x => x.id === editId).pair_group : null), year: +f.year.value, month: +f.month.value, category: f.category.value, customer: f.customer.value.trim() || null,
      action: f.action.value.trim() || null, doc_no: doc || null, amount: amt, note: f.note.value.trim() || null, updated_at: new Date().toISOString(),
      kind: paid ? "uhrazeno" : "vydejka", paid: !paid && !!f.paid?.checked, other_center: paid ? null : (f.other_center.value.trim() || null) };
    f.querySelector("button[type=submit]").disabled = true;
    const r = editId ? await supabase.from("cost_items").update(rec).eq("id", editId).select().single()
      : await supabase.from("cost_items").insert(rec).select().single();
    if (r.error) { msg.textContent = "Uložení se nepovedlo: " + r.error.message; f.querySelector("button[type=submit]").disabled = false; return; }
    items = items.filter(x => x.id !== r.data.id).concat(r.data);
    year = rec.year; editId = null; draw();
  };
}

function planForm() {
  const box = document.getElementById("nkPlan");
  if (box.innerHTML) { box.innerHTML = ""; return; }
  const p = costPlan(plans, year);
  box.innerHTML = `<form class="ob-form" id="nkPF"><h3>Plán spotřeby ${year} (Kč za celý rok)</h3>
    <div class="ob-grid"><label>Plán nákladů<input name="plan" inputmode="decimal" value="${p != null ? kc2(p) : ""}"></label></div>
    <div class="ob-msg" id="nkPMsg"></div>
    <button type="submit" class="btn-save">Uložit plán</button><button type="button" class="btn-logout" id="nkPC">Zrušit</button></form>`;
  document.getElementById("nkPC").onclick = () => box.innerHTML = "";
  const f = document.getElementById("nkPF");
  f.onsubmit = async e => {
    e.preventDefault();
    const v = parseNum(f.plan.value);
    if (v != null && isNaN(v)) { document.getElementById("nkPMsg").textContent = "Zadej plán jako číslo."; return; }
    const { error } = await supabase.from("cost_plans").upsert({ year, plan: v }, { onConflict: "year" });
    if (error) { document.getElementById("nkPMsg").textContent = "Uložení se nepovedlo: " + error.message; return; }
    plans = plans.filter(r => r.year !== year).concat({ year, plan: v });
    draw();
  };
}

function monthTable() {
  const yi = items.filter(i => i.year === year);
  let cum = 0;
  return MONTHS.map((m, k) => { const v = CATS.map(c => sumOf(yi.filter(i => i.month === k + 1 && i.category === c.id))); const t = v.reduce((a, b) => a + b, 0); cum += t; return [m, ...v, t, cum]; });
}
const fnote = () => [filt.c && CV[filt.c].name, filt.m && MONTHS[filt.m - 1], filt.q.trim() && `hledání „${filt.q.trim()}“`].filter(Boolean).join(", ");
function exportPdf() {
  const yi = items.filter(i => i.year === year), tot = sumOf(yi), rows = filtered(), mt = monthTable();
  const f = v => v ? kc2(Math.round(v * 100) / 100) : "";
  printHtml(`<div class="px-head"><img src="assets/interaction-logo.png" alt=""><div><h1>Náklady střediska 104 – rok ${year}</h1><p>Vytištěno ${new Date().toLocaleDateString("cs-CZ")} · spotřeba materiálu podle výdejek, Kč</p></div></div>
    <h2 class="px-h2">Souhrn podle skupin</h2>
    <table class="px-table px-num"><thead><tr><th>Skupina</th><th>Náklady</th><th>Podíl</th></tr></thead><tbody>
    ${CATS.map(c => { const v = sumOf(yi.filter(i => i.category === c.id)); return `<tr><td>${c.name}</td><td>${f(v)}</td><td>${tot ? Math.round(v / tot * 100) : 0} %</td></tr>`; }).join("")}
    <tr class="px-tot"><td>Celkem</td><td>${f(tot)}</td><td>100 %</td></tr></tbody></table>
    ${yi.some(i => !isVyd(i)) ? `<p class="px-plan">Spotřeba po odečtení: <b>${f(netSum(yi)) || "0"} Kč</b> (spotřeba ${f(tot) || "0"} Kč − 1. uhrazený materiál ${f(rawSum(yi.filter(isPaid))) || "0"} Kč − 2. výdejky jiných středisek ${f(rawSum(yi.filter(isOther))) || "0"} Kč).</p>` : ""}
    ${costPlan(plans, year) ? `<p class="px-plan">Plán spotřeby ${year}: <b>${f(costPlan(plans, year))} Kč</b> · čerpáno ${Math.round(netSum(yi) / costPlan(plans, year) * 100)} % (ze spotřeby po odečtení) · ${netSum(yi) <= costPlan(plans, year) ? `zbývá ${f(costPlan(plans, year) - netSum(yi))} Kč` : `plán překročen o ${f(netSum(yi) - costPlan(plans, year))} Kč`}</p>` : ""}
    <h2 class="px-h2">Vývoj po měsících</h2>
    <table class="px-table px-num"><thead><tr><th>Měsíc</th>${CATS.map(c => `<th>${c.name}</th>`).join("")}<th>Celkem</th><th>Od začátku roku</th></tr></thead><tbody>
    ${mt.map(r => `<tr><td>${r[0]}</td>${r.slice(1).map(v => `<td>${f(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>
    <h2 class="px-h2 px-break">Výdejky${fnote() ? ` (${esc(fnote())})` : ""}</h2>
    <table class="px-table"><thead><tr><th>Měsíc</th><th>Skupina</th><th>Zákazník / popis</th><th>Název akce</th><th>Výdejka</th><th style="text-align:right">Částka</th></tr></thead><tbody>
    ${rows.map(i => `<tr><td>${MONTHS[i.month - 1]}</td><td>${CV[i.category].name}</td><td>${isEntry(i) ? "<b>Uhrazený materiál:</b> " : i.paid ? "<b>Uhrazeno:</b> " : ""}${isOther(i) ? `<b>Patří: ${esc(i.other_center)}</b> ` : ""}${esc(i.customer || "")}${isPaid(i) && i.note ? ` – ${esc(i.note)}` : ""}</td><td>${esc(i.action || "")}</td><td>${esc(i.doc_no || "")}</td><td style="text-align:right;white-space:nowrap">${isEntry(i) ? "−" + kc2(i.amount) : kc2(i.amount)}</td></tr>`).join("")}
    <tr class="px-tot"><td colspan="5">Spotřeba celkem (${rows.length} položek)</td><td style="text-align:right;white-space:nowrap">${f(sumOf(rows))}</td></tr>${rows.some(i => !isVyd(i)) ? `<tr class="px-tot"><td colspan="5">Spotřeba po odečtení uhrazeného a jiných středisek</td><td style="text-align:right;white-space:nowrap">${f(netSum(rows))}</td></tr>` : ""}</tbody></table>`, `Naklady_104_${year}`);
}
function exportXls() {
  const { T, H, B, P } = XS, yi = items.filter(i => i.year === year), tot = sumOf(yi), rows = filtered(), r2 = v => Math.round(v * 100) / 100;
  const s1 = [[T(`Náklady střediska 104 – rok ${year}`)], ["Spotřeba materiálu podle výdejek, Kč"], [],
    [H("Skupina"), H("Náklady"), H("Podíl")],
    ...CATS.map(c => { const v = r2(sumOf(yi.filter(i => i.category === c.id))); return [c.name, v, P(tot ? v / tot : 0)]; }),
    [B("Celkem"), B(r2(tot)), P(1)],
    ...(yi.some(i => !isVyd(i)) ? [["1. uhrazený materiál", -r2(rawSum(yi.filter(isPaid))), ""], ["2. výdejky jiných středisek", -r2(rawSum(yi.filter(isOther))), ""], [B("Spotřeba po odečtení"), B(r2(netSum(yi))), ""]] : []),
    ...(costPlan(plans, year) ? [[], ["Plán spotřeby", costPlan(plans, year), ""], ["Čerpání plánu (spotřeba po odečtení)", r2(netSum(yi)), P(netSum(yi) / costPlan(plans, year))], ["Rozdíl (plán − skutečnost)", r2(costPlan(plans, year) - netSum(yi)), ""]] : []), [],
    [H("Měsíc"), ...CATS.map(c => H(c.name)), H("Celkem"), H("Od začátku roku")],
    ...monthTable().map(r => [r[0], ...r.slice(1).map(r2)])];
  const s2 = [[T(`Výdejky ${year}${fnote() ? " (" + fnote() + ")" : ""}`)], [],
    [H("Měsíc"), H("Skupina"), H("Zákazník / popis"), H("Název akce"), H("Výdejka"), H("Částka (Kč)"), H("Po odečtení (Kč)"), H("Typ"), H("Poznámka")],
    ...rows.map(i => [MONTHS[i.month - 1], CV[i.category].name, i.customer || "", i.action || "", i.doc_no || "", isEntry(i) ? -Number(i.amount) : Number(i.amount), r2(costVal(i)), isEntry(i) ? "uhrazený materiál" : i.paid ? "výdejka – uhrazeno" : isOther(i) ? "patří: " + i.other_center : "výdejka", i.note || ""]),
    [B("Celkem"), "", "", "", "", B(r2(sumOf(rows))), B(r2(netSum(rows))), "", ""]];
  writeBook([[`Souhrn ${year}`, s1, [20, 16, 16, 16, 16, 16, 18], 0], [`Výdejky ${year}`, s2, [11, 14, 36, 26, 16, 15, 15, 22, 30], 3]], `Naklady_104_${year}.xlsx`);
}
