// Sklad 93 – měsíční sjetiny stavu skladu z XLS (vidí admin a uživatelé s povoleným přístupem)
import { supabase } from "./supabase.js?v=20261209b";
import { readFirstSheet } from "./xlsx-read.js?v=20261123b";
import { loadIssues, pendingMap, renderIssueForm, issuesListHtml, printIssue, deleteIssue, resolveWithSnapshot } from "./sklad93-vydejka.js?v=20261211b";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const monthName = p => { const [y, m] = String(p).split("-"); return `${MONTHS[+m - 1]} ${y}`; };
const qtyF = v => Number(v || 0).toLocaleString("cs-CZ", { maximumFractionDigits: 3 });
const norm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const pol = n => `${n} ${n === 1 ? "položka" : n < 5 ? "položky" : "položek"}`;
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

// Sloupce ve sjetině (hledají se podle názvu v záhlaví, ne podle pozice)
const COLS = {
  code: ["cislo"], name: ["popis"], qty: ["zasoby"], unit: ["zakladni merna jednotka"],
};

let snaps = [], cur = null, items = [], issues = [], profile = null, view = "stock", filt = { q: "", only: "stock", sort: "code" };

export async function renderSklad93(app, prof) {
  profile = prof;
  document.title = "Sklad 93 | INTERACTION";
  app.innerHTML = `
    <section class="brand-page wide-page ob-page sk-page">
      <a class="back" href="#">← Zpět na úvod</a>
      <div class="brand-head brand-head-plain"><div><h2>Sklad 93</h2>
        <p>Stav skladu podle měsíčních sjetin z XLS. Vidí jen administrátor a uživatelé s povoleným přístupem.</p></div></div>
      <div class="res-card sk-import">
        <h3 class="ob-h3">Nahrát novou sjetinu</h3>
        <div class="ob-top">
          <label>Měsíc sjetiny <input type="month" id="skMonth" value="${thisMonth()}"></label>
          <label class="btn-save sk-file">📄 Vybrat soubor .xlsx<input type="file" id="skFile" accept=".xlsx" hidden></label>
        </div>
        <div id="skImportOut"></div>
      </div>
      <div class="sk-tabs" id="skTabs">
        <button type="button" data-view="stock">Stav skladu</button>
        <button type="button" data-view="issues">Výdejky</button>
        <button type="button" class="btn-save sk-new" id="skNew">+ Nová výdejka</button>
      </div>
      <div id="skBox"><div class="empty">Načítám…</div></div>
    </section>`;
  document.getElementById("skFile").onchange = e => handleFile(e.target.files[0]);
  document.querySelectorAll("#skTabs [data-view]").forEach(b => b.onclick = () => { view = b.dataset.view; if (view === "stock" && cur?.id !== snaps[0]?.id && snaps.length) { cur = snaps[0]; loadItems(); } else draw(); });
  document.getElementById("skNew").onclick = openForm;
  await loadSnaps();
}

async function loadSnaps(pick) {
  const box = document.getElementById("skBox");
  const { data, error } = await supabase.from("sklad93_snapshots").select("*").order("period", { ascending: false });
  if (error) { box.innerHTML = `<div class="empty">Chyba načtení: ${esc(error.message)}</div>`; return; }
  snaps = data;
  try { issues = await loadIssues(); } catch (e) { issues = []; }
  if (!snaps.length) { cur = null; draw(); return; }
  cur = snaps.find(s => s.id === pick) || snaps.find(s => s.id === cur?.id) || snaps[0];
  await loadItems();
}

async function loadItems() {
  const box = document.getElementById("skBox");
  box.innerHTML = `<div class="empty">Načítám položky…</div>`;
  items = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("sklad93_items").select("*").eq("snapshot_id", cur.id).order("code").range(from, from + 999);
    if (error) { box.innerHTML = `<div class="empty">Chyba načtení: ${esc(error.message)}</div>`; return; }
    items.push(...data);
    if (data.length < 1000) break;
  }
  draw();
}

