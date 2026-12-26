/* ═══════════════════════════════════════════════════════════════════════
   One Pace Downloader — Web UI
   Sources: One Pace / Muhn Pace (Pixeldrain) · Nyaa (qBittorrent) · Usenet (SABnzbd)
   ═══════════════════════════════════════════════════════════════════════ */

let arcs = [];
let episodes = [];
let torrents = [];
let activeArc = null;
let activeSource = "onepace";
let settings = {};
let downloads = {};
let clientTransfers = [];
let savedKeys = new Set();      // "sNNeMM" of episodes already on disk
let logOpen = false;
let logPollTimer = null;

const MUHN_GDRIVE_URL =
  "https://drive.google.com/drive/folders/1OiT81U_kJulO9ptcBJA0wdZTSQAq83Sl";

const SOURCE_DESCS = {
  onepace: "Fan re-cut. Sub for every arc, Dub for newer ones. Direct download via the bypass CDN.",
  muhn: "Fan-made English Dub fillers for arcs One Pace hasn't dubbed (Enies Lobby → Wano).",
  nyaa: "Torrents from nyaa.si — selected magnets are sent straight to your qBittorrent.",
  usenet: "NZB releases via NZBGeek — selected episodes are sent to your SABnzbd.",
};

const ACTION_LABELS = {
  onepace: "Download selected",
  muhn: "Download selected",
  nyaa: "Send to qBittorrent",
  usenet: "Send to SABnzbd",
};

/* ── API helper ──────────────────────────────────────────────────────── */

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || res.statusText);
  }
  return res.json();
}

/* ── Toast ────────────────────────────────────────────────────────────── */

function toast(message, type = "success") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  document.getElementById("toasts").appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateX(30px)";
    el.style.transition = "all 0.25s";
    setTimeout(() => el.remove(), 250);
  }, 4000);
}

/* ── Source tabs ──────────────────────────────────────────────────────── */

function switchSource(source) {
  activeSource = source;
  document.querySelectorAll(".source-tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.source === source);
  });
  document.getElementById("sourceDesc").textContent = SOURCE_DESCS[source] || "";
  // Muhn-only Google Drive fallback card visibility
  document.getElementById("muhnFallbackCard").style.display =
    source === "muhn" ? "" : "none";
  activeArc = null;
  episodes = [];
  torrents = [];
  document.getElementById("episodeHeading").textContent =
    source === "nyaa" ? "Torrents" : "Episodes";
  document.getElementById("episodeToolbar").style.display = "none";
  document.getElementById("episodeList").innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--orange)" stroke-width="1.5"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
      </div>
      <p>Select an arc to browse ${source === "nyaa" ? "torrents" : "episodes"}</p>
    </div>`;
  renderArcs(document.getElementById("arcSearch").value);
}

/* ── Load arcs ───────────────────────────────────────────────────────── */

async function loadArcs() {
  try {
    arcs = await api("/api/arcs");
    const count = (k) => arcs.filter((a) => a.sources.includes(k)).length;
    document.getElementById("countOnepace").textContent = count("onepace");
    document.getElementById("countMuhn").textContent = count("muhn");
    document.getElementById("countNyaa").textContent = count("nyaa");
    document.getElementById("countUsenet").textContent = count("usenet");
    renderArcs();
    loadStats();
  } catch (e) {
    toast("Failed to load arcs: " + e.message, "error");
  }
}

function renderArcs(filter = "") {
  const list = document.getElementById("arcList");
  let filtered = arcs.filter((a) => a.sources.includes(activeSource));
  if (filter) {
    filtered = filtered.filter((a) =>
      a.title.toLowerCase().includes(filter.toLowerCase())
    );
  }
  if (!filtered.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">&#x1F50D;</div>
        <p>${arcs.length ? "No matching arcs" : "Loading..."}</p>
      </div>`;
    return;
  }
  list.innerHTML = filtered
    .map((a) => {
      const isActive = activeArc === a.title;
      const seasonNum = a.season || arcs.indexOf(a) + 1;
      const prefix = `s${String(seasonNum).padStart(2, "0")}e`;
      let downloaded = 0;
      for (const k of savedKeys) if (k.startsWith(prefix)) downloaded++;
      const total = a.episode_count;

      let badgeHTML;
      if (downloaded === 0) {
        badgeHTML = `<span class="arc-item-badge">${total} ep${total !== 1 ? "s" : ""}</span>`;
      } else if (downloaded >= total) {
        badgeHTML = `<span class="arc-item-badge done" title="All ${total} episodes downloaded">✓ ${total}/${total}</span>`;
      } else {
        badgeHTML = `<span class="arc-item-badge partial" title="${downloaded} of ${total} downloaded">${downloaded}/${total}</span>`;
      }

      return `
      <div class="arc-item${isActive ? " active" : ""}"
           onclick="selectArc('${escapeAttr(a.title)}')">
        <span class="arc-item-title">${esc(a.title)}</span>
        ${badgeHTML}
      </div>`;
    })
    .join("");
}

