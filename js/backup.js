// Zálohy dat – jen pro administrátora
import { supabase } from "./supabase.js?v=20261209b";
import { downloadPhotoBackup } from "./backup-photos.js?v=20261222a";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const BRAND = { arval: "Arval", stellantis: "Stellantis", mitsubishi: "Mitsubishi", hyundai: "Hyundai" };
const ACTION = { INSERT: "Nový záznam", UPDATE: "Úprava", DELETE: "Smazání" };
const REMIND_DAYS = 30;
const fmt = iso => { const d = new Date(iso); return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const fmtD = iso => { if (!iso) return "—"; const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : "")); return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`; };
const daysSince = iso => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);

// Oblasti dat v záloze (pořadí tabulek = pořadí obnovy kvůli vazbám)
const AREAS = [
  { id: "kpi", name: "KPI", tables: [["kpi_partners", "id"], ["kpi_targets", "key"], ["kpi_branches", "id"], ["kpi_painters", "id"], ["kpi_entries", "id"], ["kpi_requests", "id"]] },
  { id: "skoleni", name: "Školení", tables: [["training_courses", "id"], ["training_dealers", "id"], ["training_sites", "id"], ["training_people", "id"], ["training_records", "person_id,course_id"]] },
  { id: "stredisko", name: "Středisko 104 (obrat, náklady, plány, párování)", tables: [["rev_years", "year,service"], ["rev_items", "id"], ["cost_plans", "year"], ["cost_items", "id"], ["cost_lines", "entry_no"], ["pair_groups", "id"]] },
  { id: "sklad93", name: "Sklad 93 (sjetiny a výdejky)", tables: [["sklad93_snapshots", "id"], ["sklad93_items", "id"], ["sklad93_issues", "id"], ["sklad93_issue_items", "id"]] },
  { id: "majetek", name: "Majetek (bez fotek)", tables: [["asset_disposals", "id"], ["assets", "id"], ["asset_loans", "id"]] },
  { id: "inactive", name: "Neaktivní zákazníci", tables: [["inactive_customers", "brand,cust_key"]], insertOnly: true },
  { id: "historie", name: "Historie změn auditů (jen pro informaci)", tables: [["audits_history", "id"]], noRestore: true, noRestoreText: "Historie změn je jen záznam o tom, kdo kdy co v auditu změnil. Slouží jako archiv, proto se z této zálohy neobnovuje." },
  { id: "users", name: "Uživatelé (profily – jen pro informaci)", tables: [["profiles", "id"]], noRestore: true },
];
const TNAME = { kpi_partners: "partneři", kpi_targets: "cíle", kpi_branches: "pobočky", kpi_painters: "lakýrníci", kpi_entries: "zápisy", kpi_requests: "odkazy / žádosti",
  training_courses: "kurzy", training_dealers: "dealeři", training_sites: "pobočky Stellantis", training_people: "lidé", training_records: "absolvovaná školení",
  rev_years: "roční obrat a plány", rev_items: "položky obratu", cost_plans: "plány spotřeby", cost_items: "výdejky nákladů", cost_lines: "položky výdejek nákladů", pair_groups: "skupiny párování",
  assets: "položky majetku", asset_disposals: "protokoly o vyřazení", asset_loans: "půjčovna", sklad93_snapshots: "sjetiny skladu", sklad93_items: "položky sjetin", sklad93_issues: "výdejky skladu 93", sklad93_issue_items: "položky výdejek",
  inactive_customers: "neaktivní zákazníci", audits_history: "historie změn auditů", profiles: "profily uživatelů" };
const pkOf = (row, pk) => pk.split(",").map(k => String(row[k])).join("|");

async function loadTable(t, pk) {
  const out = [], ord = pk.split(",")[0];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(t).select("*").order(ord).range(from, from + 999);
    if (error) throw new Error(`${t}: ${error.message}`);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

export async function lastBackup() {
  const { data, error } = await supabase.from("backup_log").select("created_at,audits_count,counts").order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return data[0] || null;
}

// Upozornění na úvodní stránce pro admina
export async function backupReminderHtml() {
  try {
    const last = await lastBackup();
    if (last && daysSince(last.created_at) < REMIND_DAYS) return "";
    const txt = last ? `Poslední záloha dat byla stažena před ${daysSince(last.created_at)} dny.` : "Záloha dat zatím nebyla stažena.";
    return `<div class="backup-remind"><span>💾 ${txt} Doporučujeme stáhnout zálohu alespoň jednou za měsíc.</span><a href="#zalohy">Přejít na zálohy</a></div>`;
  } catch { return ""; }
}

async function loadAll() {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("audits").select("*").order("created_at").range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

async function downloadBackup(btn, refresh) {
  btn.disabled = true; btn.textContent = "Připravuji zálohu…";
  try {
    const audits = (await loadAll()).map(({ next_audit_date, ...r }) => r);
    const tables = {}, counts = { audits: audits.length };
    for (const a of AREAS) for (const [t, pk] of a.tables) {
      btn.textContent = `Načítám ${TNAME[t]}…`;
      tables[t] = await loadTable(t, pk); counts[t] = tables[t].length;
    }
    const now = new Date();
    const payload = { app: "interaction-standardy-audity", format: 2, created_at: now.toISOString(), count: audits.length, counts, audits, tables };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `zaloha_standardy_audity_${now.toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 3000);
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from("backup_log").insert({ audits_count: audits.length, counts, created_by: user.id });
    if (error) throw error;
    await refresh();
  } catch (e) { alert("Zálohu se nepodařilo vytvořit: " + e.message); }
  finally { btn.disabled = false; btn.textContent = "Stáhnout zálohu"; }
}

