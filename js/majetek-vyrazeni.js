// Majetek – vyřazení: výběr položek, důvod, navrhovatel, komise → protokol v PDF a přesun do vyřazeného majetku
import { supabase } from "./supabase.js?v=20261209b";
import { printHtml } from "./obrat-out.js?v=20261204e";

const BUCKET = "asset-photos";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const czDate = iso => { if (!iso) return "—"; const d = new Date(String(iso).slice(0, 10) + "T00:00:00"); return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const pol = n => `${n} ${n === 1 ? "položka" : n > 1 && n < 5 ? "položky" : "položek"}`;

export const REASONS = [
  { id: "nefunkcni", name: "Nefunkční / poškozené" },
  { id: "odprodej", name: "Odprodej majetku" },
  { id: "neprodavame", name: "Již neprodáváme" },
];
const RN = Object.fromEntries(REASONS.map(r => [r.id, r.name]));
const PROPOSERS = ["Kirchner Michal", "Trachta Karel"];

// ---------- Formulář ----------
export function openDisposalForm(panel, { sec, rows: all, onDone, mode = "vyrazeno" }) {
  const navrh = mode === "navrh";
  const rows = all.filter(r => !r.proposal_id); // položky, které už jsou v návrhu, nejde vybrat znovu
  if (!rows.length) { panel.innerHTML = `<div class="empty">V sekci není žádný majetek, který by šel ${navrh ? "navrhnout k vyřazení" : "vyřadit"}.</div>`; return; }
  const picked = new Set();
  panel.innerHTML = `<div class="res-card mj-form mj-disp">
    <h3 class="ob-h3">${navrh ? "Návrh na vyřazení" : "Odebrat z majetku"} – ${esc(sec.name)}</h3>
    ${navrh ? `<p class="f-note">Po uložení položky v seznamu zůstanou s označením „Návrh na vyřazení“. Vyřadí se až po vašem ručním schválení návrhu.</p>` : ""}
    <h4 class="sk-h4">1. Vyberte vybavení k vyřazení</h4>
    <input type="search" id="dQ" class="mj-search" placeholder="Hledat inv. číslo nebo popis…">
    <div class="mj-pick" id="dList"></div>
    <div class="f-note" id="dCnt"></div>
    <h4 class="sk-h4">2. Důvod vyřazení</h4>
    <div class="sk-purp">${REASONS.map((r, i) => `<label class="sk-chip"><input type="radio" name="dReason" value="${r.id}"${i ? "" : " checked"}> ${r.name}</label>`).join("")}</div>
    <label class="sk-detail">Doplňující popis<textarea id="dNote" rows="3" placeholder="Např. v čem je poškození, komu se prodává…"></textarea></label>
    <div class="sk-grid">
      <label>${navrh ? "Datum návrhu" : "Datum vyřazení"}<input type="date" id="dDate" value="${today()}"></label>
      <label>Navrhuje<select id="dProp">${PROPOSERS.map(p => `<option>${p}</option>`).join("")}<option value="@other">Jiné…</option></select></label>
      <label id="dPropOL" hidden>Jméno navrhovatele<input id="dPropO"></label>
    </div>
    <div class="sk-purp"><b>Fotky v PDF:</b>
      <label class="sk-chip"><input type="radio" name="dPh" value="1" checked> S fotkami</label>
      <label class="sk-chip"><input type="radio" name="dPh" value="0"> Bez fotek</label></div>
    <label class="sk-detail">Členové vyřazovací komise<textarea id="dCom" rows="3" placeholder="Jména členů komise, každé na nový řádek"></textarea></label>
    <div class="auth-msg" id="dMsg"></div>
    <button type="button" class="btn-save" id="dSave">${navrh ? "Uložit návrh a vytvořit PDF" : "Vyřadit a vytvořit protokol (PDF)"}</button> <button type="button" class="btn-logout" id="dCancel">Zrušit</button>
  </div>`;
  panel.scrollIntoView({ block: "start", behavior: "smooth" });
  const $ = id => document.getElementById(id);
  const drawList = () => {
    const q = norm($("dQ").value);
    const list = rows.filter(r => picked.has(r.id) || !q || norm(r.inv_no + " " + r.description + " " + (r.serial || "")).includes(q));
    $("dList").innerHTML = list.length ? list.map(r => `<label class="mj-pick-row${picked.has(r.id) ? " on" : ""}"><input type="checkbox" value="${r.id}"${picked.has(r.id) ? " checked" : ""}>
      ${r.photo_thumb ? `<img src="${esc(r.photo_thumb)}" alt="">` : `<span class="mj-noimg">bez fotky</span>`}
      <span><b>${esc(r.inv_no)}</b> · ${esc(r.description)}${r.serial ? `<small> · výr. č. ${esc(r.serial)}</small>` : ""}</span></label>`).join("") : `<div class="muted">Nic nenalezeno.</div>`;
    $("dList").querySelectorAll("input").forEach(c => c.onchange = () => { c.checked ? picked.add(c.value) : picked.delete(c.value); c.parentElement.classList.toggle("on", c.checked); cnt(); });
    cnt();
  };
  const cnt = () => { $("dCnt").innerHTML = picked.size ? `Vybráno k vyřazení: <b>${pol(picked.size)}</b>` : "Zatím nic nevybráno."; };
  $("dQ").oninput = drawList;
  drawList();
  $("dProp").onchange = e => { $("dPropOL").hidden = e.target.value !== "@other"; };
  $("dCancel").onclick = () => { panel.innerHTML = ""; };
  $("dSave").onclick = async () => {
    const proposer = $("dProp").value === "@other" ? $("dPropO").value.trim() : $("dProp").value;
    const errs = [];
    if (!picked.size) errs.push("vyberte aspoň jednu položku");
    if (!proposer) errs.push("vyplňte, kdo vyřazení navrhuje");
    if (!$("dDate").value) errs.push("vyplňte datum");
    if (errs.length) { $("dMsg").textContent = "Nelze uložit: " + errs.join("; ") + "."; return; }
    const its = rows.filter(r => picked.has(r.id));
    if (!confirm(navrh ? `Uložit návrh na vyřazení (${pol(its.length)})?\n\nPoložky zůstanou v majetku s označením „Návrh na vyřazení“, dokud návrh neschválíte.`
      : `Vyřadit ${pol(its.length)} z majetku „${sec.name}“?\n\nPoložky zmizí ze seznamu majetku a přesunou se do „Vyřazený majetek“, kde zůstane i protokol.`)) return;
    const btn = $("dSave"); btn.disabled = true; btn.textContent = "Ukládám…";
    try {
      const d = await (navrh ? saveProposal : saveDisposal)(sec, {
        disposal_date: $("dDate").value, reason: panel.querySelector("[name=dReason]:checked").value,
        note: $("dNote").value.trim() || null, proposer, with_photos: panel.querySelector("[name=dPh]:checked").value === "1", committee: $("dCom").value.trim() || null,
        items: its.map(r => ({ id: r.id, inv_no: r.inv_no, description: r.description, serial: r.serial, location: r.location, photo_path: r.photo_path, photo_thumb: r.photo_thumb })),
      });
      await printDisposal(d, sec);
      panel.innerHTML = "";
      onDone(d);
    } catch (e) { $("dMsg").textContent = "Uložení se nepodařilo: " + e.message; btn.disabled = false; btn.textContent = navrh ? "Uložit návrh a vytvořit PDF" : "Vyřadit a vytvořit protokol (PDF)"; }
  };
}

// Čísla: protokol o vyřazení V/ROK/001, návrh na vyřazení N/ROK/001
async function nextNo(col, prefix, y) {
  const { data: ex, error } = await supabase.from("asset_disposals").select(col).like(col, `${prefix}/${y}/%`);
  if (error) throw error;
  return `${prefix}/${y}/${String(Math.max(0, ...ex.map(r => +String(r[col]).split("/")[2] || 0)) + 1).padStart(3, "0")}`;
}
async function withNo(col, prefix, y, fn) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const no = await nextNo(col, prefix, y);
    const { data, error } = await fn(no);
    if (error) { if (error.code === "23505") continue; throw error; }
    return data;
  }
  throw new Error("nepodařilo se přidělit číslo, zkuste to znovu");
}
async function saveDisposal(sec, head) {
  const d = await withNo("number", "V", head.disposal_date.slice(0, 4), number => supabase.from("asset_disposals").insert({ ...head, section: sec.id, number, status: "vyrazeno", approved_at: new Date().toISOString() }).select().single());
  const { error: e2 } = await supabase.from("assets").update({ disposed_at: new Date().toISOString(), disposal_id: d.id }).in("id", head.items.map(i => i.id));
  if (e2) { await supabase.from("asset_disposals").delete().eq("id", d.id); throw e2; }
  return d;
}
async function saveProposal(sec, head) {
  const d = await withNo("proposal_number", "N", head.disposal_date.slice(0, 4), no => supabase.from("asset_disposals").insert({ ...head, section: sec.id, proposal_number: no, proposed_on: head.disposal_date, status: "navrh" }).select().single());
  const { error: e2 } = await supabase.from("assets").update({ proposal_id: d.id }).in("id", head.items.map(i => i.id));
  if (e2) { await supabase.from("asset_disposals").delete().eq("id", d.id); throw e2; }
  return d;
}
// Schválení návrhu → vyřazovací protokol, položky zmizí z majetku
export async function approveProposal(d) {
  const date = today();
  const upd = await withNo("number", "V", date.slice(0, 4), number => supabase.from("asset_disposals").update({ number, status: "vyrazeno", disposal_date: date, approved_at: new Date().toISOString() }).eq("id", d.id).select().single());
  const { error } = await supabase.from("assets").update({ disposed_at: new Date().toISOString(), disposal_id: d.id, proposal_id: null }).in("id", d.items.map(i => i.id));
  if (error) throw error;
  return upd;
}
export async function cancelProposal(d) {
  const { error } = await supabase.from("assets").update({ proposal_id: null }).eq("proposal_id", d.id);
  if (error) throw error;
  const { error: e2 } = await supabase.from("asset_disposals").delete().eq("id", d.id);
  if (e2) throw e2;
}

