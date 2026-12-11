// Sklad 93 – výdejky: tvorba, PDF, seznam a odečtení podle nové sjetiny
import { supabase } from "./supabase.js?v=20261209b";
import { printHtml } from "./obrat-out.js?v=20261204e";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const qtyF = v => Number(v || 0).toLocaleString("cs-CZ", { maximumFractionDigits: 3 });
const czDate = iso => { if (!iso) return "—"; const d = new Date(String(iso).slice(0, 10) + "T00:00:00"); return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const norm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const monthName = p => { const [y, m] = String(p).split("-"); return `${MONTHS[+m - 1]} ${y}`; };
const EPS = 1e-9;

export const PURPOSES = [
  { id: "skoleni", name: "Školení", detail: "Název školení" },
  { id: "predvadecka", name: "Předváděčka", detail: "Název zákazníka" },
  { id: "testovani", name: "Testování", detail: "Účel testování" },
  { id: "interni", name: "Interní spotřeba", detail: "Účel interní spotřeby" },
];
const PV = Object.fromEntries(PURPOSES.map(p => [p.id, p]));

// ---------- Načítání ----------
export async function loadIssues() {
  const { data, error } = await supabase.from("sklad93_issues").select("*, items:sklad93_issue_items(*)").order("issue_date", { ascending: false }).order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}
// Položky čekající na odečtení sjetinou: kód → [{ number, qty }]
export function pendingMap(issues) {
  const m = new Map();
  for (const is of issues) for (const it of is.items) if (!it.resolved_at) {
    if (!m.has(it.code)) m.set(it.code, []);
    m.get(it.code).push({ number: is.number, qty: Number(it.qty) });
  }
  return m;
}
const pendingSum = (pm, code) => (pm.get(code) || []).reduce((t, x) => t + x.qty, 0);

// ---------- Formulář nové výdejky ----------
export async function renderIssueForm(box, { profile, items, snap, issues, onDone, onCancel }) {
  let people = [];
  try { const { data } = await supabase.rpc("sklad93_people"); people = (data || []).map(r => r.full_name); } catch (e) { /* jména nejsou nutná */ }
  const me = profile.full_name || "";
  if (me && !people.includes(me)) people.unshift(me);
  const pm = pendingMap(issues);
  const avail = new Map(items.map(i => [i.code, Number(i.qty) - pendingSum(pm, i.code)]));
  const f = { date: today(), who: me || people[0] || "", whoOther: "", purpose: "skoleni", detail: "", receiver: "", sign: "rucni", lines: [] };

  box.innerHTML = `
    <div class="res-card sk-form">
      <h3 class="ob-h3">Nová výdejka ze skladu 93</h3>
      <p class="f-note">Vychází ze sjetiny za ${monthName(snap.period)}. Po vytvoření se materiál v aplikaci hned odečte s označením „ve výdejce“; definitivně ho potvrdí až nová sjetina.</p>
      <div class="sk-grid">
        <label>Datum výdejky<input type="date" id="vDate" value="${f.date}"></label>
        <label>Výdejku tvoří<select id="vWho">${people.map(p => `<option${p === f.who ? " selected" : ""}>${esc(p)}</option>`).join("")}<option value="@other">Jiné jméno…</option></select></label>
        <label id="vWhoOtherL" hidden>Jméno a příjmení<input id="vWhoOther" placeholder="Kdo výdejku tvoří"></label>
        <label>Převzal (nepovinné)<input id="vRecv" placeholder="Jméno a příjmení"></label>
      </div>
      <div class="sk-purp">${PURPOSES.map(p => `<label class="sk-chip"><input type="radio" name="vPurp" value="${p.id}"${p.id === f.purpose ? " checked" : ""}> ${p.name}</label>`).join("")}</div>
      <label class="sk-detail"><span id="vDetailL">${PV[f.purpose].detail}</span><input id="vDetail" required></label>
      <div class="sk-purp"><b>Podpis na výdejce:</b>
        <label class="sk-chip"><input type="radio" name="vSign" value="rucni" checked> Místo pro ruční podpis</label>
        <label class="sk-chip"><input type="radio" name="vSign" value="digitalni"> Digitálně podepsáno</label></div>
      <h4 class="sk-h4">Položky</h4>
      <div class="sk-pick"><input type="search" id="vSearch" placeholder="Vyhledat podle čísla zboží nebo názvu…" autocomplete="off"><div id="vHits" class="sk-hits"></div></div>
      <div class="sk-pick"><select id="vList"></select></div>
      <div id="vLines"></div>
      <div class="auth-msg" id="vMsg"></div>
      <button type="button" class="btn-save" id="vSave">Vytvořit výdejku a stáhnout PDF</button>
      <button type="button" class="btn-logout" id="vCancel">Zrušit</button>
    </div>`;
  const $ = id => document.getElementById(id);
  $("vWho").onchange = e => { $("vWhoOtherL").hidden = e.target.value !== "@other"; };
  box.querySelectorAll("[name=vPurp]").forEach(r => r.onchange = () => { f.purpose = r.value; $("vDetailL").textContent = PV[r.value].detail; });
  $("vCancel").onclick = onCancel;

  const addLine = code => {
    const i = items.find(x => x.code === code); if (!i || f.lines.some(l => l.code === code)) return;
    f.lines.push({ code: i.code, name: i.name, unit: i.unit || "KS", qty: avail.get(i.code) >= 1 ? 1 : avail.get(i.code) });
    drawLines();
  };
  // rolovací seznam všeho zboží skladem (podle názvu)
  const drawList = () => {
    const opts = items.filter(i => avail.get(i.code) > EPS && !f.lines.some(l => l.code === i.code)).sort((a, b) => (a.name || "").localeCompare(b.name || "", "cs"));
    $("vList").innerHTML = `<option value="">— nebo vyberte ze seznamu zboží skladem (${opts.length}) —</option>` +
      opts.map(i => `<option value="${esc(i.code)}">${esc(i.name)} · ${esc(i.code)} · k dispozici ${qtyF(avail.get(i.code))} ${esc(i.unit)}</option>`).join("");
  };
  const drawLines = () => {
    drawList();
    $("vLines").innerHTML = !f.lines.length ? `<div class="empty">Zatím žádné položky – vyhledejte je výše.</div>` : `
      <div class="table-wrap"><table class="res-table sk-table"><thead><tr><th>Číslo zboží</th><th>Název</th><th class="num">K dispozici</th><th class="num">Vydat</th><th></th></tr></thead><tbody>
      ${f.lines.map((l, k) => `<tr><td class="sk-code">${esc(l.code)}</td><td>${esc(l.name)}</td><td class="num">${qtyF(avail.get(l.code))} ${esc(l.unit)}</td>
        <td class="num"><input type="number" class="sk-qty" data-k="${k}" min="0" step="any" value="${l.qty}"></td>
        <td><button type="button" class="btn-del" data-rm="${k}">Odebrat</button></td></tr>`).join("")}</tbody></table></div>`;
    $("vLines").querySelectorAll(".sk-qty").forEach(inp => inp.oninput = () => { f.lines[+inp.dataset.k].qty = inp.value; });
    $("vLines").querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { f.lines.splice(+b.dataset.rm, 1); drawLines(); });
  };
  drawLines();
  $("vList").onchange = e => { if (e.target.value) addLine(e.target.value); };
  const search = $("vSearch"), hits = $("vHits");
  search.oninput = () => {
    const q = norm(search.value);
    if (!q) { hits.innerHTML = ""; return; }
    const res = items.filter(i => avail.get(i.code) > EPS && !f.lines.some(l => l.code === i.code) && norm(i.code + " " + i.name).includes(q)).slice(0, 12);
    hits.innerHTML = res.length ? res.map(i => `<button type="button" data-add="${esc(i.code)}"><span class="sk-code">${esc(i.code)}</span> ${esc(i.name)} <small>(k dispozici ${qtyF(avail.get(i.code))} ${esc(i.unit)})</small></button>`).join("")
      : `<div class="muted">Nic nenalezeno (nebo položka není skladem).</div>`;
    hits.querySelectorAll("[data-add]").forEach(b => b.onclick = () => {
      const i = items.find(x => x.code === b.dataset.add);
      addLine(i.code); search.value = ""; hits.innerHTML = ""; search.focus();
    });
  };

  $("vSave").onclick = async () => {
    const msg = $("vMsg");
    f.date = $("vDate").value; f.detail = $("vDetail").value.trim(); f.receiver = $("vRecv").value.trim();
    f.sign = box.querySelector("[name=vSign]:checked").value;
    const who = $("vWho").value === "@other" ? $("vWhoOther").value.trim() : $("vWho").value;
    const errs = [];
    if (!f.date) errs.push("vyplňte datum");
    if (!who) errs.push("vyplňte, kdo výdejku tvoří");
    if (!f.detail) errs.push(`vyplňte pole „${PV[f.purpose].detail}“`);
    if (!f.lines.length) errs.push("přidejte aspoň jednu položku");
    for (const l of f.lines) {
      const q = Number(String(l.qty).replace(",", "."));
      if (!(q > 0)) errs.push(`u položky ${l.code} zadejte množství větší než 0`);
      else if (q > avail.get(l.code) + EPS) errs.push(`položky ${l.code} je k dispozici jen ${qtyF(avail.get(l.code))}`);
    }
    if (errs.length) { msg.textContent = "Nelze uložit: " + errs.join("; ") + "."; return; }
    const btn = $("vSave"); btn.disabled = true; btn.textContent = "Ukládám…"; msg.textContent = "";
    try {
      const issue = await saveIssue({ issue_date: f.date, created_by_name: who, purpose: f.purpose, purpose_detail: f.detail, receiver_name: f.receiver || null, sign_mode: f.sign, base_snapshot_id: snap.id },
        f.lines.map(l => ({ code: l.code, name: l.name, unit: l.unit, qty: Number(String(l.qty).replace(",", ".")) })));
      printIssue(issue);
      onDone(issue);
    } catch (e) { msg.textContent = "Uložení se nepodařilo: " + e.message; btn.disabled = false; btn.textContent = "Vytvořit výdejku a stáhnout PDF"; }
  };
}