async function readBackupFile(file) {
  let obj;
  try { obj = JSON.parse(await file.text()); } catch { throw new Error("Soubor není platná záloha (nejde přečíst jako JSON)."); }
  if (obj?.app !== "interaction-standardy-audity" || !Array.isArray(obj.audits)) throw new Error("Soubor není záloha z aplikace Standardy a audity.");
  const bad = obj.audits.filter(r => !r.id || !r.brand || !r.partner || !r.audit_date);
  if (bad.length) throw new Error(`Záloha obsahuje ${bad.length} neúplných záznamů – obnovu nelze provést.`);
  return obj;
}

export async function renderBackups(app) {
  document.title = "Zálohy dat | INTERACTION";
  app.innerHTML = `
    <section class="brand-page wide-page">
      <a class="back" href="#">← Zpět na úvodní stránku</a>
      <div class="brand-head"><div class="bk-icon">💾</div><div><h2>Zálohy dat</h2><p>Stažení zálohy všech dat aplikace (audity, KPI, školení, Středisko 104, Sklad 93, majetek, neaktivní zákazníci), záloha fotek, obnova ze zálohy a historie změn auditů. Tuto stránku vidí jen administrátor.</p></div></div>
      <div class="bk-grid">
        <div class="res-card">
          <h3>1. Stáhnout zálohu</h3>
          <p>Stáhne do jednoho souboru <b>všechna data</b>: audity (včetně kompletního formuláře a historie změn), KPI, školení, Středisko 104 (obrat, náklady, položky výdejek, plány, párování), Sklad 93, majetek, neaktivní zákazníky a seznam uživatelů. Fotky se zálohují zvlášť (bod 3). Soubor uložte mimo aplikaci – např. na OneDrive nebo firemní disk.</p>
          <p class="muted-cell">Standardy značek jsou součástí aplikace (uložené na GitHubu i s historií verzí), proto v záloze nejsou.</p>
          <div id="bkInfo" class="bk-info">Načítám…</div>
          <button type="button" class="btn-save" id="bkDownload">Stáhnout zálohu</button>
        </div>
        <div class="res-card">
          <h3>2. Obnovit ze zálohy</h3>
          <p>Nahrajte dříve stažený soubor zálohy. Nejdřív uvidíte, co obsahuje – nic se nezmění, dokud obnovu nepotvrdíte.</p>
          <label class="btn-import">Vybrat soubor zálohy<input type="file" id="bkFile" accept=".json,application/json" hidden></label>
          <div id="bkRestore" class="bk-info"></div>
        </div>
      </div>
      <div class="res-card" style="margin-top:18px">
        <h3>3. Záloha fotek</h3>
        <p>Stáhne <b>všechny fotky</b> (fotky z auditů a fotky majetku) do jednoho souboru ZIP, rozdělené do složek podle toho, odkud jsou. Datová záloha (bod 1) fotky neobsahuje, proto je dobré stáhnout i tuto – soubor uložte vedle datové zálohy.</p>
        <div id="bkPhInfo" class="bk-info"></div>
        <button type="button" class="btn-save" id="bkPhotos">⬇ Stáhnout zálohu fotek (ZIP)</button>
      </div>
      <div class="res-card" style="margin-top:18px">
        <h3>4. Historie změn</h3>
        <p>Každé uložení, přepsání nebo smazání auditu se automaticky zaznamená. Když se něco omylem přepíše nebo smaže, můžete vrátit předchozí verzi.</p>
        <div id="bkHist"><div class="empty">Načítám…</div></div>
      </div>
    </section>`;

  const info = document.getElementById("bkInfo"), hist = document.getElementById("bkHist");
  const refresh = async () => {
    try {
      const [{ count }, last] = await Promise.all([supabase.from("audits").select("id", { count: "exact", head: true }), lastBackup()]);
      info.innerHTML = `V databázi je <b>${count}</b> auditů.<br>` + (last
        ? `Poslední záloha: <b>${fmt(last.created_at)}</b> (${last.counts ? `všechna data – ${Object.values(last.counts).reduce((a, b) => a + b, 0)} záznamů` : `jen audity – ${last.audits_count}`})${daysSince(last.created_at) >= REMIND_DAYS ? ` – <b class="c-exp">doporučujeme stáhnout novou</b>` : ""}.`
        : `<b class="c-exp">Záloha zatím nebyla stažena.</b>`);
    } catch (e) { info.textContent = "Chyba načtení: " + e.message; }
    await renderHistory(hist, refresh);
  };
  document.getElementById("bkDownload").onclick = e => downloadBackup(e.currentTarget, refresh);
  const phInfo = document.getElementById("bkPhInfo"), PHK = "ia-photo-backup";
  const phShow = () => { let l = null; try { l = JSON.parse(localStorage.getItem(PHK)); } catch {} phInfo.innerHTML = l ? `Poslední záloha fotek z tohoto počítače: <b>${fmt(l.at)}</b> (fotek: ${l.count}, ${(l.bytes / 1048576).toFixed(1)} MB).` : "Záloha fotek z tohoto počítače zatím nebyla stažena."; };
  phShow();
  document.getElementById("bkPhotos").onclick = async e => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const r = await downloadPhotoBackup(t => btn.textContent = t);
      try { localStorage.setItem(PHK, JSON.stringify({ at: new Date().toISOString(), count: r.count, bytes: r.bytes })); } catch {}
      phShow();
      alert(`Záloha fotek stažena – celkem ${r.count} (${Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(", ")}), ${(r.bytes / 1048576).toFixed(1)} MB.` + (r.failed.length ? `\n\nNepodařilo se stáhnout ${r.failed.length} fotek:\n${r.failed.slice(0, 10).join("\n")}` : ""));
    } catch (err) { alert("Zálohu fotek se nepodařilo vytvořit: " + err.message); }
    finally { btn.disabled = false; btn.textContent = "⬇ Stáhnout zálohu fotek (ZIP)"; }
  };

  document.getElementById("bkFile").onchange = async e => {
    const f = e.target.files[0], out = document.getElementById("bkRestore");
    e.target.value = "";
    if (!f) return;
    try {
      const b = await readBackupFile(f);
      const { data: cur, error } = await supabase.from("audits").select("id");
      if (error) throw error;
      const have = new Set(cur.map(r => r.id));
      const missing = b.audits.filter(r => !have.has(r.id)).length, existing = b.audits.length - missing;
      out.innerHTML = `<div class="bk-preview"><b>${esc(f.name)}</b><br>Záloha z ${fmt(b.created_at)}${b.tables ? " · všechna data" : " · jen audity (starší formát)"}</div>
        <div class="bk-area"><h4>Audity</h4><div class="muted-cell">v záloze ${b.audits.length} · <b>${missing}</b> v databázi chybí · ${existing} existuje</div>
        <button type="button" class="btn-save" id="bkMissing" ${missing ? "" : "disabled"}>Obnovit jen chybějící (${missing})</button>
        <button type="button" class="btn-exp" id="bkAll">Obnovit vše a přepsat stávající (${b.audits.length})</button></div>
        <div id="bkAreas">${b.tables ? `<div class="muted-cell">Porovnávám ostatní oblasti s databází…</div>` : ""}</div>`;
      if (b.tables) areaPreview(b, document.getElementById("bkAreas"), refresh);
      const run = async mode => {
        if (mode === "all" && !confirm(`Opravdu přepsat ${existing} existujících auditů stavem ze zálohy z ${fmt(b.created_at)}?\n\nZměny provedené od té doby se ztratí (zůstanou ale v historii změn).`)) return;
        out.querySelectorAll("button").forEach(x => x.disabled = true);
        const { data, error } = await supabase.rpc("restore_audits", { p_rows: b.audits, p_mode: mode });
        if (error) { out.insertAdjacentHTML("beforeend", `<div class="c-exp">Obnova selhala: ${esc(error.message)}</div>`); return; }
        out.querySelector(".bk-area").insertAdjacentHTML("beforeend", `<div class="bk-ok">✓ Audity hotovo – obnoveno ${data.obnoveno}, přepsáno ${data.prepsano}, přeskočeno ${data.preskoceno}.</div>`);
        await refresh();
      };
      document.getElementById("bkMissing").onclick = () => run("missing");
      document.getElementById("bkAll").onclick = () => run("all");
    } catch (err) { out.innerHTML = `<div class="c-exp">${esc(err.message)}</div>`; }
  };
  await refresh();
}

