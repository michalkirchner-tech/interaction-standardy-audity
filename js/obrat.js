// Obrat střediska 104 (školení, audity, poradenství) – jen pro administrátora
// Krok 1: souhrn proti plánu, ruční zadávání a seznam položek
import { supabase } from "./supabase.js?v=20261209a";
import { exportObratPdf, exportObratXlsx } from "./obrat-out.js?v=20261204e";
import { parseInvoice } from "./obrat-invoice.js?v=20261204e";
import { loadPairGroups, pairSelectHtml, pairTag, openPairing } from "./parovani.js?v=20261207d";
let pgroups = [];

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
export const SERVICES = [
  { id: "vps", name: "Školení VPS", sub: "Nupaky", color: "#E91929" },
  { id: "libus", name: "Školení Libuš", sub: "SOU Libuš", color: "#0D4798" },
  { id: "audit", name: "Audity", sub: "Arval, Stellantis…", color: "#2e9e5b" },
  { id: "elearn", name: "E-learning", sub: "", color: "#f0a000" },
];
const SV = Object.fromEntries(SERVICES.map(s => [s.id, s]));
const CLIENTS = ["Arval", "Stellantis", "Mitsubishi", "SOPN", "Jiný"];
const kc = v => v == null || isNaN(v) ? "–" : Number(v).toLocaleString("cs-CZ", { maximumFractionDigits: 0 }) + " Kč";
const kc2 = v => Number(v).toLocaleString("cs-CZ", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const parseNum = s => { const t = String(s ?? "").replace(/\s| /g, "").replace(/kč/i, "").replace(",", "."); if (t === "") return null; const n = Number(t); return isNaN(n) ? NaN : n; };

let items = [], years = [], year = new Date().getFullYear(), filt = { s: "", m: "", q: "" }, editId = null;

async function load() {
  const [a, b] = await Promise.all([
    supabase.from("rev_items").select("*").order("month").order("created_at"),
    supabase.from("rev_years").select("*"),
  ]);
  if (a.error) throw a.error; if (b.error) throw b.error;
  items = a.data; years = b.data;
  try { pgroups = await loadPairGroups(); } catch { pgroups = []; }
}

// skutečnost za rok a službu: položky, nebo (u starších let) zapsaný roční obrat
function actual(y, s) {
  const its = items.filter(i => i.year === y && i.service === s);
  if (its.length) return its.reduce((t, i) => t + Number(i.amount), 0);
  const r = years.find(r => r.year === y && r.service === s);
  return r?.actual != null ? Number(r.actual) : 0;
}
const plan = (y, s) => { const r = years.find(r => r.year === y && r.service === s); return r?.plan != null ? Number(r.plan) : null; };
const yearList = () => [...new Set([...items.map(i => i.year), ...years.map(r => r.year), new Date().getFullYear()])].sort((a, b) => b - a);

export async function renderObrat(app) {
  document.title = "Obrat 104 | INTERACTION";
  app.innerHTML = `
    <section class="brand-page wide-page ob-page">
      <a class="back" href="#stredisko">← Zpět na Středisko 104</a>
      <div class="brand-head brand-head-plain"><div><h2>Obrat střediska 104</h2>
        <p>Školení, audity a poradenství – skutečnost proti plánu. Vidí jen administrátor.</p></div></div>
      <div id="obBox"><div class="empty">Načítám…</div></div>
    </section>`;
  try { await load(); } catch (e) { document.getElementById("obBox").innerHTML = `<div class="empty">Chyba načtení: ${esc(e.message)}</div>`; return; }
  draw();
}

function draw() {
  const box = document.getElementById("obBox"); if (!box) return;
  const yl = yearList();
  const tot = SERVICES.reduce((t, s) => t + actual(year, s.id), 0);
  const ptot = SERVICES.reduce((t, s) => t + (plan(year, s.id) || 0), 0);
  const last = SERVICES.reduce((t, s) => t + actual(year - 1, s.id), 0);
  const hasItems = items.some(i => i.year === year);
  const pct = (a, p) => p ? Math.round(a / p * 100) : null;
  const bar = (a, p, col) => { const q = p ? Math.min(a / p, 1) * 100 : 0; return `<div class="ob-bar"><i style="width:${q}%;background:${col}"></i></div>`; };
  const card = s => {
    const a = actual(year, s.id), p = plan(year, s.id), q = pct(a, p);
    let extra = "";
    if (s.id === "audit") {
      const by = CLIENTS.map(c => [c, items.filter(i => i.year === year && i.service === "audit" && (i.client || "Jiný") === c).reduce((t, i) => t + Number(i.amount), 0)]).filter(x => x[1]);
      if (by.length) extra = `<div class="ob-split">${by.map(([c, v]) => `<span>${c}: <b>${kc(v)}</b></span>`).join("")}</div>`;
    }
    return `<div class="ob-card" style="border-top-color:${s.color}">
      <div class="ob-cn">${esc(s.name)}</div>
      <div class="ob-cv">${kc(a)}</div>
      <div class="ob-cp">${p ? `plán ${kc(p)} · <b class="${a >= p ? "ob-ok" : "ob-bad"}">${q} %</b>` : "plán nezadán"}</div>
      ${p ? bar(a, p, s.color) : ""}${extra}</div>`;
  };
  box.innerHTML = `
    <div class="ob-top">
      <label>Rok <select id="obYear">${yl.map(y => `<option${y === year ? " selected" : ""}>${y}</option>`).join("")}</select></label>
      <button type="button" class="btn-logout" id="obPlanBtn">✎ Upravit plán ${year}</button>
      <span class="ob-exp"><button type="button" class="btn-logout" id="obPdf">⬇ PDF</button><button type="button" class="btn-logout" id="obXls">⬇ Excel</button></span>
      <label class="btn-import ob-inv" title="Nahrát PDF fakturu – údaje se předvyplní do formuláře">📄 Nahrát fakturu (PDF)<input type="file" id="obInv" accept="application/pdf,.pdf" hidden></label>
      <button type="button" class="btn-save ob-addbtn" id="obAdd">+ Přidat položku</button>
    </div>
    <div id="obPlan"></div>
    <div class="ob-hero">
      <div><div class="ob-hl">Obrat ${year} celkem</div><div class="ob-hv">${kc(tot)}</div>
        <div class="ob-hp">${ptot ? `plán ${kc(ptot)} · ${tot >= ptot ? `<b class="ob-ok">nad plánem o ${kc(tot - ptot)}</b>` : `<b class="ob-bad">do plánu chybí ${kc(ptot - tot)}</b>`}` : "plán nezadán"}</div></div>
      <div class="ob-ring" style="--p:${ptot ? Math.min(tot / ptot * 100, 100) : 0}">${ptot ? `<b>${pct(tot, ptot)} %</b><small>plánu</small>` : ""}</div>
      <div class="ob-hs"><div class="ob-hl">Rok ${year - 1}</div><div class="ob-hv2">${kc(last)}</div>
        <div class="ob-hp">${last ? (tot >= last ? `letos o <b class="ob-ok">${kc(tot - last)}</b> víc` : `letos zatím o <b class="ob-bad">${kc(last - tot)}</b> méně`) : ""}</div></div>
    </div>
    <div class="ob-cards">${SERVICES.map(card).join("")}</div>
    <div id="obForm"></div>
    <h3 class="ob-h3">Položky ${year}</h3>
    ${hasItems ? `<div class="ob-filt">
      <select id="fS"><option value="">Všechny služby</option>${SERVICES.map(s => `<option value="${s.id}"${filt.s === s.id ? " selected" : ""}>${s.name}</option>`).join("")}</select>
      <select id="fM"><option value="">Všechny měsíce</option>${MONTHS.map((m, k) => `<option value="${k + 1}"${+filt.m === k + 1 ? " selected" : ""}>${m}</option>`).join("")}</select>
      <input id="fQ" type="search" placeholder="Hledat zákazníka, školení, fakturu…" value="${esc(filt.q)}">
    </div><div id="obList"></div>`
      : `<div class="empty">Za rok ${year} nejsou jednotlivé položky${actual(year, "vps") + actual(year, "libus") + actual(year, "audit") ? " – zobrazuje se jen roční obrat převzatý z tabulky" : ""}.</div>`}`;
  document.getElementById("obYear").onchange = e => { year = +e.target.value; editId = null; draw(); };
  document.getElementById("obPlanBtn").onclick = planForm;
  document.getElementById("obAdd").onclick = () => { editId = null; form(); };
  document.getElementById("obPdf").onclick = () => exportObratPdf(exportData());
  document.getElementById("obXls").onclick = () => exportObratXlsx(exportData());
  document.getElementById("obInv").onchange = async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const box = document.getElementById("obForm");
    box.innerHTML = `<div class="ob-form">Čtu fakturu „${esc(f.name)}“…</div>`;
    let r;
    try { r = await parseInvoice(f); } catch (err) { r = { error: "PDF se nepodařilo přečíst: " + err.message }; }
    if (r.error) { box.innerHTML = `<div class="ob-form ob-err">${esc(r.error)} <button type="button" class="btn-logout" id="obInvM">Zadat ručně</button></div>`; document.getElementById("obInvM").onclick = () => { editId = null; form(); }; return; }
    editId = null;
    form({ year: r.year || year, month: r.month || 1, service: r.service, client: r.client || null, course: r.course, customer: r.customer,
      amount: r.amount, invoice_no: r.invoice_no, note: [r.term && "termín " + r.term, r.invoiced && "fakturováno: " + r.invoiced].filter(Boolean).join(" · ") || null }, { file: f.name, r });
  };
  if (hasItems) {
    document.getElementById("fS").onchange = e => { filt.s = e.target.value; list(); };
    document.getElementById("fM").onchange = e => { filt.m = e.target.value; list(); };
    document.getElementById("fQ").oninput = e => { filt.q = e.target.value; list(); };
    list();
  }
}