function draw() {
  const box = document.getElementById("skBox"); if (!box) return;
  document.querySelectorAll("#skTabs [data-view]").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  if (view === "issues") return drawIssues(box);
  if (!snaps.length || !cur) { box.innerHTML = `<div class="empty">Zatím není nahraná žádná sjetina. Nahrajte první soubor .xlsx výše.</div>`; return; }
  const pm = cur.id === snaps[0].id ? pendingMap(issues) : new Map();
  const pendCodes = items.filter(i => pm.has(i.code)).length;
  const inStock = items.filter(i => Number(i.qty) > 0);
  const neg = items.filter(i => Number(i.qty) < 0);
  box.innerHTML = `
    <div class="ob-top">
      <label>Sjetina <select id="skSnap">${snaps.map(s => `<option value="${s.id}"${s.id === cur.id ? " selected" : ""}>${monthName(s.period)}${s === snaps[0] ? " (nejnovější)" : ""}</option>`).join("")}</select></label>
      <span class="muted">soubor ${esc(cur.file_name || "—")} · nahráno ${new Date(cur.imported_at).toLocaleDateString("cs-CZ")}</span>
      <button type="button" class="btn-del" id="skDel">Smazat tuto sjetinu</button>
    </div>
    <div class="ob-hero sk-hero">
      <div><div class="ob-hl">Položek skladem</div><div class="ob-hv">${inStock.length}</div><div class="ob-hp">z ${items.length} řádků ve sjetině</div></div>
      ${pendCodes ? `<div><div class="ob-hl">Ve výdejkách</div><div class="ob-hv">${pendCodes}</div><div class="ob-hp">položek čeká na potvrzení novou sjetinou</div></div>` : ""}
      ${neg.length ? `<div><div class="ob-hl">Záporný stav</div><div class="ob-hv c-exp">${neg.length}</div><div class="ob-hp">položky k prověření</div></div>` : ""}
    </div>
    <div class="ob-top sk-filters">
      <input id="skQ" type="search" placeholder="Hledat číslo zboží nebo název…" value="${esc(filt.q)}">
      <label>Zobrazit <select id="skOnly">
        <option value="stock"${filt.only === "stock" ? " selected" : ""}>jen položky skladem</option>
        <option value="all"${filt.only === "all" ? " selected" : ""}>všechny řádky</option>
        <option value="zero"${filt.only === "zero" ? " selected" : ""}>jen nulové a záporné</option></select></label>
      <label>Řadit <select id="skSort">
        <option value="code"${filt.sort === "code" ? " selected" : ""}>podle čísla</option>
        <option value="name"${filt.sort === "name" ? " selected" : ""}>podle názvu</option>
        <option value="qty"${filt.sort === "qty" ? " selected" : ""}>podle zásoby (nejvyšší)</option></select></label>
    </div>
    <div id="skList"></div>`;
  document.getElementById("skSnap").onchange = e => { cur = snaps.find(s => s.id === e.target.value); loadItems(); };
  document.getElementById("skQ").oninput = e => { filt.q = e.target.value; drawList(); };
  document.getElementById("skOnly").onchange = e => { filt.only = e.target.value; drawList(); };
  document.getElementById("skSort").onchange = e => { filt.sort = e.target.value; drawList(); };
  document.getElementById("skDel").onclick = async () => {
    if (!confirm(`Smazat sjetinu za ${monthName(cur.period)}?\n\nSmaže se jen tento měsíc (${items.length} řádků). Ostatní sjetiny zůstanou.`)) return;
    const { error } = await supabase.from("sklad93_snapshots").delete().eq("id", cur.id);
    if (error) return alert("Smazání se nepodařilo: " + error.message);
    cur = null; loadSnaps();
  };
  drawList();
}