// Náhled a obnova ostatních oblastí ze zálohy (formát 2)
async function areaPreview(b, box, refresh) {
  try {
    const rows = [];
    for (const a of AREAS) {
      const tb = [];
      for (const [t, pk] of a.tables) {
        const inB = b.tables[t] || [];
        const { data, error } = await supabase.from(t).select(pk); if (error) throw new Error(`${t}: ${error.message}`);
        const have = new Set(data.map(r => pkOf(r, pk)));
        tb.push({ t, pk, inB, cur: data.length, miss: inB.filter(r => !have.has(pkOf(r, pk))).length });
      }
      rows.push({ a, tb });
    }
    box.innerHTML = rows.map(({ a, tb }) => {
      const miss = tb.reduce((s, x) => s + x.miss, 0), tot = tb.reduce((s, x) => s + x.inB.length, 0);
      return `<div class="bk-area" data-a="${a.id}"><h4>${esc(a.name)}</h4>
        <table class="bk-tbl"><thead><tr><th></th><th>v záloze</th><th>v databázi</th><th>chybí</th></tr></thead><tbody>
        ${tb.map(x => `<tr><td>${TNAME[x.t]}</td><td>${x.inB.length}</td><td>${x.cur}</td><td>${x.miss ? `<b class="c-exp">${x.miss}</b>` : 0}</td></tr>`).join("")}</tbody></table>
        ${a.noRestore ? `<div class="muted-cell">${a.noRestoreText || "Profily jsou svázané s přihlašovacími účty, proto se z této zálohy neobnovují (slouží jen jako přehled, kdo měl přístup)."}</div>`
        : `<button type="button" class="btn-save" data-run="missing" ${miss ? "" : "disabled"}>Doplnit chybějící (${miss})</button>
          ${a.insertOnly ? "" : `<button type="button" class="btn-exp" data-run="all" ${tot ? "" : "disabled"}>Přepsat stavem ze zálohy (${tot})</button>`}`}
        <div class="bk-msg"></div></div>`;
    }).join("") + `<p class="muted-cell">Obnova nic nemaže – záznamy přidané po vytvoření zálohy zůstanou. „Přepsat stavem ze zálohy“ vrátí upravené záznamy do stavu v záloze a doplní chybějící.</p>`;
    box.querySelectorAll("[data-run]").forEach(btn => btn.onclick = async () => {
      const el = btn.closest(".bk-area"), a = AREAS.find(x => x.id === el.dataset.a), mode = btn.dataset.run, msg = el.querySelector(".bk-msg");
      if (mode === "all" && !confirm(`Opravdu přepsat oblast „${a.name}“ stavem ze zálohy z ${fmt(b.created_at)}?\n\nÚpravy provedené od té doby u těchto záznamů se ztratí. Nové záznamy zůstanou.`)) return;
      el.querySelectorAll("button").forEach(x => x.disabled = true); msg.innerHTML = "Obnovuji…";
      try {
        const done = [];
        for (const [t, pk] of a.tables) {
          const data = b.tables[t] || [];
          for (let i = 0; i < data.length; i += 500) {
            const { error } = await supabase.from(t).upsert(data.slice(i, i + 500), { onConflict: pk, ignoreDuplicates: mode === "missing" });
            if (error) throw new Error(`${TNAME[t]}: ${error.message}`);
          }
          done.push(`${TNAME[t]} ${data.length}`);
        }
        msg.innerHTML = `<div class="bk-ok">✓ Hotovo (${mode === "missing" ? "doplněny chybějící" : "přepsáno stavem ze zálohy"}): ${esc(done.join(", "))}.</div>`;
        await refresh();
      } catch (err) { msg.innerHTML = `<div class="c-exp">Obnova selhala – ${esc(err.message)}. Část dat mohla být obnovena; zkus to znovu.</div>`; el.querySelectorAll("button").forEach(x => x.disabled = false); }
    });
  } catch (e) { box.innerHTML = `<div class="c-exp">Porovnání se nepodařilo: ${esc(e.message)}</div>`; }
}