function filtered() {
  const q = filt.q.trim().toLowerCase();
  return items.filter(i => i.year === year && (!filt.s || i.service === filt.s) && (!filt.m || i.month === +filt.m)
    && (!q || [i.customer, i.course, i.invoice_no, i.note, i.client].some(x => String(x || "").toLowerCase().includes(q))))
    .sort((a, b) => a.month - b.month || SERVICES.findIndex(s => s.id === a.service) - SERVICES.findIndex(s => s.id === b.service));
}
function exportData() {
  const yi = items.filter(i => i.year === year);
  const monthly = Object.fromEntries(SERVICES.map(s => [s.id, MONTHS.map((_, k) => yi.filter(i => i.service === s.id && i.month === k + 1).reduce((t, i) => t + Number(i.amount), 0))]));
  const fn = [filt.s && SV[filt.s].name, filt.m && MONTHS[filt.m - 1], filt.q.trim() && `hledání „${filt.q.trim()}“`].filter(Boolean).join(", ");
  return { year, services: SERVICES, plan: s => plan(year, s), actual: s => actual(year, s), monthly, items: filtered(), filterNote: fn, svName: s => SV[s].name };
}
function list() {
  const rows = filtered();
  const sum = rows.reduce((t, i) => t + Number(i.amount), 0);
  document.getElementById("obList").innerHTML = rows.length ? `
    <div class="ob-sum">${rows.length} položek · celkem <b>${kc2(sum)} Kč</b></div>
    <div class="ob-tw"><table class="res-table ob-table"><thead><tr><th>Měsíc</th><th>Služba</th><th>Školení / popis</th><th>Zákazník</th><th class="num">Částka (Kč)</th><th>Faktura</th><th>Párování</th><th></th></tr></thead><tbody>
    ${rows.map(i => `<tr${i.id === editId ? ' class="ob-edit"' : ""}>
      <td>${MONTHS[i.month - 1]}</td>
      <td><span class="ob-dot" style="background:${SV[i.service].color}"></span>${esc(SV[i.service].name)}${i.client ? ` <small>· ${esc(i.client)}</small>` : ""}</td>
      <td>${esc(i.course || "")}</td><td>${esc(i.customer || "")}</td>
      <td class="num">${kc2(i.amount)}</td>
      <td>${esc(i.invoice_no || "")}${i.note ? `<div class="ob-note">${esc(i.note)}</div>` : ""}</td>
      <td class="pv-cell">${pgroups.length ? (pairTag(i, "rev", pgroups) || `<button type="button" class="pv-pairbtn" data-pair="${i.id}" title="Spárovat s ${"náklady"}">🔗 spárovat</button>`) : ""}</td>
      <td class="ob-act"><button type="button" class="btn-logout" data-ed="${i.id}" title="Upravit">✎</button><button type="button" class="btn-del" data-dl="${i.id}" title="Smazat">✕</button></td></tr>`).join("")}
    </tbody></table></div>` : `<div class="empty">Žádná položka neodpovídá filtru.</div>`;
  document.querySelectorAll("#obList [data-pair]").forEach(b => b.onclick = () => openPairing(items.find(x => x.id === b.dataset.pair), "rev"));
  document.querySelectorAll("[data-ed]").forEach(b => b.onclick = () => { editId = b.dataset.ed; form(); });
  document.querySelectorAll("[data-dl]").forEach(b => b.onclick = async () => {
    const i = items.find(x => x.id === b.dataset.dl);
    if (!confirm(`Smazat položku „${i.course || ""} ${i.customer || ""}“ za ${kc2(i.amount)} Kč?`)) return;
    const { error } = await supabase.from("rev_items").delete().eq("id", i.id);
    if (error) { alert("Smazání se nepovedlo: " + error.message); return; }
    items = items.filter(x => x.id !== i.id); draw();
  });
}