// Číslo výdejky: 93/ROK/001 (řada podle roku data výdejky)
async function saveIssue(head, lines) {
  const y = head.issue_date.slice(0, 4);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: ex, error: e0 } = await supabase.from("sklad93_issues").select("number").like("number", `93/${y}/%`);
    if (e0) throw e0;
    const n = Math.max(0, ...ex.map(r => +r.number.split("/")[2] || 0)) + 1;
    const number = `93/${y}/${String(n).padStart(3, "0")}`;
    const { data: is, error } = await supabase.from("sklad93_issues").insert({ ...head, number }).select().single();
    if (error) { if (error.code === "23505") continue; throw error; } // číslo mezitím použil někdo jiný → zkusit další
    const { data: its, error: e2 } = await supabase.from("sklad93_issue_items").insert(lines.map(l => ({ ...l, issue_id: is.id }))).select();
    if (e2) { await supabase.from("sklad93_issues").delete().eq("id", is.id); throw e2; }
    return { ...is, items: its };
  }
  throw new Error("nepodařilo se přidělit číslo výdejky, zkuste to znovu");
}

// ---------- PDF výdejky ----------
export function printIssue(is) {
  const p = PV[is.purpose];
  const stamp = name => `<div class="pv-stamp"><b>Digitálně podepsáno dne ${czDate(is.issue_date)}</b><br>${esc(name)}</div>`;
  const sigBox = (label, name) => `<div class="pv-sig"><div class="pv-sl">${label}</div>
    ${is.sign_mode === "digitalni" && name ? stamp(name) : `<div class="pv-line"></div>`}
    ${is.sign_mode === "digitalni" && name ? "" : `<div class="pv-sn">${esc(name || "")}</div>`}</div>`;
  printHtml(`
    <div class="px-head"><img src="assets/interaction-logo.png" alt=""><div><h1>Výdejka ze skladu 93</h1><p>INTERACTION s.r.o.</p></div><div class="pv-no">č. ${esc(is.number)}</div></div>
    <table class="pv-info">
      <tr><th>Datum výdejky</th><td>${czDate(is.issue_date)}</td><th>Výdejku vystavil</th><td>${esc(is.created_by_name)}</td></tr>
      <tr><th>Účel</th><td>${esc(p.name)}</td><th>${esc(p.detail)}</th><td>${esc(is.purpose_detail)}</td></tr>
      ${is.receiver_name ? `<tr><th>Převzal</th><td colspan="3">${esc(is.receiver_name)}</td></tr>` : ""}
    </table>
    <table class="px-table pv-items"><thead><tr><th style="width:28px">#</th><th>Číslo zboží</th><th>Název</th><th style="text-align:right">Množství</th><th>MJ</th></tr></thead><tbody>
    ${is.items.map((it, k) => `<tr><td>${k + 1}</td><td>${esc(it.code)}</td><td>${esc(it.name)}</td><td style="text-align:right">${qtyF(it.qty)}</td><td>${esc(it.unit || "")}</td></tr>`).join("")}
    </tbody></table>
    <p class="pv-cnt">Celkem ${is.items.length} ${is.items.length === 1 ? "položka" : is.items.length < 5 ? "položky" : "položek"}.</p>
    <div class="pv-sigs">${sigBox("Vydal", is.created_by_name)}${sigBox("Převzal", is.receiver_name)}</div>`,
    `Vydejka_${is.number.replace(/\//g, "-")}`);
}