function filterArcs() {
  renderArcs(document.getElementById("arcSearch").value);
}

/* ── Select arc ──────────────────────────────────────────────────────── */

async function selectArc(title) {
  activeArc = title;
  renderArcs(document.getElementById("arcSearch").value);

  const arc = arcs.find((a) => a.title === title);
  const sourceName = { onepace: "One Pace", muhn: "Muhn Pace",
                       nyaa: "Nyaa", usenet: "Usenet" }[activeSource];
  document.getElementById("episodeToolbar").style.display = "flex";
  document.getElementById("downloadBtnLabel").textContent =
    ACTION_LABELS[activeSource];

  if (activeSource === "nyaa") {
    document.getElementById("episodeHeading").innerHTML =
      `Torrents &mdash; <strong>${esc(title)}</strong> &middot; ${sourceName}`;
    try {
      torrents = await api(`/api/arcs/${encodeURIComponent(title)}/torrents`);
      renderTorrents();
    } catch (e) {
      toast("Failed to load torrents: " + e.message, "error");
    }
  } else {
    const epCount = arc ? arc.episode_count : 0;
    document.getElementById("episodeHeading").innerHTML =
      `Episodes &mdash; <strong>${esc(title)}</strong> (${epCount}) &middot; ${sourceName}`;
    document.getElementById("statusText").textContent =
      `${esc(title)} — ${epCount} episodes`;
    try {
      episodes = await api(`/api/arcs/${encodeURIComponent(title)}/episodes`);
      renderEpisodes();
    } catch (e) {
      toast("Failed to load episodes: " + e.message, "error");
    }
  }
}

/* ── Render episodes ─────────────────────────────────────────────────── */

function renderEpisodes() {
  const list = document.getElementById("episodeList");
  if (!episodes.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">&#x1F3AC;</div>
        <p>No episodes available</p>
      </div>`;
    return;
  }

  const selectable = episodes.filter((ep) =>
    (ep.kinds || []).includes(activeSource)
  ).length;
  document.getElementById("selectAllBtn").textContent =
    `Select all (${selectable})`;

  const arcObj = arcs.find((a) => a.title === activeArc);
  const seasonNum = arcObj ? (arcObj.season || arcs.indexOf(arcObj) + 1) : 0;

  list.innerHTML = episodes
    .map((ep) => {
      const available = (ep.kinds || []).includes(activeSource);
      const key = `s${String(seasonNum).padStart(2, "0")}e${String(ep.num).padStart(2, "0")}`;
      const isSaved = savedKeys.has(key);
      // Only what this tab's source has: the dub may be on another one.
      const info = (ep.by_kind || {})[activeSource] || {};
      let tags = "";
      if (info.has_sub) tags += '<span class="tag tag-sub">Sub</span>';
      if (info.has_dub) tags += '<span class="tag tag-dub">Dub</span>';
      if (isSaved)   tags += '<span class="tag tag-saved" title="Already on disk">✓ Saved</span>';
      const checkOrLabel = available
        ? `<input type="checkbox" data-num="${ep.num}" />`
        : `<span class="ep-na" title="Not on ${activeSource}">—</span>`;
      return `
      <div class="ep-row${available ? "" : " ep-row-disabled"}"
           ${available ? `onclick="toggleRow(event, ${ep.num})"` : ""}>
        <span class="ep-check">${checkOrLabel}</span>
        <span class="ep-num">${String(ep.num).padStart(2, "0")}</span>
        <span class="ep-title" title="${escapeAttr(ep.canonical_title || ep.title)}">${esc(ep.canonical_title || ep.title)}</span>
        <span class="ep-tags">${tags}</span>
        <span class="ep-size">${info.size_bytes ? fmtBytes(info.size_bytes) : ""}</span>
      </div>`;
    })
    .join("");
}

function toggleRow(event, num) {
  if (event.target.tagName === "INPUT") return;
  const box = document.querySelector(
    `#episodeList input[type="checkbox"][data-num="${num}"]`
  );
  if (box) box.checked = !box.checked;
}

/* ── Render torrents (Nyaa) ──────────────────────────────────────────── */