function form(pre, inv) {
  const i = editId ? items.find(x => x.id === editId) : { year, month: Math.min(new Date().getMonth() + 1, 12), service: "vps", ...(pre || {}) };
  const dup = inv && i.invoice_no ? items.find(x => x.invoice_no && x.invoice_no === i.invoice_no) : null;
  const miss = inv ? [["zákazník", i.customer], ["částka", i.amount], ["číslo faktury", i.invoice_no], ["měsíc", inv.r.month]].filter(x => x[1] == null || x[1] === "").map(x => x[0]) : [];
  const box = document.getElementById("obForm");
  box.innerHTML = `<form class="ob-form" id="obF">
    <h3>${editId ? "Upravit položku" : inv ? "Nová položka z faktury" : "Nová položka"}</h3>
    ${inv ? `<div class="ob-inbox">📄 <b>${esc(inv.file)}</b> – údaje jsem předvyplnil, <b>zkontroluj je</b> a ulož.
      ${inv.r.ic ? `<br>IČ odběratele: ${esc(inv.r.ic)}` : ""}${inv.r.duzp ? ` · DUZP: ${inv.r.duzp.toLocaleDateString("cs-CZ")}` : ""}${inv.r.term ? ` · termín: ${esc(inv.r.term)}` : ""}
      ${inv.r.descr ? `<br>Popis: ${esc(inv.r.descr)}` : ""}
      ${inv.r.found.map(t => `<br>⚠ ${esc(t)}`).join("")}
      ${miss.length ? `<br><b class="ob-bad">Nenašel jsem: ${miss.join(", ")} – doplň ručně.</b>` : ""}
      ${dup ? `<br><b class="ob-bad">Pozor: faktura ${esc(i.invoice_no)} už je uložená (${esc(dup.customer || "")}, ${kc2(dup.amount)} Kč).</b>` : ""}
      <details><summary>Text vyčtený z PDF</summary><pre>${esc(inv.r.raw)}</pre></details></div>` : ""}
    <div class="ob-grid">
      <label>Rok<input name="year" type="number" value="${i.year}" required></label>
      <label>Měsíc<select name="month">${MONTHS.map((m, k) => `<option value="${k + 1}"${i.month === k + 1 ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label>Služba<select name="service">${SERVICES.map(s => `<option value="${s.id}"${i.service === s.id ? " selected" : ""}>${s.name}</option>`).join("")}</select></label>
      <label class="ob-cl">Zadavatel auditu<select name="client">${CLIENTS.map(c => `<option${(i.client || "Arval") === c ? " selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>Školení / popis<input name="course" value="${esc(i.course || "")}" placeholder="např. K-5, T-16, odborné poradenství"></label>
      <label>Zákazník<input name="customer" value="${esc(i.customer || "")}" list="obCust"></label>
      <label>Částka bez DPH (Kč)<input name="amount" inputmode="decimal" value="${i.amount != null ? kc2(i.amount) : ""}" required></label>
      <label>Číslo faktury<input name="invoice_no" value="${esc(i.invoice_no || "")}"></label>
      <label class="ob-wide">Poznámka<input name="note" value="${esc(i.note || "")}"></label>
      ${pgroups.length ? `<label class="ob-pair">Skupina párování <small>(proti ${"nákladům"})</small>${pairSelectHtml(i, "rev", pgroups)}</label>` : ""}
    </div>
    <datalist id="obCust">${[...new Set(items.map(x => x.customer).filter(Boolean))].sort((a, b) => a.localeCompare(b, "cs")).map(c => `<option value="${esc(c)}">`).join("")}</datalist>
    <div class="ob-msg" id="obMsg"></div>
    <button type="submit" class="btn-save">Uložit</button><button type="button" class="btn-logout" id="obCancel">Zrušit</button>
  </form>`;
  const f = document.getElementById("obF");
  if (i.client && !CLIENTS.includes(i.client)) f.client.insertAdjacentHTML("beforeend", `<option selected>${esc(i.client)}</option>`);
  const cl = () => f.querySelector(".ob-cl").style.display = f.service.value === "audit" ? "" : "none";
  f.service.onchange = cl; cl();
  document.getElementById("obCancel").onclick = () => { editId = null; box.innerHTML = ""; list(); };
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  f.onsubmit = async e => {
    e.preventDefault();
    const amt = parseNum(f.amount.value), msg = document.getElementById("obMsg");
    if (amt == null || isNaN(amt)) { msg.textContent = "Zadej částku jako číslo."; return; }
    const rec = { pair_group: f.pair_group ? f.pair_group.value || null : (editId ? items.find(x => x.id === editId).pair_group : null), year: +f.year.value, month: +f.month.value, service: f.service.value, client: f.service.value === "audit" ? f.client.value : null,
      course: f.course.value.trim() || null, customer: f.customer.value.trim() || null, amount: amt,
      invoice_no: f.invoice_no.value.trim() || null, note: f.note.value.trim() || null, updated_at: new Date().toISOString() };
    f.querySelector("button[type=submit]").disabled = true;
    const r = editId ? await supabase.from("rev_items").update(rec).eq("id", editId).select().single()
      : await supabase.from("rev_items").insert(rec).select().single();
    if (r.error) { msg.textContent = "Uložení se nepovedlo: " + r.error.message; f.querySelector("button[type=submit]").disabled = false; return; }
    items = items.filter(x => x.id !== r.data.id).concat(r.data);
    year = rec.year; editId = null; draw();
  };
}

function planForm() {
  const box = document.getElementById("obPlan");
  if (box.innerHTML) { box.innerHTML = ""; return; }
  box.innerHTML = `<form class="ob-form" id="obPF"><h3>Plán ${year} (Kč bez DPH za celý rok)</h3>
    <div class="ob-grid">${SERVICES.map(s => `<label>${s.name}<input name="${s.id}" inputmode="decimal" value="${plan(year, s.id) != null ? kc2(plan(year, s.id)) : ""}"></label>`).join("")}</div>
    <div class="ob-msg" id="obPMsg"></div>
    <button type="submit" class="btn-save">Uložit plán</button><button type="button" class="btn-logout" id="obPC">Zrušit</button></form>`;
  document.getElementById("obPC").onclick = () => box.innerHTML = "";
  const f = document.getElementById("obPF");
  f.onsubmit = async e => {
    e.preventDefault();
    const rows = [];
    for (const s of SERVICES) {
      const v = parseNum(f[s.id].value);
      if (v != null && isNaN(v)) { document.getElementById("obPMsg").textContent = `${s.name}: zadej číslo.`; return; }
      const old = years.find(r => r.year === year && r.service === s.id);
      rows.push({ year, service: s.id, plan: v, actual: old?.actual ?? null });
    }
    const { error } = await supabase.from("rev_years").upsert(rows, { onConflict: "year,service" });
    if (error) { document.getElementById("obPMsg").textContent = "Uložení se nepovedlo: " + error.message; return; }
    rows.forEach(r => { years = years.filter(x => !(x.year === r.year && x.service === r.service)).concat(r); });
    draw();
  };
}