// ---------- Seznam výdejek ----------
export function issuesListHtml(issues, snaps) {
  if (!issues.length) return `<div class="empty">Zatím nebyla vytvořena žádná výdejka.</div>`;
  const sn = new Map(snaps.map(s => [s.id, s]));
  return `<div class="table-wrap"><table class="res-table sk-table"><thead><tr><th>Číslo</th><th>Datum</th><th>Účel</th><th>Vystavil</th><th>Položky</th><th>Stav</th><th></th></tr></thead><tbody>
  ${issues.map(is => {
    const pend = is.items.filter(i => !i.resolved_at).length;
    const res = is.items.find(i => i.resolved_snapshot_id && sn.get(i.resolved_snapshot_id));
    return `<tr><td class="sk-code"><b>${esc(is.number)}</b></td><td>${czDate(is.issue_date)}</td>
      <td>${esc(PV[is.purpose].name)}<br><small class="muted">${esc(is.purpose_detail)}</small></td><td>${esc(is.created_by_name)}</td>
      <td>${is.items.map(i => `<div class="${i.resolved_at ? "sk-done" : "sk-wait"}">${qtyF(i.qty)} ${esc(i.unit || "")} · ${esc(i.name)}</div>`).join("")}</td>
      <td>${pend ? `<span class="sk-badge sk-b-wait">čeká na sjetinu${pend < is.items.length ? ` (${pend} z ${is.items.length})` : ""}</span>` : `<span class="sk-badge sk-b-ok">odečteno${res ? " sjetinou " + monthName(sn.get(res.resolved_snapshot_id).period) : ""}</span>`}</td>
      <td class="sk-act"><button type="button" class="btn-logout" data-pdf="${is.id}">PDF</button>${pend === is.items.length ? `<button type="button" class="btn-del" data-delis="${is.id}">Smazat</button>` : ""}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

export async function deleteIssue(id) {
  const { error } = await supabase.from("sklad93_issues").delete().eq("id", id);
  if (error) throw error;
}

// ---------- Odečtení podle nové sjetiny ----------
// Po nahrání nejnovější sjetiny: u každého zboží se porovná předchozí a nová sjetina.
// Pokud zásoba klesla aspoň o množství z výdejky, označení „ve výdejce“ zmizí (výdejky se berou od nejstarší).
export async function resolveWithSnapshot(snap, snaps) {
  if (snaps.some(s => s.period > snap.period)) return { resolved: 0, pending: 0, skipped: "starší měsíc" };
  const prev = snaps.filter(s => s.period < snap.period).sort((a, b) => b.period.localeCompare(a.period))[0];
  const issues = await loadIssues();
  const sp = new Map(snaps.map(s => [s.id, s.period]));
  const pend = [];
  for (const is of issues) for (const it of is.items) if (!it.resolved_at) {
    const bp = sp.get(is.base_snapshot_id);
    if (!bp || bp < snap.period) pend.push({ ...it, issue_date: is.issue_date, created_at: is.created_at });
  }
  if (!pend.length || !prev) return { resolved: 0, pending: pend.length };
  const codes = [...new Set(pend.map(p => p.code))];
  const qmap = async sid => {
    const m = new Map();
    for (let i = 0; i < codes.length; i += 200) {
      const { data, error } = await supabase.from("sklad93_items").select("code,qty").eq("snapshot_id", sid).in("code", codes.slice(i, i + 200));
      if (error) throw error;
      data.forEach(r => m.set(r.code, Number(r.qty)));
    }
    return m;
  };
  const [pq, nq] = await Promise.all([qmap(prev.id), qmap(snap.id)]);
  const done = [];
  for (const code of codes) {
    let drop = (pq.get(code) ?? 0) - (nq.get(code) ?? 0);
    const list = pend.filter(p => p.code === code).sort((a, b) => a.issue_date.localeCompare(b.issue_date) || a.created_at.localeCompare(b.created_at));
    for (const it of list) { if (drop + EPS >= Number(it.qty)) { done.push(it.id); drop -= Number(it.qty); } else break; }
  }
  if (done.length) {
    const { error } = await supabase.from("sklad93_issue_items").update({ resolved_at: new Date().toISOString(), resolved_snapshot_id: snap.id }).in("id", done);
    if (error) throw error;
  }
  return { resolved: done.length, pending: pend.length - done.length };
}