function renderTorrents() {
  const list = document.getElementById("episodeList");
  if (!torrents.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">&#x1F9F2;</div>
        <p>No torrents found for this arc</p>
      </div>`;
    document.getElementById("selectAllBtn").textContent = "Select all (0)";
    return;
  }
  document.getElementById("selectAllBtn").textContent =
    `Select all (${torrents.length})`;

  list.innerHTML = torrents
    .map((t, i) => {
      const official = t.uploader === "Galaxy9000";
      const meta = [
        t.quality,
        t.size,
        t.seeders != null ? `&#8593;${t.seeders}` : "",
        t.uploader ? `by ${esc(t.uploader)}` : "",
      ]
        .filter(Boolean)
        .join("  &middot;  ");
      const officialBadge = official
        ? '<span class="tag tag-official">Official</span>'
        : "";
      return `
      <div class="ep-row torrent-row" onclick="toggleTorrentRow(event, ${i})">
        <span class="ep-check"><input type="checkbox" data-idx="${i}" /></span>
        <span class="torrent-info">
          <span class="torrent-title-row">
            <span class="ep-title" title="${escapeAttr(t.title)}">${esc(t.title)}</span>
            ${officialBadge}
          </span>
          <span class="torrent-meta">${meta}</span>
        </span>
      </div>`;
    })
    .join("");
}

function toggleTorrentRow(event, idx) {
  if (event.target.tagName === "INPUT") return;
  const box = document.querySelector(
    `#episodeList input[type="checkbox"][data-idx="${idx}"]`
  );
  if (box) box.checked = !box.checked;
}

/* ── Select all ──────────────────────────────────────────────────────── */

function toggleSelectAll() {
  const boxes = document.querySelectorAll(
    '#episodeList input[type="checkbox"]'
  );
  const allChecked = boxes.length && [...boxes].every((b) => b.checked);
  boxes.forEach((b) => (b.checked = !allChecked));
}

/* ── Primary action — dispatched by source ───────────────────────────── */

function primaryAction() {
  if (activeSource === "nyaa") return torrentsSend();
  if (activeSource === "usenet") return usenetSend();
  return downloadSelected();
}

function checkedEpisodeNums() {
  return [...document.querySelectorAll(
    '#episodeList input[type="checkbox"]:checked')]
    .map((b) => parseInt(b.dataset.num));
}