// ---------- Protokol (PDF přes tisk) ----------
// Fotky se před tiskem načtou do stránky, aby v PDF nechyběly.
async function photoData(path, thumb) {
  if (!path) return thumb || null;
  try {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
    const blob = await (await fetch(data.signedUrl)).blob();
    return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = () => r(thumb || null); f.readAsDataURL(blob); });
  } catch { return thumb || null; }
}
// withPhotos: true/false = volba při stažení, jinak podle volby uložené u protokolu
export async function printDisposal(d, sec, withPhotos) {
  const isN = d.status === "navrh";
  const ph = withPhotos ?? (d.with_photos !== false);
  const imgs = ph ? await Promise.all(d.items.map(i => photoData(i.photo_path, i.photo_thumb))) : [];
  await Promise.all(imgs.filter(Boolean).map(src => { const im = new Image(); im.src = src; return im.decode().catch(() => {}); }));
  const members = String(d.committee || "").split(/\n|,|;/).map(s => s.trim()).filter(Boolean);
  const sig = (label, name) => `<div class="pd-sig"><div class="pv-line"></div><div class="pd-sn"><b>${esc(name || "")}</b>${label ? ` <span>(${label})</span>` : ""}</div></div>`;
  printHtml(`
    <div class="px-head"><img src="assets/interaction-logo.png" alt=""><div><h1>${isN ? "Návrh na vyřazení majetku" : "Protokol o vyřazení majetku"}</h1><p>INTERACTION s.r.o. · ${esc(sec.name)}</p></div><div class="pv-no">č. ${esc(isN ? d.proposal_number : d.number)}</div></div>
    <table class="pv-info">
      <tr><th>${isN ? "Datum návrhu" : "Datum vyřazení"}</th><td>${czDate(isN ? d.proposed_on : d.disposal_date)}</td><th>Navrhuje</th><td>${esc(d.proposer)}</td></tr>
      ${!isN && d.proposal_number ? `<tr><th>Na základě návrhu</th><td colspan="3">${esc(d.proposal_number)} ze dne ${czDate(d.proposed_on)}</td></tr>` : ""}
      <tr><th>Důvod vyřazení</th><td colspan="3">${esc(RN[d.reason] || d.reason)}</td></tr>
      ${d.note ? `<tr><th>Doplňující popis</th><td colspan="3" class="pd-note">${esc(d.note).replace(/\n/g, "<br>")}</td></tr>` : ""}
    </table>
    <h2 class="px-h2">${isN ? "Vybavení navržené k vyřazení" : "Vyřazované vybavení"} (${pol(d.items.length)})</h2>
    <table class="px-table pd-items"><thead><tr><th style="width:24px">#</th>${ph ? `<th style="width:110px">Obrázek</th>` : ""}<th>Inv. číslo</th><th>Popis</th><th>Výrobní číslo</th></tr></thead><tbody>
    ${d.items.map((it, k) => `<tr><td>${k + 1}</td>${ph ? `<td>${imgs[k] ? `<img class="pd-img" src="${imgs[k]}" alt="">` : `<span class="pd-noimg">bez fotky</span>`}</td>` : ""}
      <td><b>${esc(it.inv_no)}</b></td><td>${esc(it.description)}</td><td>${esc(it.serial || "—")}</td></tr>`).join("")}
    </tbody></table>
    <h2 class="px-h2">Podpisy</h2>
    <div class="pd-sigs">${sig("navrhovatel", d.proposer)}${(members.length ? members : ["", "", ""]).map(m => sig("člen komise", m)).join("")}</div>`,
    isN ? `Navrh_na_vyrazeni_${d.proposal_number.replace(/\//g, "-")}` : `Protokol_vyrazeni_${d.number.replace(/\//g, "-")}`);
}