function drawList() {
  const el = document.getElementById("skList"); if (!el) return;
  const q = norm(filt.q);
  const pm = cur.id === snaps[0].id ? pendingMap(issues) : new Map(), showP = pm.size > 0;
  const psum = code => (pm.get(code) || []).reduce((t, x) => t + x.qty, 0);
  let rows = items.filter(i => filt.only === "all" ? true : filt.only === "stock" ? Number(i.qty) > 0 : Number(i.qty) <= 0);
  if (q) rows = rows.filter(i => norm(i.code + " " + i.name).includes(q));
  const cmp = { code: (a, b) => a.code.localeCompare(b.code, "cs", { numeric: true }), name: (a, b) => (a.name || "").localeCompare(b.name || "", "cs"),
    qty: (a, b) => Number(b.qty) - Number(a.qty) }[filt.sort];
  rows.sort(cmp);
  el.innerHTML = !rows.length ? `<div class="empty">Žádné položky neodpovídají filtru.</div>` : `
    <div class="table-wrap"><table class="res-table sk-table">
      <thead><tr><th>Číslo zboží</th><th>Název</th><th class="num">Zásoba</th>${showP ? `<th>Ve výdejce</th><th class="num">Zbývá</th>` : ""}</tr></thead>
      <tbody>${rows.map(i => `<tr class="${Number(i.qty) < 0 ? "sk-neg" : Number(i.qty) === 0 ? "sk-zero" : ""}">
        <td class="sk-code">${esc(i.code)}</td><td>${esc(i.name)}</td>
        <td class="num"><b>${qtyF(i.qty)}</b></td>${showP ? (pm.has(i.code) ? `<td class="sk-inis">${pm.get(i.code).map(x => `<span class="sk-badge sk-b-wait">−${qtyF(x.qty)} · ${esc(x.number)}</span>`).join(" ")}</td><td class="num"><b>${qtyF(Number(i.qty) - psum(i.code))}</b></td>` : `<td></td><td class="num">${qtyF(i.qty)}</td>`) : ""}</tr>`).join("")}
      </tbody>
      <tfoot><tr><td colspan="${showP ? 5 : 3}">Zobrazeno ${rows.length} položek</td></tr></tfoot>
    </table></div>`;
}

// ---------- Import sjetiny ----------
export function parseSjetina(rows) {
  const hi = rows.findIndex(r => r && r.some(c => norm(c) === "cislo") && r.some(c => norm(c) === "popis") && r.some(c => norm(c) === "zasoby"));
  if (hi < 0) throw new Error("v souboru jsem nenašel záhlaví se sloupci „Číslo“, „Popis“ a „Zásoby“.");
  const head = rows[hi].map(norm);
  const idx = Object.fromEntries(Object.entries(COLS).map(([k, names]) => [k, head.findIndex(h => names.includes(h))]));
  const g = (r, k) => idx[k] < 0 ? null : r[idx[k]];
  const out = [], dup = [];
  const seen = new Map();
  for (const r of rows.slice(hi + 1)) {
    if (!r) continue;
    const code = String(g(r, "code") ?? "").trim();
    if (!code) continue;
    const qty = Number(String(g(r, "qty") ?? 0).replace(",", "."));
    const it = { code, name: String(g(r, "name") ?? "").trim(), qty: isNaN(qty) ? 0 : qty, unit: String(g(r, "unit") ?? "").trim() };
    if (seen.has(code)) { dup.push(code); seen.get(code).qty += it.qty; continue; } // stejné číslo 2× → sečíst
    seen.set(code, it); out.push(it);
  }
  if (!out.length) throw new Error("v souboru nejsou žádné položky.");
  return { items: out, dup };
}