/* Pixeldrain download (One Pace / Muhn Pace) */
async function downloadSelected() {
  const nums = checkedEpisodeNums();
  if (!nums.length) return toast("No episodes selected", "error");

  const version = settings.version || "English Subtitles";
  const quality = settings.quality || "1080p";

  // Episodes already in the library are skipped unless the user asks
  // for them again.
  const arcObj = arcs.find((a) => a.title === activeArc);
  const seasonNum = arcObj ? (arcObj.season || arcs.indexOf(arcObj) + 1) : 0;
  const pad = (n) => String(n).padStart(2, "0");
  const savedNums = nums.filter((n) => savedKeys.has(`s${pad(seasonNum)}e${pad(n)}`));
  let skipSaved = savedNums.length > 0;
  const payload = {
    arc_title: activeArc,
    episode_nums: nums,
    source: activeSource,
    version,
    quality,
  };
  const wanted = () => ({
    ...payload,
    episode_nums: skipSaved ? nums.filter((n) => !savedNums.includes(n)) : nums,
  });

  // Ask the server for an accurate size — it picks the exact source per
  // episode (matches what we'll actually download).
  const fetchEstimate = async () => {
    const p = wanted();
    if (!p.episode_nums.length) return { total_bytes: 0, matched: 0, missing: 0 };
    try {
      return await api("/api/downloads/estimate", {
        method: "POST",
        body: JSON.stringify(p),
      });
    } catch (e) {
      return { total_bytes: 0, matched: p.episode_nums.length, missing: 0 };
    }
  };
  let est = await fetchEstimate();

  // A Dub was picked but some episodes only exist subtitled: take those
  // subtitled, but say so and let the user skip them instead.
  let allowSubs = true;
  try { allowSubs = localStorage.getItem("allowSubFallback") !== "0"; } catch (e) {}
  // Same for episodes that don't exist in the picked quality.
  let allowOther = false;
  try { allowOther = localStorage.getItem("allowOtherQuality") === "1"; } catch (e) {}
  const savedNote = savedNums.length
    ? `<div class="row sub-only"><span class="key">In library</span> <span class="val">
         <label class="sub-only-toggle"><input type="checkbox" id="skipSavedChk" checked> Skip the ${savedNums.length} episode${savedNums.length !== 1 ? "s" : ""} you already have</label>
       </span></div>`
    : "";
  // Version and quality can be changed here for this download only; the
  // defaults in Settings stay as they are.
  const select = (id, values, current) =>
    `<select id="${id}">${(values && values.length ? values : [current]).map((v) =>
      `<option value="${escapeAttr(v)}"${v === current ? " selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
  const versionField = activeSource === "muhn"
    ? esc(version)
    : select("confirmVersion", settings.available_versions, version);

  const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
  const counts = () => {
    let n = est.matched || 0;
    let bytes = est.total_bytes || 0;
    if (!allowOther) {
      n -= sum(est.other_quality);
      bytes -= est.other_quality_bytes || 0;
    }
    if (allowSubs) {
      n += est.sub_only || 0;
      bytes += est.sub_only_bytes || 0;
    }
    return { n, bytes };
  };
  const plural = (n) => `${n} episode${n !== 1 ? "s" : ""}`;

  confirmDialog({
    title: `Download ${plural(counts().n)}`,
    body: `
      <div class="confirm-summary">
        <div class="row"><span class="key">Arc</span>     <span class="val">${esc(activeArc)}</span></div>
        <div class="row"><span class="key">Source</span>  <span class="val">${esc(activeSource === "muhn" ? "Muhn Pace" : "One Pace")}</span></div>
        <div class="row"><span class="key">Version</span> <span class="val">${versionField}</span></div>
        <div class="row"><span class="key">Quality</span> <span class="val">${select("confirmQuality", settings.available_qualities, quality)}</span></div>
        <div class="row" id="missingRow"><span class="key">Unavailable</span> <span class="val" id="missingText" style="color:var(--red-soft)"></span></div>
        ${savedNote}
        <div class="row sub-only" id="otherQualityRow"><span class="key">Other quality</span> <span class="val">
          <span id="otherQualityText"></span>
          <label class="sub-only-toggle"><input type="checkbox" id="allowOtherChk"${allowOther ? " checked" : ""}> <span id="allowOtherLabel"></span></label>
        </span></div>
        <div class="row sub-only" id="subOnlyRow"><span class="key">No dub yet</span> <span class="val">
          <span id="subOnlyText"></span>
          <span id="muhnDubText"></span>
          <label class="sub-only-toggle"><input type="checkbox" id="allowSubsChk"${allowSubs ? " checked" : ""}> Get the subtitled version of those instead</label>
        </span></div>
        <div class="row"><span class="key">Total size</span> <span class="size-big" id="confirmSize"></span></div>
        <div class="confirm-hint" id="confirmHint" role="status"></div>
      </div>`,
    okText: "Start download",
    onOk: async () => {
      const { n } = counts();
      try {
        await api("/api/downloads", {
          method: "POST",
          body: JSON.stringify({ ...wanted(), allow_subs: allowSubs, allow_other_quality: allowOther }),
        });
        toast(`Download started: ${activeArc} (${plural(n)})`, "info");
      } catch (e) {
        toast("Download failed: " + e.message, "error");
      }
    },
  });

  const okBtn = document.getElementById("confirmOkBtn");
  const showRow = (id, on) => {
    document.getElementById(id).style.display = on ? "" : "none";
  };
  const render = () => {
    const { n, bytes } = counts();
    const subOnly = est.sub_only || 0;
    const missing = est.missing || 0;
    const others = Object.entries(est.other_quality || {});
    document.getElementById("confirmTitle").textContent =
      n ? `Download ${plural(n)}`
        : others.length ? `Not available in ${payload.quality}`
        : subOnly ? "Only subtitled on One Pace" : "Nothing to download";
    document.getElementById("confirmSize").textContent = bytes ? fmtBytes(bytes) : "—";
    okBtn.disabled = !n;

    showRow("missingRow", missing);
    document.getElementById("missingText").textContent =
      `${plural(missing)} ha${missing !== 1 ? "ve" : "s"} no ${activeSource} source — will be skipped`;

    // The picked version, but only in another quality.
    showRow("otherQualityRow", others.length);
    document.getElementById("otherQualityText").textContent =
      `Not available in ${payload.quality}: ` +
      others.map(([q, c]) => `${plural(c)} (${q})`).join(", ") +
      (allowOther ? " — using that instead." : " — will be skipped.");
    const otherLabel =
      `Get those in ${others.length === 1 ? others[0][0] : "the available quality"} instead`;
    document.getElementById("allowOtherLabel").textContent = otherLabel;

    // No dub at all. One tick is enough, so name the quality right here.
    const subQ = Object.entries(est.sub_only_other_quality || {});
    const subQText = !subQ.length ? ""
      : subQ[0][1] === subOnly ? `, in ${subQ[0][0]}`
      : ` (${subQ.map(([q, c]) => `${c} in ${q}`).join(", ")})`;
    showRow("subOnlyRow", subOnly);
    document.getElementById("subOnlyText").textContent =
      `${plural(subOnly)} only exist${subOnly !== 1 ? "" : "s"} with Japanese audio and English subtitles${subQText} — ` +
      (allowSubs ? "using the subtitled version." : "will be skipped.");

    // Muhn Pace may have the dub One Pace lacks.
    const picked = wanted().episode_nums;
    const onMuhn = episodes.filter((ep) => {
      const by = ep.by_kind || {};
      return picked.includes(ep.num) && by.onepace && !by.onepace.has_dub
        && by.muhn && by.muhn.has_dub;
    }).length;
    document.getElementById("muhnDubText").textContent =
      !subOnly || !onMuhn ? ""
        : onMuhn < subOnly ? `${onMuhn} of them ${onMuhn !== 1 ? "are" : "is"} dubbed on the Muhn Pace tab.`
        : "Dubbed version available on the Muhn Pace tab.";

    // Nothing to download yet: name the boxes that would change that.
    const need = [];
    if (!n && others.length) need.push(otherLabel);
    if (!n && subOnly) need.push("Get the subtitled version of those instead");
    showRow("confirmHint", need.length);
    document.getElementById("confirmHint").textContent =
      `To start the download, tick ${need.map((l) => `“${l}”`).join(" or ")}.`;
  };

  // Only the latest answer counts when the choices change quickly.
  let latest = 0;
  const refresh = async () => {
    const mine = ++latest;
    okBtn.disabled = true;
    const fresh = await fetchEstimate();
    if (mine !== latest) return;
    est = fresh;
    render();
  };
  const onChange = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onchange = () => fn(el);
  };
  onChange("confirmVersion", (el) => { payload.version = el.value; refresh(); });
  onChange("confirmQuality", (el) => { payload.quality = el.value; refresh(); });
  onChange("skipSavedChk", (el) => { skipSaved = el.checked; refresh(); });
  onChange("allowSubsChk", (el) => {
    allowSubs = el.checked;
    try { localStorage.setItem("allowSubFallback", allowSubs ? "1" : "0"); } catch (e) {}
    render();
  });
  onChange("allowOtherChk", (el) => {
    allowOther = el.checked;
    try { localStorage.setItem("allowOtherQuality", allowOther ? "1" : "0"); } catch (e) {}
    render();
  });
  render();
}

