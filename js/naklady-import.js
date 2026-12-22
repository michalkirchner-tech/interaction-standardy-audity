// Import spotřeby z xlsx od účtárny (kontingenční tabulka: Středisko Kód | Kód lokace | Číslo dokladu | Akce Kód | Částka nákladů).
// Výdejky se stejným číslem z více lokací se sloučí, majetek se přeskočí, už uložené výdejky se přeskočí.
import { supabase } from "./supabase.js?v=20261209b";
import { readFirstSheet } from "./xlsx-read.js?v=20261123b";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const kc2 = v => Number(v).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const txt = v => String(v ?? "").trim();
const r2 = v => Math.round(v * 100) / 100;

// Rozebere řádky listu na výdejky. Vrací { docs, majetek, otherCenter, total }
export function parseSpotreba(rows) {
  const hi = rows.findIndex(r => r.some(v => /číslo\s*dokladu/i.test(txt(v))));
  if (hi < 0) throw new Error("v souboru jsem nenašel sloupec „Číslo dokladu“.");
  const H = rows[hi].map(txt), find = re => H.findIndex(h => re.test(h));
  const cDoc = find(/číslo\s*dokladu/i), cLoc = find(/lokace/i), cAkce = find(/akce/i), cAmt = find(/částka/i), cSt = find(/středisko|tředisko/i);
  if (cAmt < 0) throw new Error("v souboru jsem nenašel sloupec s částkou.");
  let loc = "", st = "";
  const map = new Map(), majetek = [], otherCenter = [];
  let total = 0;
  for (const r of rows.slice(hi + 1)) {
    const l = cLoc >= 0 ? txt(r[cLoc]) : "", s = cSt >= 0 ? txt(r[cSt]) : "";
    if (l && !/celkem/i.test(l)) loc = l;
    if (s && !/celkem/i.test(s)) st = s;
    const doc = txt(r[cDoc]), amt = r[cAmt];
    if (!doc || typeof amt !== "number") continue;
    const val = -amt; // účtárna vede náklady se znaménkem mínus
    const rowText = r.map(txt).join(" ");
    if (/majetek/i.test(rowText)) { majetek.push({ doc, amount: val, text: r.map(txt).filter((v, k) => v && k !== cDoc && k !== cAmt && k !== cLoc && k !== cSt).join(" ") }); continue; }
    if (st && st !== "104") { otherCenter.push({ doc, amount: val, st }); continue; }
    total += val;
    const x = map.get(doc) || { doc, amount: 0, akce: "", parts: [] };
    x.amount += val; x.parts.push([loc, val]);
    const a = cAkce >= 0 ? txt(r[cAkce]) : "";
    if (a && !x.akce) x.akce = /^rekval/i.test(a) ? "Rekvalifikace" : a;
    map.set(doc, x);
  }
  const docs = [...map.values()].map(x => ({
    ...x, amount: r2(x.amount),
    note: "import z účtárny (" + (x.parts.length > 1 ? x.parts.map(([l, v]) => `lokace ${l}: ${kc2(r2(v))}`).join(" · ") : `lokace ${x.parts[0][0] || "?"}`) + ")",
    category: x.akce ? "skoleni" : "ostatni",
  }));
  return { docs, majetek, otherCenter, total: r2(total) };
}

