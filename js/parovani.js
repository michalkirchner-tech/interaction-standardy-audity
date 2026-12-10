// Párování obratu a nákladů podle skupin (Rekvalifikace, Škoda Auto, …) – jen pro administrátora
// Přiřazení: ruční (pair_group = id skupiny / "none") má přednost, jinak automaticky podle klíčových slov.
import { supabase } from "./supabase.js?v=20261209b";
import { writeBook, XS } from "./obrat-out.js?v=20261204e";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const SVN = { vps: "Školení VPS", libus: "Školení Libuš", audit: "Audit", elearn: "E-learning" };
const CTN = { skoleni: "Školení", testovani: "Testování", predvadecka: "Předváděčka", ostatni: "Ostatní" };
const kc = v => Number(v || 0).toLocaleString("cs-CZ", { maximumFractionDigits: 0 }) + " Kč";
const kc2 = v => Number(v).toLocaleString("cs-CZ", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const sumOf = a => a.reduce((t, i) => t + Number(i.amount), 0);
const C_REV = "#2F6BC8", C_COST = "#E91929";

let rev = [], cost = [], groups = [], year = new Date().getFullYear(), opt = { audit: false, allCost: false }, open = null, q = "";

// ---------- automatické přiřazení ----------
const norm = s => String(s || "").toLocaleLowerCase("cs");
const isL = ch => /[\p{L}\p{N}]/u.test(ch || "");
// krátká slova (do 3 znaků, např. ŠA, ČP, FCA) musí sedět celá; delší stačí jako začátek slova (rekvalifik → rekvalifikace)
function hit(text, kw) {
  const t = norm(text), k = norm(kw).trim(); if (!k) return false;
  let i = t.indexOf(k);
  while (i >= 0) {
    const before = t[i - 1], after = t[i + k.length];
    if (!isL(before) && (k.length > 3 || !isL(after))) return true;
    i = t.indexOf(k, i + 1);
  }
  return false;
}
const kws = g => g.keywords.split(",").map(s => s.trim()).filter(Boolean);
export function matchGroup(i, kind, gs) { const t = [kind === "rev" ? [i.customer, i.course, i.note, i.client] : [i.customer, i.action, i.note]].flat().join(" | "); return gs.find(g => kws(g).some(k => hit(t, k))) || null; }
// otevře Párování s hledáním podle názvu položky (z Obratu / Nákladů)
export function openPairing(i, kind) {
  const q0 = (i.customer || (kind === "rev" ? i.course : i.action) || i.doc_no || i.invoice_no || "").trim();
  try { sessionStorage.setItem("pv-preset", JSON.stringify({ q: q0, year: i.year, src: kind + ":" + i.id })); } catch { }
  location.hash = "#parovani";
}
// štítek stavu párování pro seznamy
export function pairTag(i, kind, gs) {
  if (i.pair_group === "none") return `<span class="pv-tag off" title="Ručně vyřazeno z párování">nepárovat</span>`;
  const g = (i.pair_group && gs.find(g => g.id === i.pair_group)) || matchGroup(i, kind, gs);
  return g ? `<span class="pv-tag" title="${i.pair_group ? "Spárováno ručně" : "Spárováno automaticky podle klíčových slov"}">🔗 ${esc(g.name)}</span>` : "";
}
export async function loadPairGroups() { const { data, error } = await supabase.from("pair_groups").select("*").order("sort"); if (error) throw error; return data; }
// rozbalovací seznam pro formuláře (Obrat, Náklady)
export function pairSelectHtml(i, kind, gs, name = "pair_group") {
  const auto = matchGroup(i, kind, gs);
  return `<select name="${name}"><option value=""${!i.pair_group ? " selected" : ""}>automaticky${auto ? ` (${esc(auto.name)})` : " (nespárováno)"}</option>
    ${gs.map(g => `<option value="${g.id}"${i.pair_group === g.id ? " selected" : ""}>${esc(g.name)}</option>`).join("")}
    <option value="none"${i.pair_group === "none" ? " selected" : ""}>nepárovat</option></select>`;
}
function autoGroup(i, kind) { return matchGroup(i, kind, groups); }
function groupOf(i, kind) {
  if (i.pair_group === "none") return null;
  if (i.pair_group) return groups.find(g => g.id === i.pair_group) || autoGroup(i, kind);
  return autoGroup(i, kind);
}

export async function renderParovani(app) {
  document.title = "Párování obrat × náklady | INTERACTION";
  app.innerHTML = `
    <section class="brand-page wide-page ob-page">
      <a class="back" href="#stredisko">← Zpět na Středisko 104</a>
      <div class="brand-head brand-head-plain"><div><h2>Párování obratu a nákladů</h2>
        <p>Obrat ze školení proti spotřebě materiálu na ně – podle zákazníka nebo typu školení. Vidí jen administrátor.</p></div></div>
      <div id="pvBox"><div class="empty">Načítám…</div></div>
    </section>`;
  try { const pre = JSON.parse(sessionStorage.getItem("pv-preset") || "null"); sessionStorage.removeItem("pv-preset");
    if (pre) { q = pre.q || ""; year = pre.year ?? year; srcKey = pre.src || null; pickQ = null; open = null; } } catch { }
  try {
    const [a, b, c] = await Promise.all([supabase.from("rev_items").select("*"), supabase.from("cost_items").select("*"), supabase.from("pair_groups").select("*").order("sort")]);
    for (const r of [a, b, c]) if (r.error) throw r.error;
    // párují se výdejky (i ty, co patří jinému středisku); uhrazený materiál není výdejka
    rev = a.data; cost = b.data.filter(i => i.kind !== "uhrazeno"); groups = c.data;
  } catch (e) { document.getElementById("pvBox").innerHTML = `<div class="empty">Chyba načtení: ${esc(e.message)}</div>`; return; }
  draw();
}

const inYear = i => year === "all" || i.year === year;
const revOk = i => opt.audit || (i.service !== "audit" && i.service !== "elearn"), costOk = i => opt.allCost || i.category === "skoleni";
const revSet = () => rev.filter(i => inYear(i) && revOk(i));
const costSet = () => cost.filter(i => inYear(i) && costOk(i));

function rows() {
  const R = revSet(), C = costSet();
  const out = groups.map(g => ({ g, r: R.filter(i => groupOf(i, "rev")?.id === g.id), c: C.filter(i => groupOf(i, "cost")?.id === g.id) }));
  out.push({ g: null, r: R.filter(i => !groupOf(i, "rev")), c: C.filter(i => !groupOf(i, "cost")) });
  return out;
}

function draw() {
  const box = document.getElementById("pvBox"); if (!box) return;
  const yl = [...new Set([...rev.map(i => i.year), ...cost.map(i => i.year)])].sort((a, b) => b - a);
  const rs = rows(), paired = rs.filter(x => x.g), un = rs.find(x => !x.g);
  const totR = sumOf(paired.flatMap(x => x.r)), totC = sumOf(paired.flatMap(x => x.c));
  const max = Math.max(1, ...paired.map(x => Math.max(sumOf(x.r), sumOf(x.c))));
  const line = (x, cls = "") => {
    const r = sumOf(x.r), c = sumOf(x.c), id = x.g ? x.g.id : "_un";
    return `<tr class="pv-row ${cls}${open === id ? " pv-open" : ""}" data-g="${id}" tabindex="0">
      <td><b>${x.g ? esc(x.g.name) : "Nespárováno"}</b><div class="pv-bars"><i style="width:${r / max * 100}%;background:${C_REV}"></i><i style="width:${c / max * 100}%;background:${C_COST}"></i></div></td>
      <td class="num">${kc(r)}<small>${x.r.length} pol.</small></td><td class="num">${kc(c)}<small>${x.c.length} výd.</small></td>
      <td class="num"><b class="${r - c >= 0 ? "ob-ok" : "ob-bad"}">${kc(r - c)}</b></td>
      <td class="num">${r ? Math.round(c / r * 100) + " %" : c ? "jen náklady" : "–"}</td></tr>`;
  };
  box.innerHTML = `
    <div class="ob-top">
      <label>Rok <select id="pvYear"><option value="all"${year === "all" ? " selected" : ""}>všechny roky</option>${yl.map(y => `<option${y === year ? " selected" : ""}>${y}</option>`).join("")}</select></label>
      <label class="pv-chk"><input type="checkbox" id="pvAud"${opt.audit ? " checked" : ""}> obrat včetně auditů</label>
      <label class="pv-chk"><input type="checkbox" id="pvAll"${opt.allCost ? " checked" : ""}> všechny náklady (nejen skupina Školení)</label>
      <span class="ob-exp"><button type="button" class="btn-logout" id="pvGrp">⚙ Skupiny a klíčová slova</button><button type="button" class="btn-logout" id="pvXls">⬇ Excel</button></span>
    </div>
    <div id="pvGroups"></div>
    <div class="pv-search"><input id="pvQ" type="search" placeholder="🔍 Najít položku obratu nebo výdejku – zákazník, školení, číslo výdejky / faktury, částka…" value="${esc(q)}"></div>
    <div class="ob-hero pv-hero">
      <div><div class="ob-hl">Spárovaný obrat</div><div class="ob-hv">${kc(totR)}</div></div>
      <div><div class="ob-hl">Spárované náklady</div><div class="ob-hv">${kc(totC)}</div></div>
      <div class="ob-hs"><div class="ob-hl">Rozdíl · materiál z obratu</div><div class="ob-hv2">${kc(totR - totC)}</div><div class="ob-hp">${totR ? Math.round(totC / totR * 100) : 0} % obratu tvoří spotřeba</div></div>
    </div>
    <div class="st-leg pv-leg"><span><i style="background:${C_REV}"></i>Obrat</span><span><i style="background:${C_COST}"></i>Náklady</span><span class="pv-hint">Klikni na skupinu pro položky a ruční přiřazení.</span></div>
    <div class="ob-tw"><table class="res-table ob-table pv-table"><thead><tr><th>Skupina</th><th class="num">Obrat</th><th class="num">Náklady</th><th class="num">Rozdíl</th><th class="num">Náklady / obrat</th></tr></thead>
      <tbody>${paired.filter(x => x.r.length || x.c.length).map(x => line(x)).join("")}${line(un, "pv-un")}</tbody></table></div>
    ${paired.some(x => !x.r.length && !x.c.length) ? `<div class="pv-hint pv-empty">Bez položek v tomto výběru: ${paired.filter(x => !x.r.length && !x.c.length).map(x => esc(x.g.name)).join(", ")}</div>` : ""}
    <div id="pvDetail"></div>`;
  document.getElementById("pvYear").onchange = e => { year = e.target.value === "all" ? "all" : +e.target.value; draw(); };
  document.getElementById("pvAud").onchange = e => { opt.audit = e.target.checked; draw(); };
  document.getElementById("pvAll").onchange = e => { opt.allCost = e.target.checked; draw(); };
  document.getElementById("pvGrp").onclick = groupForm;
  document.getElementById("pvXls").onclick = exportXls;
  box.querySelectorAll(".pv-row").forEach(tr => {
    const go = () => { open = open === tr.dataset.g ? null : tr.dataset.g; draw(); if (open) document.getElementById("pvDetail").scrollIntoView({ behavior: "smooth", block: "start" }); };
    tr.onclick = go; tr.onkeydown = e => { if (e.key === "Enter") go(); };
  });
  const qi = document.getElementById("pvQ");
  let tmr; qi.oninput = () => { clearTimeout(tmr); tmr = setTimeout(() => { q = qi.value; open = null; box.querySelectorAll(".pv-open").forEach(r => r.classList.remove("pv-open")); showDetail(rs); }, 200); };
  showDetail(rs);
}
// ---------- hledání a ruční výběr položek ke spárování ----------
let pick = new Set(), extra = { rev: new Set(), cost: new Set() }, pickQ = null, srcKey = null, addQ = { rev: "", cost: "" };
const key = (kind, id) => kind + ":" + id;
const matchQ = (i, kind, t) => (kind === "rev" ? [i.customer, i.course, i.invoice_no, i.note, i.client] : [i.customer, i.action, i.doc_no, i.note])
  .some(v => String(v ?? "").toLocaleLowerCase("cs").includes(t)) || kc2(i.amount).replace(/\s/g, "").includes(t.replace(/\s/g, ""));
function searchSet() {
  const t = q.trim().toLocaleLowerCase("cs");
  if (pickQ !== q.trim()) {   // nové hledání = vše zaškrtnuté, ruční přidání se zapomenou
    pickQ = q.trim(); extra = { rev: new Set(), cost: new Set() }; addQ = { rev: "", cost: "" }; pick = null;
    if (srcKey) { const [k, id] = srcKey.split(":"); extra[k].add(id); }   // položka, ze které uživatel přišel
  }
  const r = rev.filter(i => inYear(i) && (matchQ(i, "rev", t) || extra.rev.has(i.id)));
  const c = cost.filter(i => inYear(i) && (matchQ(i, "cost", t) || extra.cost.has(i.id)));
  if (!pick) pick = new Set([...r.map(i => key("rev", i.id)), ...c.map(i => key("cost", i.id))]);
  return { search: true, r, c };
}
function showDetail(rs) {
  const el = document.getElementById("pvDetail"); if (!el) return;
  if (q.trim().length >= 2) detail(searchSet());
  else if (open) detail(rs.find(x => (x.g ? x.g.id : "_un") === open));
  else el.innerHTML = "";
}

function sel(i, kind) {
  const auto = autoGroup(i, kind);
  return `<select class="pv-sel" data-k="${kind}" data-id="${i.id}" title="Přiřazení ke skupině">
    <option value=""${!i.pair_group ? " selected" : ""}>automaticky${auto ? ` (${esc(auto.name)})` : " (nic)"}</option>
    ${groups.map(g => `<option value="${g.id}"${i.pair_group === g.id ? " selected" : ""}>${esc(g.name)}</option>`).join("")}
    <option value="none"${i.pair_group === "none" ? " selected" : ""}>nepárovat</option></select>`;
}
const stateTag = (i, kind) => { const g = groupOf(i, kind); return g ? `<span class="pv-tag">🔗 ${esc(g.name)}</span>` : `<span class="pv-tag off">${i.pair_group === "none" ? "nepárovat" : "nespárováno"}</span>`; };

function detail(x) {
  if (!x) return;
  const el = document.getElementById("pvDetail");
  const yr = i => year === "all" ? i.year + " · " : "";
  const r = [...x.r].sort((a, b) => a.year - b.year || a.month - b.month), c = [...x.c].sort((a, b) => a.year - b.year || a.month - b.month);
  const S = x.search;
  const chk = (i, kind) => `<input type="checkbox" class="pv-pick" data-k="${kind}" data-id="${i.id}"${pick.has(key(kind, i.id)) ? " checked" : ""} title="spárovat">`;
  const row = (i, kind) => {
    const src = srcKey === key(kind, i.id) ? " pv-src" : "", ex = S && extra[kind].has(i.id) && !matchQ(i, kind, q.trim().toLocaleLowerCase("cs")) ? ` <span class="pv-tag add">přidáno ručně</span>` : "";
    const info = kind === "rev" ? `${SVN[i.service]}${i.client ? " · " + esc(i.client) : ""}` : `${CTN[i.category]} · ${esc(i.doc_no || "")}`;
    const warn = S && (kind === "rev" ? !revOk(i) : !costOk(i)) ? `<div class="ob-note">nezapočítává se – ${kind === "rev" ? "zapni „včetně auditů“" : "zapni „všechny náklady“"}</div>` : "";
    return `<tr class="${src}">${S ? `<td class="pv-ck">${chk(i, kind)}</td>` : ""}<td>${yr(i)}${MONTHS[i.month - 1]}<div class="ob-note">${info}</div></td>
      <td>${esc(i.customer || "")}${ex}<div class="ob-note">${esc((kind === "rev" ? i.course : i.action) || "")}</div></td><td class="num">${kc2(i.amount)}</td>
      <td>${S ? stateTag(i, kind) : sel(i, kind)}${warn}</td></tr>`;
  };
  const col = (kind, list, label, color) => {
    const n = list.filter(i => pick.has(key(kind, i.id))).length;
    return `<div><h4><span class="st-sw" style="background:${color}"></span> ${label} · ${kc(sumOf(list))}
        ${S && list.length ? `<span class="pv-all">vybráno ${n} z ${list.length} · <a href="#" data-all="${kind}">vše</a> / <a href="#" data-none="${kind}">nic</a></span>` : ""}</h4>
      ${list.length ? `<div class="ob-tw"><table class="res-table ob-table"><tbody>${list.map(i => row(i, kind)).join("")}</tbody></table></div>` : `<div class="empty">${S ? (kind === "rev" ? "Žádná faktura neodpovídá – přidej ručně níže." : "Žádná výdejka neodpovídá – přidej ručně níže.") : kind === "rev" ? "Žádný obrat." : "Žádné náklady."}</div>`}
      ${S ? `<div class="pv-add"><input type="search" class="pv-addq" data-k="${kind}" value="${esc(addQ[kind])}" placeholder="➕ Přidat ručně ${kind === "rev" ? "fakturu z obratu" : "výdejku z nákladů"} – hledej zákazníka, školení, číslo…"><div class="pv-addl" id="pvAdd-${kind}"></div></div>` : ""}</div>`;
  };
  if (S && !r.length && !c.length && !addQ.rev && !addQ.cost) {
    el.innerHTML = `<div class="empty">Nic nenalezeno${year === "all" ? "" : ` v roce ${year} – zkus „všechny roky“`}.</div>`; return;
  }
  el.innerHTML = `
    <h3 class="ob-h3">${S ? `Výsledky hledání „${esc(q.trim())}“ <small class="pv-kw">${year === "all" ? "všechny roky" : "rok " + year} · zaškrtni, co spárovat; co odškrtneš, do skupiny nepůjde</small>` : x.g ? esc(x.g.name) : "Nespárované položky"}${!S && x.g ? ` <small class="pv-kw">klíčová slova: ${esc(x.g.keywords)}</small>` : ""}</h3>
    ${S ? bulkHtml(r, c) : ""}
    <div class="pv-cols">${col("rev", r, "Obrat", C_REV)}${col("cost", c, "Náklady", C_COST)}</div>`;
  if (S) {
    bindBulk(r, c);
    el.querySelectorAll(".pv-pick").forEach(b => b.onchange = () => { const k = key(b.dataset.k, b.dataset.id); b.checked ? pick.add(k) : pick.delete(k); detail(searchSet()); });
    el.querySelectorAll("[data-all],[data-none]").forEach(a => a.onclick = e => {
      e.preventDefault(); const kind = a.dataset.all || a.dataset.none, list = kind === "rev" ? r : c;
      list.forEach(i => a.dataset.all ? pick.add(key(kind, i.id)) : pick.delete(key(kind, i.id))); detail(searchSet());
    });
    el.querySelectorAll(".pv-addq").forEach(inp => { inp.oninput = () => { addQ[inp.dataset.k] = inp.value; addList(inp.dataset.k, r, c); }; addList(inp.dataset.k, r, c); });
  }
  el.querySelectorAll(".pv-sel").forEach(s => s.onchange = async () => {
    const tbl = s.dataset.k === "rev" ? "rev_items" : "cost_items", arr = s.dataset.k === "rev" ? rev : cost;
    const v = s.value || null; s.disabled = true;
    const { error } = await supabase.from(tbl).update({ pair_group: v }).eq("id", s.dataset.id);
    if (error) { alert("Uložení se nepovedlo: " + error.message); s.disabled = false; return; }
    arr.find(i => i.id === s.dataset.id).pair_group = v; draw();
  });
}
// seznam kandidátů k ručnímu přidání (z daného roku, které ještě nejsou ve výběru)
function addList(kind, r, c) {
  const box = document.getElementById("pvAdd-" + kind); if (!box) return;
  const t = addQ[kind].trim().toLocaleLowerCase("cs");
  if (!t) { box.innerHTML = ""; return; }
  const shown = new Set((kind === "rev" ? r : c).map(i => i.id));
  const all = (kind === "rev" ? rev : cost).filter(i => inYear(i) && !shown.has(i.id) && matchQ(i, kind, t)).sort((a, b) => b.year - a.year || a.month - b.month);
  box.innerHTML = all.length ? all.slice(0, 15).map(i => `<button type="button" class="pv-cand" data-id="${i.id}">
      <b>+</b> ${year === "all" ? i.year + " · " : ""}${MONTHS[i.month - 1]} · ${esc(i.customer || "")} <small>${esc((kind === "rev" ? i.course || SVN[i.service] : i.action || i.doc_no) || "")}</small> <span>${kc2(i.amount)} Kč</span> ${stateTag(i, kind)}</button>`).join("")
      + (all.length > 15 ? `<div class="pv-help">… a dalších ${all.length - 15}, upřesni hledání.</div>` : "")
    : `<div class="pv-help">Nic dalšího neodpovídá.</div>`;
  box.querySelectorAll(".pv-cand").forEach(b => b.onclick = () => { extra[kind].add(b.dataset.id); pick.add(key(kind, b.dataset.id)); addQ[kind] = ""; detail(searchSet()); });
}

// hromadné spárování vybraných položek
const cap = t => t.charAt(0).toLocaleUpperCase("cs") + t.slice(1);
let bulkSel = "__new", bulkName = null;
function bulkHtml(r, c) {
  const pr = r.filter(i => pick.has(key("rev", i.id))), pc = c.filter(i => pick.has(key("cost", i.id))), t = q.trim();
  const sug = [...new Set([...pr, ...pc].map(i => i.customer).filter(Boolean))];
  const name = bulkName ?? (sug.length === 1 ? sug[0] : cap(t));
  return `<form class="pv-bulk" id="pvBulk">
    <div class="pv-bulk-t">🔗 Spárovat ${pr.length + pc.length} vybraných položek (${pr.length} obrat · ${kc(sumOf(pr))}, ${pc.length} náklady · ${kc(sumOf(pc))}) do skupiny:</div>
    <div class="pv-bulk-r">
      <select id="pvBG"><option value="__new">+ nová skupina</option>${groups.map(g => `<option value="${g.id}"${bulkSel === g.id ? " selected" : ""}>${esc(g.name)}</option>`).join("")}</select>
      <input id="pvBN" value="${esc(name)}" placeholder="název nové skupiny"${bulkSel !== "__new" ? " hidden" : ""}>
      <button type="submit" class="btn-save"${pr.length + pc.length ? "" : " disabled"}>Spárovat</button>
    </div>
    <label class="pv-chk"><input type="checkbox" id="pvBK"> i nové položky se slovem „${esc(t)}“ zařazovat do této skupiny automaticky</label>
    <div class="ob-msg" id="pvBMsg"></div>
    <div class="pv-help">Odškrtnuté položky do skupiny nepůjdou (pokud by tam patřily automaticky, označí se jako „nepárovat“).</div>
  </form>`;
}
function bindBulk(r, c) {
  const f = document.getElementById("pvBulk"); if (!f) return;
  const gs = document.getElementById("pvBG"), nm = document.getElementById("pvBN");
  gs.onchange = () => { bulkSel = gs.value; nm.hidden = gs.value !== "__new"; };
  nm.oninput = () => { bulkName = nm.value; };
  f.onsubmit = async e => {
    e.preventDefault();
    const msg = document.getElementById("pvBMsg"), t = q.trim(), addKw = document.getElementById("pvBK").checked;
    f.querySelector("button").disabled = true; msg.textContent = "Ukládám…";
    try {
      let gid = gs.value;
      if (gid === "__new") {
        const name = nm.value.trim(); if (!name) throw new Error("zadej název nové skupiny");
        const res = await supabase.from("pair_groups").insert({ name, keywords: addKw ? t : "", sort: Math.max(0, ...groups.map(g => g.sort || 0)) + 1 }).select().single();
        if (res.error) throw res.error; groups.push(res.data); gid = res.data.id;
      } else if (addKw) {
        const g = groups.find(g => g.id === gid);
        if (!kws(g).some(k => norm(k) === norm(t))) {
          const keywords = [g.keywords, t].filter(Boolean).join(", ");
          const res = await supabase.from("pair_groups").update({ keywords }).eq("id", gid); if (res.error) throw res.error; g.keywords = keywords;
        }
      }
      for (const [kind, tbl, arr, list] of [["rev", "rev_items", rev, r], ["cost", "cost_items", cost, c]]) {
        const on = list.filter(i => pick.has(key(kind, i.id))).map(i => i.id);
        if (on.length) {
          const res = await supabase.from(tbl).update({ pair_group: gid }).in("id", on); if (res.error) throw res.error;
          arr.forEach(i => { if (on.includes(i.id)) i.pair_group = gid; });
        }
        // odškrtnuté, které by do skupiny spadly automaticky → nepárovat
        const off = list.filter(i => !pick.has(key(kind, i.id)) && groupOf(i, kind)?.id === gid).map(i => i.id);
        if (off.length) {
          const res = await supabase.from(tbl).update({ pair_group: "none" }).in("id", off); if (res.error) throw res.error;
          arr.forEach(i => { if (off.includes(i.id)) i.pair_group = "none"; });
        }
      }
      q = ""; pickQ = null; srcKey = null; extra = { rev: new Set(), cost: new Set() }; bulkSel = "__new"; bulkName = null; open = gid; draw();
      document.getElementById("pvDetail").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) { msg.textContent = "Spárování se nepovedlo: " + err.message; f.querySelector("button").disabled = false; }
  };
}

function groupForm() {
  const box = document.getElementById("pvGroups");
  if (box.innerHTML) { box.innerHTML = ""; return; }
  const row = g => `<div class="pv-grow" data-id="${g.id || ""}"><input class="pv-gn" value="${esc(g.name || "")}" placeholder="Název skupiny"><input class="pv-gk" value="${esc(g.keywords || "")}" placeholder="klíčová slova oddělená čárkou"><button type="button" class="btn-del pv-gdel" title="Smazat skupinu">✕</button></div>`;
  box.innerHTML = `<form class="ob-form" id="pvGF"><h3>Skupiny a klíčová slova</h3>
    <p class="pv-help">Položka patří do první skupiny shora, jejíž klíčové slovo najde v zákazníkovi, názvu školení / akce nebo poznámce. Krátká slova (do 3 písmen, např. ŠA, ČP, FCA) musí sedět celá, delší stačí jako začátek slova (rekvalifik → rekvalifikace, Rekvalifikační…). Ruční přiřazení u položky má vždy přednost.</p>
    <div id="pvGL">${groups.map(row).join("")}</div>
    <button type="button" class="btn-logout" id="pvGAdd">+ Přidat skupinu</button>
    <div class="ob-msg" id="pvGMsg"></div>
    <button type="submit" class="btn-save">Uložit skupiny</button><button type="button" class="btn-logout" id="pvGC">Zavřít</button></form>`;
  const bindDel = () => box.querySelectorAll(".pv-gdel").forEach(b => b.onclick = () => {
    const r = b.closest(".pv-grow"), n = r.querySelector(".pv-gn").value;
    if (r.dataset.id && !confirm(`Smazat skupinu „${n}“? Ručně přiřazené položky se vrátí na automatické přiřazení.`)) return;
    r.classList.add("pv-gone"); r.hidden = true;
  });
  bindDel();
  document.getElementById("pvGAdd").onclick = () => { document.getElementById("pvGL").insertAdjacentHTML("beforeend", row({})); bindDel(); };
  document.getElementById("pvGC").onclick = () => box.innerHTML = "";
  document.getElementById("pvGF").onsubmit = async e => {
    e.preventDefault();
    const msg = document.getElementById("pvGMsg"); msg.textContent = "Ukládám…";
    const rowsEl = [...box.querySelectorAll(".pv-grow")];
    try {
      let k = 0;
      for (const r of rowsEl) {
        const id = r.dataset.id, name = r.querySelector(".pv-gn").value.trim(), keywords = r.querySelector(".pv-gk").value.trim();
        if (r.classList.contains("pv-gone")) {
          if (id) {
            for (const t of ["rev_items", "cost_items"]) { const q = await supabase.from(t).update({ pair_group: null }).eq("pair_group", id); if (q.error) throw q.error; }
            const q = await supabase.from("pair_groups").delete().eq("id", id); if (q.error) throw q.error;
            rev.concat(cost).forEach(i => { if (i.pair_group === id) i.pair_group = null; });
          }
          continue;
        }
        if (!name) continue;
        k++;
        const q = id ? await supabase.from("pair_groups").update({ name, keywords, sort: k }).eq("id", id)
          : await supabase.from("pair_groups").insert({ name, keywords, sort: k });
        if (q.error) throw q.error;
      }
      const g = await supabase.from("pair_groups").select("*").order("sort"); if (g.error) throw g.error;
      groups = g.data; box.innerHTML = ""; draw();
    } catch (err) { msg.textContent = "Uložení se nepovedlo: " + err.message; }
  };
}

function exportXls() {
  const { T, H, B, P } = XS, rs = rows(), r2 = v => Math.round(v * 100) / 100;
  const yn = year === "all" ? "všechny roky" : year;
  const s1 = [[T(`Párování obratu a nákladů – ${yn}`)], [`Obrat ${opt.audit ? "včetně" : "bez"} auditů · náklady ${opt.allCost ? "všechny skupiny" : "jen Školení"}`], [],
    [H("Skupina"), H("Obrat"), H("Náklady"), H("Rozdíl"), H("Náklady / obrat"), H("Položek obratu"), H("Výdejek")],
    ...rs.map(x => { const r = sumOf(x.r), c = sumOf(x.c); return [x.g ? x.g.name : "Nespárováno", r2(r), r2(c), r2(r - c), P(r ? c / r : null), x.r.length, x.c.length]; })];
  const pr = rs.filter(x => x.g), tr = sumOf(pr.flatMap(x => x.r)), tc = sumOf(pr.flatMap(x => x.c));
  s1.push([B("Spárováno celkem"), B(r2(tr)), B(r2(tc)), B(r2(tr - tc)), P(tr ? tc / tr : null), "", ""]);
  const s2 = [[T("Položky podle skupin")], [], [H("Skupina"), H("Druh"), H("Rok"), H("Měsíc"), H("Služba / skupina nákladů"), H("Zákazník"), H("Školení / akce"), H("Doklad"), H("Částka"), H("Přiřazení")]];
  rs.forEach(x => {
    const gn = x.g ? x.g.name : "Nespárováno";
    x.r.forEach(i => s2.push([gn, "obrat", i.year, MONTHS[i.month - 1], SVN[i.service] + (i.client ? " · " + i.client : ""), i.customer || "", i.course || "", i.invoice_no || "", Number(i.amount), i.pair_group ? "ručně" : "automaticky"]));
    x.c.forEach(i => s2.push([gn, "náklady", i.year, MONTHS[i.month - 1], CTN[i.category], i.customer || "", i.action || "", i.doc_no || "", Number(i.amount), i.pair_group ? "ručně" : "automaticky"]));
  });
  writeBook([["Souhrn", s1, [24, 15, 15, 15, 15, 14, 10], 0], ["Položky", s2, [20, 9, 7, 10, 22, 30, 30, 16, 13, 12], 3]], `Parovani_104_${year === "all" ? "vse" : year}.xlsx`);
}