/* Usenet → SABnzbd */
async function usenetSend() {
  const nums = checkedEpisodeNums();
  if (!nums.length) return toast("No episodes selected", "error");
  try {
    const r = await api("/api/usenet/send", {
      method: "POST",
      body: JSON.stringify({
        arc_title: activeArc,
        episode_nums: nums,
        quality: settings.quality || "1080p",
      }),
    });
    reportSend(r, "SABnzbd");
  } catch (e) {
    toast("SABnzbd: " + e.message, "error");
  }
}

/* Nyaa → qBittorrent */
async function torrentsSend() {
  const magnets = [...document.querySelectorAll(
    '#episodeList input[type="checkbox"]:checked')]
    .map((b) => torrents[parseInt(b.dataset.idx)])
    .filter(Boolean)
    .map((t) => t.magnet);
  if (!magnets.length) return toast("No torrents selected", "error");
  try {
    const r = await api("/api/torrents/send", {
      method: "POST",
      body: JSON.stringify({ magnets }),
    });
    reportSend(r, "qBittorrent");
  } catch (e) {
    toast("qBittorrent: " + e.message, "error");
  }
}

function reportSend(result, target) {
  if (result.sent && !result.failed) {
    toast(`Sent ${result.sent} to ${target}`);
  } else if (result.sent && result.failed) {
    toast(`${target}: ${result.sent} sent, ${result.failed} failed`, "info");
  } else {
    toast(`${target}: nothing queued — ${(result.messages || [])[0] || "check settings"}`, "error");
  }
}

/* ── Right panel: downloads ──────────────────────────────────────────── */

const SOURCE_TAGS = {
  pixeldrain: "Direct",
  usenet: "SABnzbd",
  nyaa: "qBittorrent",
};