// ---------- Seznam vyřazení ----------
export function disposalsHtml(all) {
  const list = all.filter(d => d.status !== "navrh");
  if (!list.length) return `<div class="empty">V této sekci zatím nebylo nic vyřazeno.</div>`;
  return `<div class="mj-wrap"><table class="res-table mj-dtable"><thead><tr><th>Protokol</th><th>Datum</th><th>Důvod</th><th>Navrhuje</th><th>Vybavení</th><th></th></tr></thead><tbody>
  ${list.map(d => `<tr><td><b>${esc(d.number)}</b></td><td>${czDate(d.disposal_date)}</td><td>${esc(RN[d.reason] || d.reason)}${d.note ? `<br><small class="muted">${esc(d.note)}</small>` : ""}</td>
    <td>${esc(d.proposer)}</td><td>${d.items.map(i => i.restored_at
      ? `<div class="mj-restored">${esc(i.inv_no)} · ${esc(i.description)} <small>– vráceno do majetku ${czDate(i.restored_at)}</small></div>`
      : `<div class="mj-ditem">${esc(i.inv_no)} · ${esc(i.description)} <button type="button" class="mj-restore" data-restore="${d.id}" data-item="${i.id}" title="Vrátit tuto položku zpět do majetku">↩ Vrátit</button></div>`).join("")}</td>
    <td class="sk-act"><button type="button" class="btn-logout" data-dpdf="${d.id}" data-ph="1">PDF s fotkami</button><button type="button" class="btn-logout" data-dpdf="${d.id}" data-ph="0">PDF bez fotek</button>${d.items.filter(i => !i.restored_at).length > 1 ? `<button type="button" class="btn-logout" data-restore="${d.id}">↩ Vrátit vše</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
}

export function proposalsHtml(all) {
  const list = all.filter(d => d.status === "navrh");
  if (!list.length) return `<div class="empty">Žádný návrh na vyřazení nečeká na schválení.</div>`;
  return `<div class="mj-wrap"><table class="res-table mj-dtable"><thead><tr><th>Návrh</th><th>Datum</th><th>Důvod</th><th>Navrhuje</th><th>Vybavení</th><th></th></tr></thead><tbody>
  ${list.map(d => `<tr><td><b>${esc(d.proposal_number)}</b></td><td>${czDate(d.proposed_on)}</td><td>${esc(RN[d.reason] || d.reason)}${d.note ? `<br><small class="muted">${esc(d.note)}</small>` : ""}</td>
    <td>${esc(d.proposer)}</td><td>${d.items.map(i => `<div>${esc(i.inv_no)} · ${esc(i.description)}</div>`).join("")}</td>
    <td class="sk-act"><button type="button" class="btn-logout" data-dpdf="${d.id}" data-ph="1">PDF s fotkami</button><button type="button" class="btn-logout" data-dpdf="${d.id}" data-ph="0">PDF bez fotek</button><button type="button" class="btn-save" data-approve="${d.id}">✓ Schválit a vyřadit</button><button type="button" class="btn-del" data-cancelp="${d.id}">Zrušit návrh</button></td></tr>`).join("")}</tbody></table></div>`;
}

// Vrácení z vyřazení zpět do majetku (protokol zůstává v historii, u položky se zapíše datum vrácení)
export async function restoreItems(d, itemIds) {
  const ids = itemIds.filter(id => d.items.some(i => i.id === id && !i.restored_at));
  if (!ids.length) return d;
  const { error } = await supabase.from("assets").update({ disposed_at: null, disposal_id: null, updated_at: new Date().toISOString() }).in("id", ids);
  if (error) throw error;
  const now = new Date().toISOString();
  const items = d.items.map(i => ids.includes(i.id) ? { ...i, restored_at: now } : i);
  const { data, error: e2 } = await supabase.from("asset_disposals").update({ items }).eq("id", d.id).select().single();
  if (e2) throw e2;
  return data;
}