async function handleFile(file) {
  const out = document.getElementById("skImportOut");
  if (!file) return;
  const month = document.getElementById("skMonth").value;
  if (!month) { out.innerHTML = `<p class="c-exp">Nejdřív vyberte měsíc sjetiny.</p>`; return; }
  out.innerHTML = "Čtu soubor…";
  let parsed;
  try { parsed = parseSjetina(await readFirstSheet(file)); }
  catch (e) { out.innerHTML = `<p class="c-exp">Soubor nelze načíst: ${esc(e.message)}</p>`; document.getElementById("skFile").value = ""; return; }
  const period = month + "-01";
  const exists = snaps.find(s => s.period === period);
  const inStock = parsed.items.filter(i => i.qty > 0).length;
  out.innerHTML = `
    <p><b>${esc(file.name)}</b> → sjetina za <b>${monthName(period)}</b>: ${parsed.items.length} řádků, z toho ${inStock} položek skladem.
    ${parsed.dup.length ? `<br><span class="c-soon">Některá čísla jsou v souboru vícekrát (${esc(parsed.dup.slice(0, 5).join(", "))}${parsed.dup.length > 5 ? "…" : ""}) – množství jsem sečetl.</span>` : ""}
    ${exists ? `<br><b class="c-exp">Sjetina za ${monthName(period)} už je uložená – uložením ji nahradíte.</b>` : ""}</p>
    <button type="button" class="btn-save" id="skSave">${exists ? "Nahradit sjetinu" : "Uložit sjetinu"}</button>
    <button type="button" class="btn-logout" id="skCancel">Zrušit</button>`;
  document.getElementById("skCancel").onclick = () => { out.innerHTML = ""; document.getElementById("skFile").value = ""; };
  document.getElementById("skSave").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "Ukládám…";
    try {
      if (exists) { const { error } = await supabase.from("sklad93_snapshots").delete().eq("id", exists.id); if (error) throw error; }
      const { data: snap, error } = await supabase.from("sklad93_snapshots").insert({ period, file_name: file.name, item_count: parsed.items.length }).select().single();
      if (error) throw error;
      for (let i = 0; i < parsed.items.length; i += 500) {
        const { error: e2 } = await supabase.from("sklad93_items").insert(parsed.items.slice(i, i + 500).map(it => ({ ...it, snapshot_id: snap.id })));
        if (e2) { await supabase.from("sklad93_snapshots").delete().eq("id", snap.id); throw e2; }
      }
      const all = [...snaps.filter(s => s.id !== exists?.id), snap];
      let rs = null;
      try { rs = await resolveWithSnapshot(snap, all); } catch (e2) { rs = { err: e2.message }; }
      out.innerHTML = `<p class="ob-ok">✓ Sjetina za ${monthName(period)} uložena (${parsed.items.length} řádků).</p>
        ${rs?.err ? `<p class="c-exp">Kontrola výdejek se nepodařila: ${esc(rs.err)}</p>`
          : rs?.resolved || rs?.pending ? `<p>Výdejky: ${rs.resolved ? `potvrzeno sjetinou <b class="ob-ok">${pol(rs.resolved)}</b> (označení „ve výdejce“ zmizelo)` : "sjetina zatím nepotvrdila žádnou položku"}${rs.pending ? ` · dál čeká <b class="c-soon">${pol(rs.pending)}</b> – v nové sjetině ještě není odečteno celé množství z výdejky` : ""}.</p>` : ""}`;
      document.getElementById("skFile").value = "";
      view = "stock"; cur = null;
      await loadSnaps(snap.id);
    } catch (err) { out.innerHTML = `<p class="c-exp">Uložení se nepodařilo: ${esc(err.message)}</p>`; }
  };
}

// ---------- Výdejky ----------
function openForm() {
  const box = document.getElementById("skBox");
  if (!snaps.length) { alert("Nejdřív nahrajte sjetinu skladu – výdejka z ní vychází."); return; }
  view = "form";
  document.querySelectorAll("#skTabs [data-view]").forEach(b => b.classList.remove("active"));
  const go = async () => {
    if (cur.id !== snaps[0].id) { cur = snaps[0]; await loadItems(); }
    renderIssueForm(box, { profile, items, snap: snaps[0], issues,
      onDone: async () => { view = "issues"; issues = await loadIssues(); draw(); },
      onCancel: () => { view = "stock"; draw(); } });
  };
  go();
}

function drawIssues(box) {
  const pend = issues.filter(is => is.items.some(i => !i.resolved_at)).length;
  box.innerHTML = `<p class="f-note">${issues.length} ${issues.length === 1 ? "výdejka" : issues.length > 1 && issues.length < 5 ? "výdejky" : "výdejek"}${pend ? ` · <b class="c-soon">${pend} čeká na potvrzení novou sjetinou</b>` : ""}. Výdejku lze smazat jen do doby, než ji potvrdí sjetina – materiál se pak vrátí do „k dispozici“.</p>
    ${issuesListHtml(issues, snaps)}`;
  box.querySelectorAll("[data-pdf]").forEach(b => b.onclick = () => printIssue(issues.find(i => i.id === b.dataset.pdf)));
  box.querySelectorAll("[data-delis]").forEach(b => b.onclick = async () => {
    const is = issues.find(i => i.id === b.dataset.delis);
    if (!confirm(`Smazat výdejku ${is.number}?\n\nMateriál z ní se vrátí do stavu „k dispozici“. Číslo výdejky se už znovu nepoužije, pokud nejde o poslední výdejku roku.`)) return;
    try { await deleteIssue(is.id); issues = await loadIssues(); draw(); } catch (e) { alert("Smazání se nepodařilo: " + e.message); }
  });
}