/* One unified card for any transfer — Pixeldrain, SABnzbd or qBittorrent. */
function transferCard(t) {
  const pct = Math.round((t.progress || 0) * 100);
  const tag = SOURCE_TAGS[t.source] || t.source;
  const cancelBtn = (t.cancelable && (t.status === "downloading" || t.status === "queued"))
    ? `<button class="dl-cancel-btn" onclick="cancelDownload('${t.id}')" title="Cancel download">Cancel</button>`
    : "";
  return `
    <div class="dl-job">
      <div class="dl-job-head">
        <span class="dl-job-title">${esc(t.title)}</span>
        <span class="src-tag src-${t.source}">${tag}</span>
      </div>
      ${t.sub ? `<div class="dl-job-sub">${esc(t.sub)}</div>` : ""}
      <div class="dl-job-progress">
        <span class="dl-pct-big">${pct}%</span>
        <span class="dl-speed-big">${esc(t.speed || "")}</span>
      </div>
      <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
      <div class="dl-job-meta">
        <span>${esc(t.meta || "")}</span>
        <span>
          <span class="dl-status-pill ${t.status}">${esc(t.status)}</span>
          ${cancelBtn}
        </span>
      </div>
    </div>`;
}

function renderDownloads() {
  // Pixeldrain jobs come from our own download manager (SSE).
  const pix = Object.values(downloads);
  const pixActive = pix
    .filter((d) => d.status === "downloading" || d.status === "queued")
    .map((d) => ({
      source: "pixeldrain",
      id: d.id,
      cancelable: true,
      title: d.arc_title,
      sub: d.current_file || "Preparing...",
      progress: d.progress,
      speed: d.speed,
      status: d.status,
      meta: `${d.current_idx || 0} of ${d.total_files || 0} files`,
    }));
  const pixDone = pix.filter((d) =>
    ["done", "error", "cancelled"].includes(d.status)
  );

  // SABnzbd / qBittorrent transfers come from polling (clientTransfers).
  const clientActive = clientTransfers.map((t) => ({
    source: t.source,
    title: t.name,
    sub: "",
    progress: t.progress,
    speed: t.speed,
    status: t.status,
    meta: t.eta ? "ETA " + t.eta : "",
  }));

  const active = [...pixActive, ...clientActive];

  // Downloads panel when anything's happening; otherwise the guide.
  if (!active.length && !pixDone.length) {
    document.getElementById("guidePanel").style.display = "";
    document.getElementById("downloadPanel").style.display = "none";
    return;
  }
  document.getElementById("guidePanel").style.display = "none";
  document.getElementById("downloadPanel").style.display = "";

  const statusEl = document.getElementById("downloadStatus");
  statusEl.innerHTML = active.length
    ? active.map(transferCard).join("")
    : `<p style="font-size:0.82rem;color:var(--dim)">No active downloads.</p>`;

  const histCard = document.getElementById("downloadHistoryCard");
  const histEl = document.getElementById("downloadHistory");
  if (pixDone.length) {
    histCard.style.display = "";
    histEl.innerHTML = pixDone
      .map(
        (d) => {
          const warn = d.status === "done" && (d.warnings || []).length;
          const label = warn ? `done · ${d.warnings.length} warning${d.warnings.length !== 1 ? "s" : ""}` : d.status;
          const tip = warn ? ` title="${escapeAttr(d.warnings.join("\n"))}"` : "";
          return `
        <div class="dl-hist-row">
          <span>${esc(d.arc_title)}</span>
          <span class="dl-status-pill ${d.status}${warn ? " warn" : ""}"${tip}>${esc(label)}</span>
        </div>`;
        }
      )
      .join("");
  } else {
    histCard.style.display = "none";
  }

  const a = active[0];
  if (a) {
    document.getElementById("statusText").textContent =
      `${Math.round((a.progress || 0) * 100)}%  ${a.speed || ""} — ${a.title}`;
  }
}

/* ── Client polling — SABnzbd / qBittorrent progress ─────────────────── */

let clientPollTimer = null;

async function pollClients() {
  try {
    const r = await api("/api/clients/status");
    clientTransfers = r.transfers || [];
  } catch (e) {
    clientTransfers = [];
  }
  renderDownloads();
}

/* Poll only when a hand-off client is actually configured. */
function startClientPolling() {
  if (clientPollTimer) {
    clearInterval(clientPollTimer);
    clientPollTimer = null;
  }
  if (settings.sabnzbd_url || settings.qbittorrent_url) {
    pollClients();
    clientPollTimer = setInterval(pollClients, 5000);
  } else {
    clientTransfers = [];
    renderDownloads();
  }
}

/* ── SSE stream ──────────────────────────────────────────────────────── */