async function renderHistory(box, refresh) {
  try {
    const [{ data: rows, error }, { data: people }] = await Promise.all([
      supabase.from("audits_history").select("id,audit_id,action,changed_at,changed_by,brand,partner,old_row,new_row").order("changed_at", { ascending: false }).limit(100),
      supabase.from("profiles").select("id,full_name,email"),
    ]);
    if (error) throw error;
    if (!rows.length) { box.innerHTML = `<div class="empty">Zatím žádné změny – historie se začala zaznamenávat 18. 11. 2026.</div>`; return; }
    const who = Object.fromEntries((people || []).map(p => [p.id, p.full_name || p.email]));
    box.innerHTML = `<div class="table-wrap"><table class="res-table"><thead><tr><th>Kdy</th><th>Akce</th><th>Značka</th><th>Zákazník</th><th>Datum auditu</th><th>Kdo</th><th></th></tr></thead><tbody>
      ${rows.map(h => {
        const r = h.new_row || h.old_row || {};
        return `<tr><td class="td-date">${fmt(h.changed_at)}</td><td><span class="bk-act bk-${h.action.toLowerCase()}">${ACTION[h.action]}</span></td>
          <td>${esc(BRAND[h.brand] || h.brand)}</td><td>${esc(h.partner)}</td><td class="td-date">${fmtD(r.audit_date)}</td><td class="muted-cell">${esc(who[h.changed_by] || "—")}</td>
          <td>${h.old_row ? `<button type="button" class="btn-del" data-restore="${h.id}" title="Vrátí audit do stavu před touto změnou">${h.action === "DELETE" ? "Obnovit smazaný" : "Vrátit předchozí verzi"}</button>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div><p class="muted-cell">Zobrazeno posledních ${rows.length} změn.</p>`;
    box.querySelectorAll("[data-restore]").forEach(btn => btn.onclick = async () => {
      const h = rows.find(x => String(x.id) === btn.dataset.restore);
      if (!confirm(h.action === "DELETE" ? `Obnovit smazaný audit „${h.partner}“?` : `Vrátit audit „${h.partner}“ do stavu před úpravou z ${fmt(h.changed_at)}?`)) return;
      btn.disabled = true;
      const { error: e2 } = await supabase.rpc("restore_audit_version", { p_history_id: h.id });
      if (e2) { alert("Obnova selhala: " + e2.message); btn.disabled = false; return; }
      await refresh();
    });
  } catch (e) { box.innerHTML = `<div class="c-exp">Historii se nepodařilo načíst: ${esc(e.message)}</div>`; }
}