// Otevře import v daném boxu. items = už uložené náklady, cats = skupiny, onDone(nové záznamy, rok)
export function openImport(box, items, cats, defYear, onDone) {
  const now = new Date();
  const pm = now.getMonth() === 0 ? 12 : now.getMonth(), py = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  box.innerHTML = `<div class="ob-form nk-imp"><h3>Import spotřeby z účtárny (xlsx)</h3>
    <p class="muted" style="margin:0 0 10px">Vyber soubor od účtárny. Majetek se vynechá, výdejky už uložené v aplikaci se přeskočí. Před uložením uvidíš náhled.</p>
    <div class="ob-grid">
      <label>Soubor (.xlsx)<input type="file" id="niFile" accept=".xlsx"></label>
      <label>Měsíc spotřeby<select id="niMonth">${MONTHS.map((m, k) => `<option value="${k + 1}"${k + 1 === pm ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label>Rok<input id="niYear" type="number" value="${py}"></label>
    </div>
    <div class="ob-msg" id="niMsg"></div><div id="niPrev"></div>
    <button type="button" class="btn-logout" id="niCancel">Zavřít</button></div>`;
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  const $ = id => document.getElementById(id);
  $("niCancel").onclick = () => box.innerHTML = "";
  let res = null;
  $("niFile").onchange = async e => {
    const f = e.target.files[0]; $("niPrev").innerHTML = ""; $("niMsg").textContent = ""; res = null;
    if (!f) return;
    if (/\.xls$/i.test(f.name)) { $("niMsg").textContent = "Starý formát .xls neumím přečíst – otevři ho v Excelu a ulož jako .xlsx."; return; }
    try { res = parseSpotreba(await readFirstSheet(f)); } catch (err) { $("niMsg").textContent = "Soubor se nepodařilo načíst: " + err.message; return; }
    if (!res.docs.length && !res.majetek.length) { $("niMsg").textContent = "V souboru jsem nenašel žádné výdejky."; return; }
    preview();
  };
  function preview() {
    const known = new Set(items.map(i => i.doc_no).filter(Boolean));
    const fresh = res.docs.filter(d => !known.has(d.doc)), dup = res.docs.filter(d => known.has(d.doc));
    const sumF = r2(fresh.reduce((t, d) => t + d.amount, 0));
    $("niPrev").innerHTML = `
      <div class="nk-imp-sum">
        <span><b>${fresh.length}</b> nových výdejek · <b>${kc2(sumF)} Kč</b></span>
        ${dup.length ? `<span>${dup.length} už uložených – přeskočí se</span>` : ""}
        ${res.majetek.length ? `<span>${res.majetek.length}× majetek – vynechá se (${kc2(res.majetek.reduce((t, d) => t + d.amount, 0))} Kč)</span>` : ""}
        ${res.otherCenter.length ? `<span>${res.otherCenter.length}× jiné středisko – vynechá se</span>` : ""}
        <span>Součet za středisko 104 bez majetku v souboru: ${kc2(res.total)} Kč</span>
      </div>
      ${fresh.length ? `<div class="ob-tablewrap"><table class="ob-table"><thead><tr><th>Číslo výdejky</th><th>Název akce</th><th>Skupina</th><th>Poznámka</th><th class="num">Částka</th></tr></thead><tbody>
        ${fresh.map((d, k) => `<tr><td>${esc(d.doc)}</td><td>${esc(d.akce || "")}${d.akce ? "" : `<span class="muted">doplníš v editaci</span>`}</td>
          <td><select data-ni="${k}">${cats.map(c => `<option value="${c.id}"${c.id === d.category ? " selected" : ""}>${c.name}</option>`).join("")}</select></td>
          <td><small>${esc(d.note)}</small></td><td class="num">${kc2(d.amount)}</td></tr>`).join("")}
      </tbody></table></div>` : ""}
      ${dup.length ? `<details style="margin:8px 0"><summary>Už uložené výdejky (${dup.length})</summary><small>${dup.map(d => esc(d.doc) + " – " + kc2(d.amount) + " Kč").join("<br>")}</small></details>` : ""}
      ${res.majetek.length ? `<details style="margin:8px 0"><summary>Vynechaný majetek (${res.majetek.length})</summary><small>${res.majetek.map(d => esc(d.doc) + " – " + esc(d.text) + " – " + kc2(d.amount) + " Kč").join("<br>")}</small></details>` : ""}
      ${fresh.length ? `<button type="button" class="btn-save" id="niSave">Uložit ${fresh.length} výdejek</button>` : `<p class="muted">Není co uložit – všechny výdejky už v aplikaci jsou.</p>`}`;
    document.querySelectorAll("[data-ni]").forEach(s => s.onchange = () => fresh[+s.dataset.ni].category = s.value);
    if (!fresh.length) return;
    $("niSave").onclick = async () => {
      const y = +$("niYear").value, m = +$("niMonth").value;
      if (!y || y < 2000) { $("niMsg").textContent = "Zadej rok."; return; }
      if (!confirm(`Uložit ${fresh.length} výdejek za ${MONTHS[m - 1]} ${y} v celkové částce ${kc2(sumF)} Kč?`)) return;
      $("niSave").disabled = true;
      const now = new Date().toISOString();
      const recs = fresh.map(d => ({ year: y, month: m, category: d.category, customer: null, action: d.akce || null, doc_no: d.doc, amount: d.amount, note: d.note, kind: "vydejka", paid: false, other_center: null, updated_at: now }));
      const { data, error } = await supabase.from("cost_items").insert(recs).select();
      if (error) { $("niMsg").textContent = "Uložení se nepovedlo: " + error.message; $("niSave").disabled = false; return; }
      box.innerHTML = "";
      onDone(data, y);
      alert(`Uloženo ${data.length} výdejek za ${MONTHS[m - 1]} ${y} (${kc2(sumF)} Kč).`);
    };
  }
}