function connectSSE() {
  const es = new EventSource("/api/downloads/events/stream");
  es.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      // Only announce a job finishing that we saw running. Jobs that were
      // already finished arrive again on every page load and reconnect.
      const prev = downloads[data.id];
      const finishedNow = prev && prev.status !== data.status &&
        (prev.status === "queued" || prev.status === "downloading");
      downloads[data.id] = data;
      renderDownloads();
      if (finishedNow && data.status === "done") {
        const w = (data.warnings || []).length;
        if (w) {
          toast(`Completed with ${w} warning${w !== 1 ? "s" : ""}: ${data.arc_title} — ${data.warnings[0]}`, "error");
        } else {
          toast(`Completed: ${data.arc_title}`);
        }
        loadStats();
        loadDownloaded();  // refresh saved chips + arc progress
      }
      if (finishedNow && data.status === "error") {
        toast(`Error: ${data.arc_title} — ${data.error || "unknown"}`, "error");
      }
    } catch (e) {}
  };
  es.onerror = () => {
    es.close();
    setTimeout(connectSSE, 5000);
  };
}

/* ── Stats ───────────────────────────────────────────────────────────── */

async function loadStats() {
  try {
    const s = await api("/api/stats");
    document.getElementById("statDownloaded").textContent = s.downloaded_episodes;
    document.getElementById("statTotal").textContent = s.total_episodes;
    document.getElementById("statArcs").textContent = s.total_arcs;
    document.getElementById("footerStats").textContent =
      `${s.downloaded_episodes} / ${s.total_episodes} episodes`;
  } catch (e) {}
}

/* ── Update check ────────────────────────────────────────────────────── */

async function checkUpdate() {
  try {
    const u = await api("/api/update");
    if (u && u.update_available) {
      document.getElementById("updatePill").style.display = "";
    }
  } catch (e) {}
}

/* ── Refresh ─────────────────────────────────────────────────────────── */

async function refreshIndex() {
  toast("Refreshing index...", "info");
  try {
    const res = await api("/api/refresh", { method: "POST" });
    if (res.success) {
      toast("Index refreshed!");
      loadArcs();
    } else {
      toast("Refresh failed: " + (res.messages || []).join(", "), "error");
    }
  } catch (e) {
    toast("Refresh error: " + e.message, "error");
  }
}

/* ── Settings ────────────────────────────────────────────────────────── */

const SETTINGS_FIELDS = {
  sabUrl: "sabnzbd_url",
  sabKey: "sabnzbd_api_key",
  sabCat: "sabnzbd_category",
  qbUrl: "qbittorrent_url",
  qbUser: "qbittorrent_user",
  qbPass: "qbittorrent_pass",
  qbCat: "qbittorrent_category",
  geekUrl: "nzbgeek_url",
  geekKey: "nzbgeek_api_key",
};

async function loadSettings() {
  try {
    settings = await api("/api/settings");
    const vSel = document.getElementById("settingsVersion");
    const qSel = document.getElementById("settingsQuality");
    vSel.innerHTML = (settings.available_versions || [])
      .map((v) =>
        `<option value="${escapeAttr(v)}"${v === settings.version ? " selected" : ""}>${esc(v)}</option>`)
      .join("");
    qSel.innerHTML = (settings.available_qualities || [])
      .map((q) =>
        `<option value="${escapeAttr(q)}"${q === settings.quality ? " selected" : ""}>${esc(q)}</option>`)
      .join("");
    const org = document.getElementById("settingsOrganize");
    org.checked = settings.organize !== false;
    const media = settings.media_dir || "/media";
    const hint = () => {
      document.getElementById("organizeHint").textContent = org.checked
        ? `Episodes are renamed into ${media}/One Pace/Season N/ so Plex and Jellyfin pick them up.`
        : `Episodes stay as downloaded, in a folder per arc under ${media}/.`;
    };
    org.onchange = hint;
    hint();
    for (const [elId, key] of Object.entries(SETTINGS_FIELDS)) {
      const el = document.getElementById(elId);
      if (!el) continue;
      el.value = settings[key] || "";
      // Saved secrets never come back from the server — just whether one
      // is set. Leaving the box empty keeps it.
      if (key + "_set" in settings) {
        el.dataset.placeholder ??= el.placeholder;
        el.placeholder = settings[key + "_set"]
          ? "Saved (leave blank to keep)"
          : el.dataset.placeholder;
      }
    }
    // About section
    document.getElementById("aboutVersion").textContent =
      settings.app_version || "—";
    document.getElementById("aboutBuild").textContent =
      settings.build_sha || "—";
    document.getElementById("aboutRefresh").textContent =
      settings.last_refresh || "Never";
    startClientPolling();
  } catch (e) {}
}

function openSettings() {
  document.getElementById("settingsModal").classList.add("active");
}
function closeSettings() {
  document.getElementById("settingsModal").classList.remove("active");
}

