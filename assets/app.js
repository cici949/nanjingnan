(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const PAGE = window.__PAGE_DATA__ || { station: "南京南", date: "", dates: [], trains: [], meta: {} };
  const TRAINS = Array.isArray(PAGE.trains) ? PAGE.trains : [];
  const TAGS = Array.isArray(PAGE.dates) && PAGE.dates.length ? PAGE.dates : (PAGE.date ? [PAGE.tag || PAGE.date.replace(/-/g, "")] : []);
  const DATE = PAGE.date || "";
  let DETAIL_DOC = null;
  let detailPromise = null;
  let state = {
    stationQuery: "",
    bureau: "ALL",
    platform: "ALL",
    stopTypes: new Set(["stop", "pass"]),
    trainTypes: new Set(["G", "D", "C"]),
    start: "00:00",
    end: "23:59",
    sortOrder: "asc",
    trainPrefix: "G",
    trainNumber: "",
    selected: null
  };
  let timeTarget = "start";
  let dateDraftMonth = null;

  const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toMin = (text) => {
    if (!text) return null;
    const parts = String(text).split(":");
    if (parts.length < 2) return null;
    return Number(parts[0]) * 60 + Number(parts[1]);
  };
  const fmtTime = (time, day) => {
    if (!time) return "";
    const offset = Number(day || 0);
    return offset > 0 ? `${time}+${offset}` : time;
  };
  const nowMinutes = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const todayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const tagToIso = (tag) => `${tag.slice(0, 4)}-${tag.slice(4, 6)}-${tag.slice(6, 8)}`;
  const tagLabel = (tag) => `${tag.slice(4, 6)}-${tag.slice(6, 8)}`;
  const isTodayPage = () => DATE === todayIso();
  const isCross = (train) => train.status === "pass" || train.role === "pass";
  const stopStatus = (train) => (isCross(train) ? "pass" : "stop");
  const platformText = (train) => (train.platform ? `${train.platform} 站台` : "站台待公布");
  const emuText = (train) => (train.emu && train.emu.length ? train.emu.join(" & ") : "待公布");
  const roleLabel = (role) => (role === "origin" ? "始发" : role === "dest" ? "终到" : "途经");
  const statusLabel = (train) => (isCross(train) ? "跨站" : "停站");
  const fmtOffsetTime = (time, day) => (time ? `${time}${day > 0 ? `+${day}` : ""}` : "");

  const hourList = $("hourList");
  const minuteList = $("minuteList");
  const bureauList = $("bureauList");
  const platformList = $("platformList");
  const stationSuggestMenu = $("stationSuggestMenu");
  const BUREAU_ORDER = ["哈尔滨局", "沈阳局", "北京局", "太原局", "呼和浩特局", "郑州局", "武汉局", "西安局", "济南局", "上海局", "南昌局", "广州局", "南宁局", "成都局", "昆明局", "兰州局", "乌鲁木齐局", "青藏"];

  function bureauShort(name) {
    return String(name || "").replace(/集团$/g, "").trim();
  }

  function allBureaus() {
    const values = [];
    TRAINS.forEach((t) => {
      const name = bureauShort(t.bureauName);
      if (name && !values.includes(name)) values.push(name);
    });
    return values.sort((a, b) => {
      const ia = BUREAU_ORDER.indexOf(a);
      const ib = BUREAU_ORDER.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b, "zh-CN");
    });
  }

  function allStations() {
    const counts = new Map();
    TRAINS.forEach((train) => {
      const stations = Array.isArray(train.stopStations) && train.stopStations.length ? train.stopStations : [train.origin, "南京南", train.destination].filter(Boolean);
      stations.forEach((name) => {
        if (!name) return;
        counts.set(name, (counts.get(name) || 0) + 1);
      });
    });
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
  }

  function renderStationSuggestions() {
    if (!stationSuggestMenu) return;
    const keyword = String(state.stationQuery || "").trim();
    if (!keyword) {
      stationSuggestMenu.hidden = true;
      stationSuggestMenu.innerHTML = "";
      $("stationQuery").setAttribute("aria-expanded", "false");
      return;
    }
    const matches = allStations().filter((item) => item.name.includes(keyword));
    if (!matches.length) {
      stationSuggestMenu.hidden = true;
      stationSuggestMenu.innerHTML = "";
      $("stationQuery").setAttribute("aria-expanded", "false");
      return;
    }
    stationSuggestMenu.innerHTML = matches.map((item) => `<button type="button" class="station-suggest-option" role="option" data-station="${esc(item.name)}"><span class="suggest-name">${esc(item.name)}</span><span class="suggest-count">${item.count} 趟</span></button>`).join("");
    stationSuggestMenu.hidden = false;
    $("stationQuery").setAttribute("aria-expanded", "true");
    stationSuggestMenu.querySelectorAll("button").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        state.stationQuery = button.dataset.station;
        $("stationQuery").value = state.stationQuery;
        stationSuggestMenu.hidden = true;
        $("stationQuery").setAttribute("aria-expanded", "false");
        render();
      });
    });
  }

  function allPlatforms() {
    const values = [];
    TRAINS.forEach((t) => { if (t.platform && !values.includes(t.platform)) values.push(t.platform); });
    return values.sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  }

  function renderSelectList(container, entries, selected, onPick) {
    if (!container) return;
    container.innerHTML = entries.map((entry) => `<button type="button" class="date-option${entry.value === selected ? " selected" : ""}" data-value="${esc(entry.value)}">${esc(entry.label)}</button>`).join("");
    container.querySelectorAll("button").forEach((button) => {
      button.addEventListener("click", () => onPick(button.dataset.value));
    });
  }

  function renderPlatformMenu() {
    const entries = [{ value: "ALL", label: "全部站台" }].concat(allPlatforms().map((p) => ({ value: p, label: `${p} 站台` })));
    renderSelectList(platformList, entries, state.platform, (value) => {
      state.platform = value;
      $("platformLabel").textContent = value === "ALL" ? "全部站台" : `${value} 站台`;
      closePlatformMenu();
      render();
    });
  }

  function renderBureauMenu() {
    if (!bureauList) return;
    const keyword = ($("bureauSearch").value || "").trim();
    const list = [{ value: "ALL", label: "全部路局" }].concat(allBureaus().map((b) => ({ value: b, label: b })));
    const filtered = list.filter((item) => !keyword || item.label.includes(keyword));
    bureauList.innerHTML = filtered.length ? filtered.map((item) => `<button type="button" class="station-option${item.value === state.bureau ? " active" : ""}" data-value="${esc(item.value)}">${esc(item.label)}</button>`).join("") : '<div class="menu-empty">没有匹配的路局</div>';
    bureauList.querySelectorAll("button").forEach((button) => {
      button.addEventListener("click", () => {
        state.bureau = button.dataset.value;
        $("bureauLabel").textContent = state.bureau === "ALL" ? "全部路局" : state.bureau;
        closeBureauMenu();
        render();
      });
    });
  }

  function closeBureauMenu() {
    $("bureauMenu").classList.remove("open");
    $("bureauBtn").setAttribute("aria-expanded", "false");
  }
  function closePlatformMenu() {
    $("platformMenu").hidden = true;
    $("platformBtn").setAttribute("aria-expanded", "false");
  }
  function closeDateMenu() {
    $("dateMenu").hidden = true;
    $("dateBtn").setAttribute("aria-expanded", "false");
  }
  function closeTimeMenu() {
    $("timeMenu").hidden = true;
    $("timeStartBtn").classList.remove("active");
    $("timeEndBtn").classList.remove("active");
    $("timeStartBtn").setAttribute("aria-expanded", "false");
    $("timeEndBtn").setAttribute("aria-expanded", "false");
  }
  function closeTrainPrefixMenu() {
    $("trainPrefixMenu").classList.remove("open");
    $("trainPrefixBtn").setAttribute("aria-expanded", "false");
  }
  function closeAllMenus(except) {
    if (except !== "bureau") closeBureauMenu();
    if (except !== "platform") closePlatformMenu();
    if (except !== "date") closeDateMenu();
    if (except !== "time") closeTimeMenu();
    if (except !== "prefix") closeTrainPrefixMenu();
  }

  function layoutDateMenu() {
    const dateField = $("dateField");
    const stationField = document.querySelector(".station-query-field");
    const dateMenu = $("dateMenu");
    if (!dateField || !dateMenu) return;
    const minWidth = 206;
    const d = dateField.getBoundingClientRect();
    const s = stationField ? stationField.getBoundingClientRect() : null;
    const visible = s && s.width > 0 && getComputedStyle(stationField).display !== "none";
    const mobile = window.innerWidth <= 720;
    const sameRow = visible && !mobile && Math.abs((s.top + s.height / 2) - (d.top + d.height / 2)) < 24;
    const combined = sameRow ? Math.round(s.right - d.left) : 0;
    const width = d.width >= minWidth ? Math.round(d.width) : (combined || minWidth);
    dateMenu.style.width = Math.max(minWidth, width) + "px";
  }

  function renderDateMenu() {
    layoutDateMenu();
    const dates = TAGS.map((tag) => ({ tag, iso: tagToIso(tag), label: tagLabel(tag) })).sort((a, b) => a.tag.localeCompare(b.tag));
    const months = [];
    dates.forEach((d) => { const m = d.iso.slice(0, 7); if (!months.includes(m)) months.push(m); });
    if (!dateDraftMonth || !months.includes(dateDraftMonth)) dateDraftMonth = DATE.slice(0, 7) || months[0] || "";
    $("monthList").innerHTML = months.map((m) => `<button type="button" class="date-option${m === dateDraftMonth ? " selected" : ""}" data-month="${m}">${Number(m.slice(5, 7))}月</button>`).join("");
    $("monthList").querySelectorAll("button").forEach((btn) => btn.addEventListener("click", () => { dateDraftMonth = btn.dataset.month; renderDateMenu(); }));
    const days = dates.filter((d) => d.iso.slice(0, 7) === dateDraftMonth);
    $("dayList").innerHTML = days.map((d) => `<button type="button" class="date-option${d.iso === DATE ? " selected" : ""}" data-tag="${d.tag}">${Number(d.iso.slice(8, 10))}日</button>`).join("");
    $("dayList").querySelectorAll("button").forEach((btn) => btn.addEventListener("click", () => {
      const tag = btn.dataset.tag;
      if (tag === (PAGE.tag || DATE.replace(/-/g, ""))) { closeDateMenu(); return; }
      location.href = `./njn_${tag}.html`;
    }));
  }

  function updateDateStepButtons() {
    const idx = TAGS.indexOf(PAGE.tag || DATE.replace(/-/g, ""));
    $("datePrevBtn").disabled = idx <= 0;
    $("dateNextBtn").disabled = idx < 0 || idx >= TAGS.length - 1;
    $("datePrevBtn").onclick = () => { if (idx > 0) location.href = `./njn_${TAGS[idx - 1]}.html`; };
    $("dateNextBtn").onclick = () => { if (idx >= 0 && idx < TAGS.length - 1) location.href = `./njn_${TAGS[idx + 1]}.html`; };
  }

  function renderTimePicker() {
    hourList.innerHTML = Array.from({ length: 24 }, (_, h) => {
      const value = String(h).padStart(2, "0");
      const current = (state[timeTarget] || "00:00").split(":")[0];
      return `<button type="button" class="time-option${value === current ? " selected" : ""}" data-value="${value}">${value}</button>`;
    }).join("");
    minuteList.innerHTML = Array.from({ length: 60 }, (_, m) => {
      const value = String(m).padStart(2, "0");
      const current = (state[timeTarget] || "00:00").split(":")[1];
      return `<button type="button" class="time-option${value === current ? " selected" : ""}" data-value="${value}">${value}</button>`;
    }).join("");
    hourList.querySelectorAll("button").forEach((btn) => btn.addEventListener("click", () => setTimePart("hour", btn.dataset.value)));
    minuteList.querySelectorAll("button").forEach((btn) => btn.addEventListener("click", () => setTimePart("minute", btn.dataset.value)));
  }

  function setTimePart(part, value) {
    const parts = (state[timeTarget] || "00:00").split(":");
    if (part === "hour") parts[0] = value; else parts[1] = value;
    state[timeTarget] = `${parts[0]}:${parts[1]}`;
    $("timeStartLabel").textContent = state.start;
    $("timeEndLabel").textContent = state.end;
    hourList.querySelectorAll("button").forEach((btn) => btn.classList.toggle("selected", btn.dataset.value === parts[0]));
    minuteList.querySelectorAll("button").forEach((btn) => btn.classList.toggle("selected", btn.dataset.value === parts[1]));
    render();
  }

  function trainNoMatch(train) {
    const query = String(state.trainNumber || "").replace(/[^0-9]/g, "");
    if (!query) return true;
    const codes = Array.isArray(train.allCodes) && train.allCodes.length ? train.allCodes : [train.code];
    return codes.some((code) => {
      const match = String(code || "").match(/^([A-Za-z]+)(\d+)$/);
      if (!match) return false;
      return match[1].toUpperCase() === state.trainPrefix && match[2].replace(/^0+/, "") === query.replace(/^0+/, "");
    });
  }

  function eventMinute(train) {
    return toMin(train.arrive || train.depart);
  }

  function timeInterval(train) {
    const arr = toMin(train.arrive);
    const dep = toMin(train.depart);
    if (arr === null && dep === null) return null;
    return [arr === null ? dep : arr, dep === null ? arr : dep];
  }

  function passesFilters(train, skipTime) {
    if (!state.trainTypes.has(train.type)) return false;
    if (!state.stopTypes.has(stopStatus(train))) return false;
    if (!trainNoMatch(train)) return false;
    if (state.bureau !== "ALL" && bureauShort(train.bureauName) !== state.bureau) return false;
    if (state.platform !== "ALL" && String(train.platform || "") !== String(state.platform)) return false;
    const q = state.stationQuery.trim();
    if (q) {
      const stations = Array.isArray(train.stopStations) ? train.stopStations : [train.origin, "南京南", train.destination].filter(Boolean);
      if (!stations.some((s) => String(s).includes(q))) return false;
    }
    if (!skipTime) {
      const noTime = state.start === "00:00" && state.end === "23:59";
      if (!noTime) {
        const interval = timeInterval(train);
        if (!interval) return false;
        const start = toMin(state.start) ?? 0;
        let end = toMin(state.end) ?? 24 * 60;
        if (state.start && state.end && end < start) end += 24 * 60;
        if (interval[1] < start || interval[0] > end) return false;
      }
    }
    return true;
  }

  function filteredTrains() {
    const list = TRAINS.filter((t) => passesFilters(t, false));
    list.sort((a, b) => {
      const ma = eventMinute(a);
      const mb = eventMinute(b);
      if (ma === null && mb === null) return a.code.localeCompare(b.code);
      if (ma === null) return 1;
      if (mb === null) return -1;
      const diff = state.sortOrder === "desc" ? mb - ma : ma - mb;
      return diff || a.code.localeCompare(b.code);
    });
    return list;
  }

  function nextBoardReference() {
    const custom = !(state.start === "00:00" && state.end === "23:59");
    if (custom) return toMin(state.start) || 0;
    return isTodayPage() ? nowMinutes() : 0;
  }

  function renderNextBoard() {
    const el = $("nextBoard");
    if (state.trainNumber.trim()) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    el.hidden = false;
    const reference = nextBoardReference();
    const rows = { arrive: [], cross: [], depart: [] };
    TRAINS.forEach((train) => {
      if (!passesFilters(train, true)) return;
      if (isCross(train)) {
        const t = eventMinute(train);
        if (t !== null && t >= reference) rows.cross.push({ train, time: t, platform: train.platform });
        return;
      }
      if (train.role !== "origin" && train.arrive) {
        const t = toMin(train.arrive);
        if (t !== null && t >= reference) rows.arrive.push({ train, time: t, platform: train.platform });
      }
      if (train.role !== "dest" && train.depart) {
        const t = toMin(train.depart);
        if (t !== null && t >= reference) rows.depart.push({ train, time: t, platform: train.platform });
      }
    });
    Object.values(rows).forEach((list) => list.sort((a, b) => a.time - b.time || a.train.code.localeCompare(b.train.code)));
    const clockLabel = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const itemHTML = (entry) => `
      <button type="button" class="next-item" data-code="${esc(entry.train.code)}">
        <span class="next-code">${esc(entry.train.code)}</span>
        <span class="next-meta">
          <span class="next-time">${clockLabel(entry.time)}</span>
          <span class="next-platform">${entry.platform ? `${esc(entry.platform)}站台` : "待公布"}</span>
        </span>
      </button>`;
    const rowHTML = (label, list, dotClass) => `
      <div class="next-row">
        <div class="next-row-label"><span class="next-dot ${dotClass}"></span>${label}</div>
        <div class="next-items">${list.length ? list.slice(0, 6).map(itemHTML).join("") : '<div class="next-empty">无</div>'}</div>
      </div>`;
    const prefix = isTodayPage() ? "即将" : "当日";
    el.innerHTML = rowHTML(`${prefix}进站`, rows.arrive, "stop") + rowHTML(`${prefix}跨越`, rows.cross, "pass") + rowHTML(`${prefix}出站`, rows.depart, "out");
  }

  function tagsHTML(train) {
    const tags = [`<span class="train-tag status ${stopStatus(train)}">${statusLabel(train)}</span>`];
    tags.push(`<span class="train-tag role ${esc(train.role || "through")}">${roleLabel(train.role)}</span>`);
    if (train.crossDay) tags.push('<span class="train-tag crossday">跨日</span>');
    if (train.detailSource === "history_fallback") tags.push('<span class="train-tag fallback">时刻补全</span>');
    return `<div class="train-tags">${tags.join("")}</div>`;
  }

  function cardHTML(train) {
    let timeHTML = "";
    if (train.role === "origin") {
      timeHTML = `<span class="time-main">${esc(fmtTime(train.depart, train.departDay))}</span><span class="time-kind-label">始发</span>`;
    } else if (train.role === "dest") {
      timeHTML = `<span class="time-main">${esc(fmtTime(train.arrive, train.arriveDay))}</span><span class="time-kind-label">终到</span>`;
    } else {
      timeHTML = `<span class="time-main">${esc(fmtTime(train.arrive, train.arriveDay))}–${esc(fmtTime(train.depart, train.departDay))}</span>`;
    }
    const prev = train.prevStation ? `上一站 ${esc(train.prevStation)}` : (train.role === "origin" ? "始发站" : "上一站 待补全");
    const next = train.nextStation ? `下一站 ${esc(train.nextStation)}` : (train.role === "dest" ? "终到站" : "下一站 待补全");
    const note = train.role === "origin" ? "始发" : train.role === "dest" ? "终到" : (() => {
      const a = toMin(train.arrive); const d = toMin(train.depart);
      return a !== null && d !== null && d >= a ? `停 ${d - a} 分` : "途经";
    })();
    const selected = state.selected === train.code ? " selected" : "";
    return `
      <article class="train-card${selected}" data-code="${esc(train.code)}" tabindex="0" role="button" aria-label="${esc(train.code)} ${esc(train.origin)}到${esc(train.destination)}，${esc(train.arrive || train.depart)}，${platformText(train)}">
        <div class="card-top">
          <div class="code-block">
            <div class="code${String(train.code).length > 10 ? " code-long" : ""}">${esc(train.code)}</div>
            ${tagsHTML(train)}
          </div>
          <div class="od">${esc(train.origin)}<span class="arrow">→</span>${esc(train.destination)}</div>
        </div>
        <div class="card-mid">
          <div class="time-line">${timeHTML}</div>
          <div class="card-platform${train.platform ? "" : " unknown"}">${platformText(train)}</div>
        </div>
        <div class="card-meta">
          <span class="meta-item"><span class="meta-k">路局</span><span class="meta-v">${esc(bureauShort(train.bureauName) || "待公布")}</span></span>
          <span class="meta-item"><span class="meta-k">${prev}</span></span>
          <span class="meta-item"><span class="meta-k">${next}</span></span>
        </div>
        <div class="card-bottom${train.emu && train.emu.length ? "" : " unknown"}">
          <span class="emu-line">车底 ${esc(emuText(train))}</span>
          <span class="card-note">${note}</span>
        </div>
      </article>`;
  }

  function renderStats(list) {
    const roles = { origin: 0, through: 0, dest: 0 };
    let first = null;
    let last = null;
    list.forEach((t) => {
      roles[t.role] = (roles[t.role] || 0) + 1;
      const m = eventMinute(t);
      if (m !== null) {
        if (first === null || m < first) first = m;
        if (last === null || m > last) last = m;
      }
    });
    const clock = (m) => (m === null ? "—" : `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
    $("statTotal").textContent = `共 ${list.length} 趟`;
    $("statDetail").textContent = `始发 ${roles.origin} / 途经 ${roles.through} / 终到 ${roles.dest} · 首班 ${clock(first)} / 末班 ${clock(last)}`;
    $("mobileTotal").textContent = `共 ${list.length} 趟`;
    $("mobileDetail").textContent = `始发 ${roles.origin} · 途经 ${roles.through} · 终到 ${roles.dest}`;
    $("liveStatus").textContent = list.length ? `共 ${list.length} 趟车` : "当前筛选没有车次";
  }

  function syncNowButton() {
    const btn = $("nowBtn");
    btn.disabled = !isTodayPage();
    btn.setAttribute("aria-disabled", String(!isTodayPage()));
    btn.title = isTodayPage() ? "跳到当前时刻" : "仅今天可用";
  }

  function render() {
    if (!DATE) {
      $("dataNotice").hidden = false;
      $("dataNotice").textContent = "还没有生成页面数据，请先完成采集与构建。";
      $("list").innerHTML = "";
      $("empty").hidden = false;
      return;
    }
    const list = filteredTrains();
    renderStats(list);
    syncNowButton();
    updateDateStepButtons();
    $("dateLabel").textContent = tagLabel(PAGE.tag || DATE.replace(/-/g, ""));
    renderNextBoard();
    $("list").innerHTML = list.map(cardHTML).join("");
    $("list").hidden = list.length === 0;
    $("empty").hidden = list.length > 0;
    const exact = list.length === 0 && state.trainNumber.trim() ? TRAINS.find(trainNoMatch) : null;
    const direct = $("emptyDirect");
    if (exact) {
      direct.hidden = false;
      direct.textContent = `打开 ${exact.code} 全程详情`;
      direct.dataset.code = exact.code;
    } else {
      direct.hidden = true;
      direct.textContent = "";
      delete direct.dataset.code;
    }
  }

  function getAllCodes(train) {
    return Array.isArray(train.allCodes) && train.allCodes.length ? train.allCodes : [train.code];
  }

  function loadDetails() {
    if (DETAIL_DOC) return Promise.resolve(DETAIL_DOC);
    if (detailPromise) return detailPromise;
    const tag = PAGE.tag || DATE.replace(/-/g, "");
    detailPromise = fetch(`./detail_${tag}.json`, { cache: "no-store" })
      .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); })
      .then((doc) => { DETAIL_DOC = doc; return doc; })
      .catch(() => ({ details: {} }));
    return detailPromise;
  }

  function historyHTML(records, train) {
    if (!records || !records.length) return '<div class="fold-empty">暂无历史车底记录</div>';
    return `<div class="emu-history">${records.map((rec) => {
      const current = rec.date === train.runDate || rec.serviceDay === train.serviceDay;
      const emu = (rec.emu || []).join(" & ") || "待公布";
      return `<div class="emu-history-row${current ? " current" : ""}"><span class="emu-history-date">${esc(rec.date || rec.serviceDay)}${current ? ' <span class="emu-current-tag">本趟</span>' : ""}</span><span class="emu-history-val">${esc(emu)}</span></div>`;
    }).join("")}</div>`;
  }

  function circulationHTML(detail) {
    const circ = detail.circulation || {};
    const nodes = circ.nodes || [];
    const sourceText = circ.source === "official" ? "官方" : circ.source === "inferred" ? "推算" : "暂缺";
    if (!nodes.length) {
      return `<div class="fold-empty">计划交路暂缺${detail.detailSource === "history_fallback" ? "（跨日车次由历史时刻表补全）" : ""}。</div>`;
    }
    const currentCodes = getAllCodes(currentDrawerTrain || {});
    return `
      <div class="circ-meta">来源：<span class="circ-source ${esc(circ.source || "")}">${sourceText}</span>${circ.refreshAtText ? ` · 更新 ${esc(circ.refreshAtText.slice(5, 16).replace("T", " "))}` : ""}</div>
      <div class="circ-chain">${nodes.map((node, idx) => {
        const isCurrent = (node.codes || []).some((c) => currentCodes.includes(c)) || (node.code && currentCodes.includes(node.code));
        const codes = (node.codes && node.codes.length ? node.codes : [node.code]).filter(Boolean).join(" / ");
        const dayText = (d) => (d > 0 ? ` · 第${d + 1}天` : "");
        const dayLabel = (node.startDay || 0) > 0 ? dayText(node.startDay) : "";
        return `<div class="circ-node${isCurrent ? " current" : ""}">
          <div class="circ-dot">${idx + 1}</div>
          <div class="circ-body">
            <div class="circ-codes">${esc(codes)}${isCurrent ? '<span class="circ-now">本车</span>' : ""}</div>
            <div class="circ-route">${esc(node.startStation || "")} <span class="circ-time">${esc(node.startTime || "")}</span> <span class="arrow">→</span> ${esc(node.endStation || "")} <span class="circ-time">${esc(node.endTime || "")}</span>${esc(dayLabel)}</div>
          </div>
        </div>`;
      }).join("")}</div>
      <div class="circ-hint">交路节点只展示车次、起终站与相对时间；节点详细经停站需要额外查询对应车次时刻数据。</div>`;
  }

  let currentDrawerTrain = null;

  function detailFallback(train) {
    return {
      code: train.code,
      detailSource: train.detailSource,
      serviceDay: train.serviceDay,
      stops: [],
      circulation: { source: null, nodes: [] },
      historyEmu: [],
      nanjing: { prevStation: train.prevStation, nextStation: train.nextStation }
    };
  }

  function timelineHTML(detail, train) {
    const stops = detail.stops || [];
    if (!stops.length) return '<div class="fold-empty">暂无完整经停站信息。</div>';
    return stops.map((stop) => {
      const isQuery = stop.station === "南京南";
      const isTerminal = stop.isStart || stop.isEnd;
      const dotClass = isTerminal ? "terminal" : "stop";
      const arr = stop.arrive ? fmtOffsetTime(stop.arrive, stop.arriveDay) : "";
      const dep = stop.depart ? fmtOffsetTime(stop.depart, stop.departDay) : "";
      let main = arr || dep;
      let sub = stop.isStart ? "始发" : stop.isEnd ? "终到" : dep;
      if (stop.isStart) { main = dep; sub = "始发"; }
      else if (stop.isEnd) { main = arr; sub = "终到"; }
      else if (arr && dep) { main = arr; sub = dep; }
      const platform = stop.platform ? `${stop.platform} 站台` : "";
      const wicket = stop.wicket ? `检票口 ${stop.wicket}` : "";
      const subLine = [platform, wicket].filter(Boolean).join(" · ");
      const dwell = arr && dep ? Math.max(0, toMin(stop.depart) - toMin(stop.arrive)) : null;
      const badge = stop.isStart ? "始发" : stop.isEnd ? "终到" : "";
      return `<div class="tl-row${isQuery ? " is-query-station" : ""}"${isQuery ? ' aria-current="true"' : ""}>
        <div class="tl-time"><span class="main">${esc(main || "—")}</span><span class="sub">${esc(sub || "")}</span></div>
        <div class="tl-rail"><span class="tl-dot ${dotClass}"></span></div>
        <div class="tl-body">
          <div class="tl-station">${esc(stop.station)}${badge ? `<span class="tl-badge">${badge}</span>` : ""}${isQuery ? '<span class="tl-badge query-badge">当前站</span>' : ""}</div>
          ${subLine || dwell !== null ? `<div class="tl-sub">${esc([subLine, dwell !== null ? `停 ${dwell} 分` : ""].filter(Boolean).join(" · "))}</div>` : ""}
        </div>
      </div>`;
    }).join("");
  }

  function openDrawer(code) {
    const train = TRAINS.find((t) => t.code === code);
    if (!train) return;
    currentDrawerTrain = train;
    state.selected = code;
    render();
    const drawer = $("drawer");
    $("drawerCode").textContent = train.code;
    $("drawerOd").innerHTML = `${esc(train.origin)} <span class="t">→</span> ${esc(train.destination)}`;
    $("drawerEmu").textContent = `车底：${emuText(train)}`;
    $("drawerMeta").innerHTML = [
      ["站台", train.platform ? `${train.platform} 站台` : "待公布"],
      ["检票口", train.wicket || "待公布"],
      ["路局", bureauShort(train.bureauName) || "待公布"],
      ["上一站", train.prevStation || (train.role === "origin" ? "始发站" : "待补全")],
      ["下一站", train.nextStation || (train.role === "dest" ? "终到站" : "待补全")],
      ["车型", (train.referenceModels || []).join(" / ") || "待公布"]
    ].map(([k, v]) => `<div class="drawer-meta-item"><span class="dm-k">${esc(k)}</span><span class="dm-v">${esc(v)}</span></div>`).join("");
    $("timelineFold").open = true;
    $("circulationFold").open = false;
    $("historyFold").open = false;
    $("timeline").innerHTML = '<div class="fold-empty">正在读取详情…</div>';
    $("timelineCount").textContent = "";
    $("circSummary").textContent = "";
    $("historyCount").textContent = "";
    $("circulationBody").innerHTML = '<div class="fold-empty">正在读取交路…</div>';
    $("historyBody").innerHTML = '<div class="fold-empty">正在读取历史车底…</div>';
    drawer.classList.add("open");
    drawer.inert = false;
    drawer.setAttribute("aria-hidden", "false");
    document.body.classList.add("drawer-open");
    loadDetails().then((doc) => {
      if (currentDrawerTrain !== train) return;
      const detail = (doc.details || {})[train.code] || detailFallback(train);
      $("timeline").innerHTML = timelineHTML(detail, train);
      $("timelineCount").textContent = detail.stops && detail.stops.length ? `${detail.stops.length} 站` : "暂无";
      $("circulationBody").innerHTML = circulationHTML(detail);
      const nodes = (detail.circulation || {}).nodes || [];
      const source = (detail.circulation || {}).source;
      $("circSummary").textContent = nodes.length ? `${source === "official" ? "官方" : source === "inferred" ? "推算" : "未知"} · ${nodes.length} 节点` : "暂缺";
      $("historyBody").innerHTML = historyHTML(detail.historyEmu || [], train);
      $("historyCount").textContent = (detail.historyEmu || []).length ? `${(detail.historyEmu || []).length} 条` : "暂无";
      if (detail.startStation && detail.endStation) {
        $("drawerOd").innerHTML = `${esc(detail.startStation)}${detail.startTime ? ` <span class="t">${esc(detail.startTime)}</span>` : ""} <span class="t">→</span> ${esc(detail.endStation)}${detail.endTime ? ` <span class="t">${esc(detail.endTime)}</span>` : ""}`;
      }
      if (detail.nanjing && detail.nanjing.wicket && !train.wicket) {
        train.wicket = detail.nanjing.wicket;
      }
    });
    setTimeout(() => $("drawerClose").focus(), 50);
  }

  function closeDrawer() {
    const drawer = $("drawer");
    if (!drawer.classList.contains("open")) return;
    drawer.classList.remove("open");
    drawer.inert = true;
    drawer.setAttribute("aria-hidden", "true");
    document.body.classList.remove("drawer-open");
    state.selected = null;
    currentDrawerTrain = null;
    render();
  }

  function resetAll() {
    state.stationQuery = "";
    state.bureau = "ALL";
    state.platform = "ALL";
    state.stopTypes = new Set(["stop", "pass"]);
    state.trainTypes = new Set(["G", "D", "C"]);
    state.start = "00:00";
    state.end = "23:59";
    state.sortOrder = "asc";
    state.trainPrefix = "G";
    state.trainNumber = "";
    $("stationQuery").value = "";
    if (stationSuggestMenu) { stationSuggestMenu.hidden = true; stationSuggestMenu.innerHTML = ""; }
    $("bureauSearch").value = "";
    $("bureauLabel").textContent = "全部路局";
    $("platformLabel").textContent = "全部站台";
    $("trainPrefixLabel").textContent = "G";
    $("trainNumber").value = "";
    $("timeStartLabel").textContent = state.start;
    $("timeEndLabel").textContent = state.end;
    document.querySelectorAll("#stopSeg button").forEach((b) => { b.classList.add("active"); b.setAttribute("aria-pressed", "true"); });
    document.querySelectorAll("#trainTypeChips button").forEach((b) => { b.classList.add("active"); b.setAttribute("aria-pressed", "true"); });
    $("sortAscBtn").classList.add("active"); $("sortDescBtn").classList.remove("active");
    $("sortAscBtn").setAttribute("aria-pressed", "true"); $("sortDescBtn").setAttribute("aria-pressed", "false");
    renderBureauMenu();
    renderPlatformMenu();
    render();
  }

  function bindEvents() {
    $("stationQuery").addEventListener("input", (e) => { state.stationQuery = e.target.value; renderStationSuggestions(); render(); });
    $("stationQuery").addEventListener("focus", () => { if (String($("stationQuery").value || "").trim()) renderStationSuggestions(); });
    $("stationQuery").addEventListener("keydown", (e) => { if (e.key === "Escape") { if (stationSuggestMenu) stationSuggestMenu.hidden = true; $("stationQuery").blur(); } });
    $("resetBtn").addEventListener("click", resetAll);
    $("emptyReset").addEventListener("click", resetAll);
    $("emptyDirect").addEventListener("click", () => { if ($("emptyDirect").dataset.code) openDrawer($("emptyDirect").dataset.code); });
    $("filterToggle").addEventListener("click", () => {
      const card = $("controlCard");
      const open = !card.classList.contains("filter-open");
      card.classList.toggle("filter-open", open);
      $("filterToggle").classList.toggle("active", open);
      $("filterToggle").setAttribute("aria-expanded", String(open));
      $("filterToggle").textContent = open ? "收起" : "筛选";
      if (!open) closeAllMenus();
    });

    $("dateBtn").addEventListener("click", (e) => { e.stopPropagation(); const open = $("dateMenu").hidden; closeAllMenus("date"); $("dateMenu").hidden = !open; $("dateBtn").setAttribute("aria-expanded", String(open)); if (open) renderDateMenu(); });
    $("dateMenuClose").addEventListener("click", closeDateMenu);

    $("bureauBtn").addEventListener("click", (e) => { e.stopPropagation(); const open = !$("bureauMenu").classList.contains("open"); closeAllMenus("bureau"); $("bureauMenu").classList.toggle("open", open); $("bureauBtn").setAttribute("aria-expanded", String(open)); if (open) { $("bureauSearch").value = ""; renderBureauMenu(); } });
    $("bureauMenuClose").addEventListener("click", closeBureauMenu);
    $("bureauSearch").addEventListener("input", renderBureauMenu);

    $("platformBtn").addEventListener("click", (e) => { e.stopPropagation(); const open = $("platformMenu").hidden; closeAllMenus("platform"); $("platformMenu").hidden = !open; $("platformBtn").setAttribute("aria-expanded", String(open)); if (open) renderPlatformMenu(); });
    $("platformMenuClose").addEventListener("click", closePlatformMenu);

    $("stopSeg").querySelectorAll("button").forEach((btn) => btn.addEventListener("click", () => {
      const value = btn.dataset.value;
      if (state.stopTypes.has(value)) state.stopTypes.delete(value); else state.stopTypes.add(value);
      btn.classList.toggle("active", state.stopTypes.has(value));
      btn.setAttribute("aria-pressed", String(state.stopTypes.has(value)));
      render();
    }));

    $("trainTypeChips").querySelectorAll("button").forEach((btn) => btn.addEventListener("click", () => {
      const value = btn.dataset.value;
      if (state.trainTypes.has(value)) state.trainTypes.delete(value); else state.trainTypes.add(value);
      btn.classList.toggle("active", state.trainTypes.has(value));
      btn.setAttribute("aria-pressed", String(state.trainTypes.has(value)));
      render();
    }));

    $("nowBtn").addEventListener("click", () => {
      if (!isTodayPage()) return;
      const now = new Date();
      state.start = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      state.end = "23:59";
      $("timeStartLabel").textContent = state.start;
      $("timeEndLabel").textContent = state.end;
      render();
    });
    $("allDayBtn").addEventListener("click", () => { state.start = "00:00"; state.end = "23:59"; $("timeStartLabel").textContent = state.start; $("timeEndLabel").textContent = state.end; render(); });
    $("sortAscBtn").addEventListener("click", () => { state.sortOrder = "asc"; $("sortAscBtn").classList.add("active"); $("sortDescBtn").classList.remove("active"); $("sortAscBtn").setAttribute("aria-pressed", "true"); $("sortDescBtn").setAttribute("aria-pressed", "false"); render(); });
    $("sortDescBtn").addEventListener("click", () => { state.sortOrder = "desc"; $("sortDescBtn").classList.add("active"); $("sortAscBtn").classList.remove("active"); $("sortDescBtn").setAttribute("aria-pressed", "true"); $("sortAscBtn").setAttribute("aria-pressed", "false"); render(); });

    const openTime = (target, button) => {
      timeTarget = target;
      const open = $("timeMenu").hidden || !button.classList.contains("active");
      closeAllMenus("time");
      if (!open) return;
      $("timeMenuTitle").textContent = target === "start" ? "开始时间" : "结束时间";
      renderTimePicker();
      $("timeMenu").hidden = false;
      button.classList.add("active");
      button.setAttribute("aria-expanded", "true");
    };
    $("timeStartBtn").addEventListener("click", (e) => { e.stopPropagation(); openTime("start", $("timeStartBtn")); });
    $("timeEndBtn").addEventListener("click", (e) => { e.stopPropagation(); openTime("end", $("timeEndBtn")); });
    $("timeMenuClose").addEventListener("click", closeTimeMenu);

    $("trainPrefixBtn").addEventListener("click", (e) => { e.stopPropagation(); const open = !$("trainPrefixMenu").classList.contains("open"); closeAllMenus("prefix"); $("trainPrefixMenu").classList.toggle("open", open); $("trainPrefixBtn").setAttribute("aria-expanded", String(open)); });
    $("trainPrefixMenu").querySelectorAll("button").forEach((btn) => btn.addEventListener("click", () => {
      state.trainPrefix = btn.dataset.prefix;
      $("trainPrefixLabel").textContent = state.trainPrefix;
      $("trainPrefixMenu").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
      closeTrainPrefixMenu();
      render();
    }));
    $("trainNumber").addEventListener("input", (e) => { state.trainNumber = e.target.value.replace(/[^0-9]/g, "").slice(0, 4); e.target.value = state.trainNumber; render(); });
    $("trainConfirm").addEventListener("click", () => { state.trainNumber = $("trainNumber").value.replace(/[^0-9]/g, ""); render(); });
    $("trainClear").addEventListener("click", () => { state.trainNumber = ""; $("trainNumber").value = ""; render(); });

    $("list").addEventListener("click", (e) => { const card = e.target.closest(".train-card"); if (card) openDrawer(card.dataset.code); });
    $("list").addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== " ") return; const card = e.target.closest(".train-card"); if (card) { e.preventDefault(); openDrawer(card.dataset.code); } });
    $("nextBoard").addEventListener("click", (e) => { const btn = e.target.closest(".next-item"); if (btn) openDrawer(btn.dataset.code); });
    $("drawerClose").addEventListener("click", closeDrawer);
    window.addEventListener("resize", () => { if (!$("dateMenu").hidden) layoutDateMenu(); });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".date-field")) closeDateMenu();
      if (!e.target.closest(".platform-field")) closePlatformMenu();
      if (!e.target.closest(".bureau-field")) closeBureauMenu();
      if (!e.target.closest(".time-field")) closeTimeMenu();
      if (!e.target.closest(".train-prefix-picker")) closeTrainPrefixMenu();
      if (!e.target.closest(".station-query-field") && stationSuggestMenu) { stationSuggestMenu.hidden = true; $("stationQuery").setAttribute("aria-expanded", "false"); }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeAllMenus(); if ($("drawer").classList.contains("open")) closeDrawer(); } });

    $("helpBtn").addEventListener("click", () => { const dialog = $("helpDialog"); if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", ""); });
    $("helpClose").addEventListener("click", () => { const dialog = $("helpDialog"); if (typeof dialog.close === "function") dialog.close(); else dialog.removeAttribute("open"); });
    $("helpDialog").addEventListener("click", (e) => { if (e.target === $("helpDialog")) $("helpDialog").close(); });

    $("emuRefreshBtn").addEventListener("click", refreshEmu);
  }

  function refreshEmu() {
    const tag = PAGE.tag || DATE.replace(/-/g, "");
    const btn = $("emuRefreshBtn");
    btn.disabled = true;
    btn.textContent = "更新中";
    fetch(`./emu_${tag}.json?_=${Date.now()}`, { cache: "no-store" })
      .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); })
      .then((doc) => {
        const entries = doc.entries || {};
        TRAINS.forEach((train) => {
          const entry = entries[train.code];
          if (!entry) return;
          const emus = Array.isArray(entry.emu) ? entry.emu.filter(Boolean) : [];
          train.emu = emus;
          train.emuText = emus.length ? emus.join(" & ") : "待公布";
          train.emuStatus = entry.status || (emus.length ? "found" : "empty");
        });
        if (doc.generatedAt) $("emuUpdated").textContent = `车底更新 ${doc.generatedAt.slice(5, 16).replace("T", " ")}`;
        else $("emuUpdated").textContent = "已读取最新车底快照";
        render();
        if (currentDrawerTrain && $("drawer").classList.contains("open")) openDrawer(currentDrawerTrain.code);
      })
      .catch(() => { $("emuUpdated").textContent = "车底快照读取失败"; $("emuUpdated").classList.add("error"); })
      .finally(() => { btn.disabled = false; btn.textContent = "更新车底"; });
  }

  function initEmuStatus() {
    if ($("emuRefreshWrap")) $("emuRefreshWrap").hidden = false;
    const emuAt = PAGE.meta && PAGE.meta.emuUpdatedAt;
    $("emuUpdated").textContent = emuAt ? `车底更新 ${String(emuAt).slice(5, 16).replace("T", " ")}` : (TRAINS.some((t) => t.emu && t.emu.length) ? "车底按当前快照显示" : "车底未更新");
    const generated = PAGE.generatedAt ? String(PAGE.generatedAt).slice(5, 16).replace("T", " ") : "";
    if (generated) $("dataUpdated").textContent = `数据 ${generated}`;
  }

  function boot() {
    if (PAGE.meta && PAGE.meta.status === "test") {
      $("dataNotice").hidden = false;
      $("dataNotice").textContent = "测试日数据：用于上线前验证，不作为正式历史日期展示。";
    }
    if (TAGS.length === 0 && PAGE.date) TAGS.push(PAGE.date.replace(/-/g, ""));
    $("dateLabel").textContent = DATE ? tagLabel((PAGE.tag || DATE.replace(/-/g, ""))) : "未生成";
    $("timeStartLabel").textContent = state.start;
    $("timeEndLabel").textContent = state.end;
    renderBureauMenu();
    renderPlatformMenu();
    bindEvents();
    initEmuStatus();
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();