function settingsPayload() {
  const p = {
    version: document.getElementById("settingsVersion").value,
    quality: document.getElementById("settingsQuality").value,
    organize: document.getElementById("settingsOrganize").checked,
  };
  for (const [elId, key] of Object.entries(SETTINGS_FIELDS)) {
    const el = document.getElementById(elId);
    if (el) p[key] = el.value.trim();
  }
  return p;
}

async function saveSettings() {
  try {
    await api("/api/settings", {
      method: "PUT",
      body: JSON.stringify(settingsPayload()),
    });
    await loadSettings();
    toast("Settings saved");
    closeSettings();
  } catch (e) {
    toast("Failed to save: " + e.message, "error");
  }
}

async function testIntegration(which) {
  const statusEl = {
    sabnzbd: "sabStatus",
    qbittorrent: "qbStatus",
    nzbgeek: "geekStatus",
  }[which];
  const el = document.getElementById(statusEl);
  el.textContent = "Testing...";
  el.className = "test-status testing";
  try {
    const r = await api(`/api/integrations/test/${which}`, {
      method: "POST",
      body: JSON.stringify(settingsPayload()),
    });
    el.textContent = r.message;
    el.className = "test-status " + (r.ok ? "ok" : "bad");
  } catch (e) {
    el.textContent = e.message;
    el.className = "test-status bad";
  }
}

/* ── Saved tracking (which episodes are already on disk) ─────────────── */

async function loadDownloaded() {
  try {
    const r = await api("/api/downloaded");
    savedKeys = new Set(r.keys || []);
    // Re-render any view that uses savedKeys
    renderArcs(document.getElementById("arcSearch").value);
    if (activeArc && activeSource !== "nyaa") renderEpisodes();
  } catch (e) {}
}

/* ── Cancel an active download ───────────────────────────────────────── */

async function cancelDownload(jobId) {
  try {
    await api(`/api/downloads/${jobId}`, { method: "DELETE" });
    toast("Cancel requested", "info");
  } catch (e) {
    toast("Cancel failed: " + e.message, "error");
  }
}

/* ── Confirm dialog (download size preview) ──────────────────────────── */

function confirmDialog({ title, body, okText, onOk }) {
  document.getElementById("confirmTitle").textContent = title;
  document.getElementById("confirmBody").innerHTML = body;
  const ok = document.getElementById("confirmOkBtn");
  ok.textContent = okText || "Confirm";
  ok.disabled = false;
  ok.onclick = () => { closeConfirm(); onOk && onOk(); };
  document.getElementById("confirmModal").classList.add("active");
}
function closeConfirm() {
  document.getElementById("confirmModal").classList.remove("active");
}

/* ── Log panel ───────────────────────────────────────────────────────── */

function toggleLog() {
  logOpen = !logOpen;
  document.getElementById("logPanel").classList.toggle("open", logOpen);
  document.querySelector(".log-toggle-btn").classList.toggle("active", logOpen);
  if (logOpen) {
    renderLog();
    logPollTimer = setInterval(renderLog, 3000);
  } else if (logPollTimer) {
    clearInterval(logPollTimer);
    logPollTimer = null;
  }
}

async function renderLog() {
  try {
    const r = await api("/api/log");
    const entries = r.entries || [];
    const body = document.getElementById("logBody");
    if (!entries.length) {
      body.innerHTML = `<div class="log-empty">No activity yet.</div>`;
      return;
    }
    const wasAtBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 30;
    body.innerHTML = entries
      .map((e) => `<div class="log-entry"><span class="ts">${esc(e.t)}</span><span>${esc(e.msg)}</span></div>`)
      .join("");
    if (wasAtBottom) body.scrollTop = body.scrollHeight;
  } catch (e) {}
}

/* ── Utilities ───────────────────────────────────────────────────────── */

function fmtBytes(n) {
  let v = Number(n) || 0;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return v.toFixed(v >= 100 ? 0 : 1) + " " + units[i];
}

function esc(s) {
  const d = document.createElement("div");
  d.textContent = s == null ? "" : String(s);
  return d.innerHTML;
}
function escapeAttr(s) {
  return (s == null ? "" : String(s))
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* ── Init ────────────────────────────────────────────────────────────── */

document.addEventListener("DOMContentLoaded", () => {
  loadSettings();
  loadArcs();
  loadDownloaded();
  connectSSE();
  checkUpdate();

  document.getElementById("settingsModal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeSettings();
  });
  document.getElementById("confirmModal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeConfirm();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeSettings(); closeConfirm(); }
  });
});
