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
  let timeHour = 0;
  let timeMinute = 0;
  let timeRenderTimer = null;
  let dateDraftYear = DATE ? Number(DATE.slice(0, 4)) : new Date().getFullYear();
  let dateDraftMonth = DATE ? Number(DATE.slice(5, 7)) : new Date().getMonth() + 1;
  let dateDraftDay = DATE ? Number(DATE.slice(8, 10)) : new Date().getDate();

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
  const fmtTimeHTML = (time, day) => {
    if (!time) return "—";
    const offset = Number(day || 0);
    return offset > 0 ? `${esc(time)}<span class="daymark">+${offset}</span>` : esc(time);
  };
  const formatEmuValues = (values) => {
    const parts = (Array.isArray(values) ? values : String(values || "").split("&")).map((v) => String(v || "").trim()).filter(Boolean);
    if (!parts.length) return "UNKNOWN";
    const parsed = parts.map((p) => p.match(/^(.+)-([0-9]+)$/));
    if (parsed.every(Boolean) && parsed.every((p) => p[1] === parsed[0][1])) {
      return `${parsed[0][1]}-${parsed.map((p) => p[2]).join("&")}`;
    }
    return parts.join("&");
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
  const platformText = (train) => (train.platform ? `${train.platform} 站台` : "UNKNOWN");
  const emuText = (train) => formatEmuValues(train.emu);
  const roleLabel = (role) => (role === "origin" ? "始发" : role === "dest" ? "终到" : "途经");
  const statusLabel = (train) => (isCross(train) ? "跨站" : "停站");
  const fmtOffsetTime = (time, day) => (time ? `${time}${day > 0 ? `+${day}` : ""}` : "");

  const hourList = $("hourList");
  const minuteList = $("minuteList");
  const bureauList = $("bureauList");
  const platformList = $("platformList");
  const stationSuggestMenu = $("stationSuggestMenu");
  const stationSuggestList = $("stationSuggestList");
  const pad2 = (value) => String(value).padStart(2, "0");

  function bureauShort(name) {
    return String(name || "").replace(/集团$/g, "").trim();
  }

  const BUREAU_ABBR = {
    "哈尔滨局": "哈局", "沈阳局": "沈局", "北京局": "京局", "太原局": "太局",
    "呼和浩特局": "呼局", "郑州局": "郑局", "武汉局": "武局", "西安局": "西局",
    "济南局": "济局", "上海局": "上局", "南昌局": "南局", "广州局": "广局",
    "南宁局": "宁局", "成都局": "成局", "昆明局": "昆局", "兰州局": "兰局",
    "乌鲁木齐局": "乌局", "青藏": "青藏"
  };

  function bureauDetailText(train) {
    const bureau = bureauShort(train.bureauName);
    if (!bureau) return "UNKNOWN";
    const prefix = BUREAU_ABBR[bureau] || bureau;
    const dep = String(train.trainDepartment || "").trim();
    if (!dep) return prefix;
    const place = dep.replace(/(动车客车段|动车段|车辆段|动车所)$/g, "").trim();
    return place ? `${prefix}${place}段` : prefix;
  }

  function allBureaus() {
    const values = [];
    TRAINS.forEach((t) => {
      const name = bureauShort(t.bureauName);
      if (name && !values.includes(name)) values.push(name);
    });
    return values.sort((a, b) => {
      if (a === "上海局") return -1;
      if (b === "上海局") return 1;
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

  function closeStationSuggest() {
    if (!stationSuggestMenu) return;
    stationSuggestMenu.hidden = true;
    $("stationQuery").setAttribute("aria-expanded", "false");
  }

  function renderStationSuggestions() {
    if (!stationSuggestMenu || !stationSuggestList) return;
    const keyword = String(state.stationQuery || "").trim();
    if (!keyword) {
      stationSuggestList.innerHTML = "";
      closeStationSuggest();
      return;
    }
    const matches = allStations().filter((item) => item.name.includes(keyword));
    if (!matches.length) {
      stationSuggestList.innerHTML = "";
      closeStationSuggest();
      return;
    }
    stationSuggestList.innerHTML = matches.map((item) => `<button type="button" class="station-option station-suggest-option" role="option" data-station="${esc(item.name)}">${esc(item.name)}</button>`).join("");
    stationSuggestMenu.hidden = false;
    $("stationQuery").setAttribute("aria-expanded", "true");
    stationSuggestList.querySelectorAll("button").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        state.stationQuery = button.dataset.station;
        $("stationQuery").value = state.stationQuery;
        closeStationSuggest();
        render();
      });
    });
    setTimeout(updateTimeScrollbars, 0);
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
    setTimeout(updateTimeScrollbars, 0);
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
    setTimeout(updateTimeScrollbars, 0);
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
    if (except !== "suggest") closeStationSuggest();
  }

  function centerActive(list, selector) {
    if (!list) return;
    const active = list.querySelector(`${selector}.selected, ${selector}.active`);
    if (!active) return;
    const ar = active.getBoundingClientRect();
    const lr = list.getBoundingClientRect();
    list.scrollTop = Math.round(list.scrollTop + ar.top - lr.top - (lr.height - ar.height) / 2);
    list.scrollTop = Math.round(list.scrollTop);
    updateTimeScrollbars();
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

  function dataDateKeys() {
    return TAGS.map(tagToIso).sort();
  }

  function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  function availableDays(year, month) {
    return dataDateKeys()
      .filter((key) => Number(key.slice(0, 4)) === year && Number(key.slice(5, 7)) === month)
      .map((key) => Number(key.slice(8, 10)));
  }

  function nearestDay(days, target) {
    return days.reduce((best, day) => (Math.abs(day - target) < Math.abs(best - target) ? day : best), days[0]);
  }

  function yearForMonth(month) {
    const years = dataDateKeys().filter((key) => Number(key.slice(5, 7)) === month).map((key) => Number(key.slice(0, 4)));
    if (!years.length) return dateDraftYear;
    return years.includes(dateDraftYear) ? dateDraftYear : years[0];
  }

  function dateOptionHTML(value, enabled) {
    const attrs = enabled ? "" : ' disabled aria-disabled="true"';
    return `<button type="button" class="date-option" role="option" data-value="${value}"${attrs}>${pad2(value)}</button>`;
  }

  function buildMonthList() {
    const months = new Set(dataDateKeys().map((key) => Number(key.slice(5, 7))));
    $("monthList").innerHTML = Array.from({ length: 12 }, (_, i) => dateOptionHTML(i + 1, months.has(i + 1))).join("");
  }

  function buildDayList() {
    const days = new Set(availableDays(dateDraftYear, dateDraftMonth));
    $("dayList").innerHTML = Array.from({ length: daysInMonth(dateDraftYear, dateDraftMonth) }, (_, i) => dateOptionHTML(i + 1, days.has(i + 1))).join("");
  }

  function bindSingleWheel(list, selector, step) {
    let accumulated = 0;
    list.addEventListener("wheel", (event) => {
      if (!event.deltaY || list.scrollHeight <= list.clientHeight) return;
      event.preventDefault();
      event.stopPropagation();
      accumulated += event.deltaY;
      const threshold = event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 25;
      if (Math.abs(accumulated) < threshold) return;
      const direction = accumulated > 0 ? 1 : -1;
      accumulated = 0;
      const rowHeight = list.querySelector(selector)?.offsetHeight || 30;
      const maxTop = list.scrollHeight - list.clientHeight;
      list.scrollTop = Math.round(Math.max(0, Math.min(maxTop, list.scrollTop + direction * rowHeight * step)));
    }, { passive: false });
  }

  function bindDateWheel(list, part) {
    bindSingleWheel(list, ".date-option", part === "month" ? 1 : 3);
  }

  function buildDateLists() {
    buildMonthList();
    buildDayList();
    $("monthList").addEventListener("click", (event) => {
      const button = event.target.closest(".date-option");
      if (button && !button.disabled) selectDatePart("month", Number(button.dataset.value));
    });
    $("dayList").addEventListener("click", (event) => {
      const button = event.target.closest(".date-option");
      if (button && !button.disabled) selectDatePart("day", Number(button.dataset.value));
    });
    bindDateWheel($("monthList"), "month");
    bindDateWheel($("dayList"), "day");
  }

  function markDateOptions() {
    [$("monthList"), $("dayList")].forEach((list) => {
      const selected = list.id === "monthList" ? dateDraftMonth : dateDraftDay;
      list.querySelectorAll(".date-option").forEach((button) => {
        if (button.disabled) return;
        const isSelected = Number(button.dataset.value) === selected;
        button.classList.toggle("selected", isSelected);
        button.setAttribute("aria-selected", String(isSelected));
      });
    });
  }

  function scrollDateLists() {
    [$("monthList"), $("dayList")].forEach((list) => {
      const selected = list.id === "monthList" ? dateDraftMonth : dateDraftDay;
      const option = list.querySelector(`.date-option[data-value="${selected}"]`);
      if (!option) return;
      const top = option.offsetTop - (list.clientHeight - option.offsetHeight) / 2;
      list.scrollTop = Math.max(0, Math.min(list.scrollHeight - list.clientHeight, top));
    });
    updateTimeScrollbars();
  }

  function selectDatePart(part, value) {
    if (part === "month") {
      const year = yearForMonth(value);
      const days = availableDays(year, value);
      if (!days.length) return;
      dateDraftMonth = value;
      dateDraftYear = year;
      dateDraftDay = days.includes(dateDraftDay) ? dateDraftDay : nearestDay(days, dateDraftDay);
      buildDayList();
      markDateOptions();
      scrollDateLists();
      return;
    }
    if (!availableDays(dateDraftYear, dateDraftMonth).includes(value)) return;
    dateDraftDay = value;
    markDateOptions();
    scrollDateLists();
  }

  function openDateMenu() {
    layoutDateMenu();
    const parts = DATE.split("-").map(Number);
    dateDraftYear = parts[0] || dateDraftYear;
    dateDraftMonth = parts[1] || dateDraftMonth;
    dateDraftDay = parts[2] || dateDraftDay;
    buildMonthList();
    buildDayList();
    markDateOptions();
    closeAllMenus("date");
    closeStationSuggest();
    $("dateMenuClose").disabled = false;
    $("dateMenuClose").textContent = "完成";
    $("dateMenu").hidden = false;
    $("dateBtn").setAttribute("aria-expanded", "true");
    setTimeout(() => { scrollDateLists(); updateTimeScrollbars(); }, 0);
  }

  function closeDateMenu() {
    $("dateMenu").hidden = true;
    $("dateBtn").setAttribute("aria-expanded", "false");
    $("dateMenuClose").disabled = false;
    $("dateMenuClose").textContent = "完成";
  }

  function stepDate(delta) {
    const tags = TAGS.slice().sort();
    const idx = tags.indexOf(PAGE.tag || DATE.replace(/-/g, ""));
    const next = tags[idx + delta];
    if (next) location.href = `./njn_${next}.html`;
  }

  function updateDateStepButtons() {
    const tags = TAGS.slice().sort();
    const idx = tags.indexOf(PAGE.tag || DATE.replace(/-/g, ""));
    $("datePrevBtn").disabled = idx <= 0;
    $("dateNextBtn").disabled = idx < 0 || idx >= tags.length - 1;
  }

  function updateTimeScrollbars() {
    document.querySelectorAll(".time-scroll").forEach((scrollbar) => {
      const list = $(scrollbar.dataset.scroll);
      const thumb = scrollbar.querySelector(".time-scroll-thumb");
      if (!list || !thumb) return;
      const track = scrollbar.clientHeight;
      if (!track) return;
      const thumbHeight = Math.max(28, Math.min(track, track * list.clientHeight / list.scrollHeight));
      const maxThumb = track - thumbHeight;
      const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
      thumb.style.height = `${thumbHeight}px`;
      thumb.style.top = `${maxScroll > 0 ? list.scrollTop / maxScroll * maxThumb : 0}px`;
    });
  }

  function bindTimeScrollbar(scrollbar) {
    const list = $(scrollbar.dataset.scroll);
    const thumb = scrollbar.querySelector(".time-scroll-thumb");
    if (!list || !thumb) return;
    let dragging = false;
    let startY = 0;
    let startScroll = 0;
    let maxScroll = 0;
    thumb.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      dragging = true;
      startY = event.clientY;
      startScroll = list.scrollTop;
      maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
      thumb.classList.add("dragging");
      thumb.setPointerCapture(event.pointerId);
    });
    thumb.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const track = scrollbar.clientHeight;
      const maxThumb = Math.max(1, track - thumb.offsetHeight);
      const next = startScroll + (event.clientY - startY) / maxThumb * maxScroll;
      list.scrollTop = Math.round(Math.max(0, Math.min(maxScroll, next)));
    });
    const endDrag = (event) => {
      if (!dragging) return;
      dragging = false;
      list.scrollTop = Math.round(list.scrollTop);
      thumb.classList.remove("dragging");
      if (thumb.hasPointerCapture(event.pointerId)) thumb.releasePointerCapture(event.pointerId);
    };
    thumb.addEventListener("pointerup", endDrag);
    thumb.addEventListener("pointercancel", endDrag);
    scrollbar.addEventListener("pointerdown", (event) => {
      if (event.target === thumb) return;
      const rect = scrollbar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      const maxScrollNow = Math.max(0, list.scrollHeight - list.clientHeight);
      list.scrollTop = Math.round(Math.max(0, ratio * maxScrollNow - list.clientHeight / 2));
    });
    scrollbar.addEventListener("wheel", (event) => {
      if (!event.deltaY || list.scrollHeight <= list.clientHeight) return;
      event.preventDefault();
      event.stopPropagation();
      const rowHeight = list.querySelector(".date-option, .station-option, .time-option")?.offsetHeight || 30;
      const direction = event.deltaY > 0 ? 1 : -1;
      const maxTop = list.scrollHeight - list.clientHeight;
      list.scrollTop = Math.round(Math.max(0, Math.min(maxTop, list.scrollTop + direction * rowHeight * 3)));
    }, { passive: false });
    list.addEventListener("scroll", updateTimeScrollbars, { passive: true });
  }

  function syncTimeLabels() {
    $("timeStartLabel").textContent = state.start;
    $("timeEndLabel").textContent = state.end;
  }

  function scheduleTimeRender() {
    clearTimeout(timeRenderTimer);
    timeRenderTimer = setTimeout(() => render(), 80);
  }

  function buildTimeLists() {
    const hours = Array.from({ length: 24 }, (_, i) =>
      `<button type="button" class="time-option" role="option" data-value="${i}">${pad2(i)}</button>`
    ).join("");
    const minutes = Array.from({ length: 60 }, (_, i) =>
      `<button type="button" class="time-option" role="option" data-value="${i}">${pad2(i)}</button>`
    ).join("");
    $("hourList").innerHTML = hours;
    $("minuteList").innerHTML = minutes;
    $("hourList").querySelectorAll(".time-option").forEach((button) => {
      button.addEventListener("click", () => {
        selectTimePart("hour", Number(button.dataset.value));
        scrollSelectedTime();
      });
    });
    $("minuteList").querySelectorAll(".time-option").forEach((button) => {
      button.addEventListener("click", () => {
        selectTimePart("minute", Number(button.dataset.value));
        scrollSelectedTime();
      });
    });
    bindTimeWheel($("hourList"));
    bindTimeWheel($("minuteList"));
    document.querySelectorAll(".time-scroll").forEach(bindTimeScrollbar);
    window.addEventListener("resize", updateTimeScrollbars);
  }

  function markTimeOptions() {
    [$("hourList"), $("minuteList")].forEach((list) => {
      list.querySelectorAll(".time-option").forEach((button) => {
        const selected = Number(button.dataset.value) ===
          (list.id === "hourList" ? timeHour : timeMinute);
        button.classList.toggle("selected", selected);
        button.setAttribute("aria-selected", String(selected));
      });
    });
  }

  function scrollSelectedTime() {
    [$("hourList"), $("minuteList")].forEach((list) => {
      const value = list.id === "hourList" ? timeHour : timeMinute;
      const row = list.querySelector(`.time-option[data-value="${value}"]`);
      if (!row) return;
      const top = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
      list.scrollTop = Math.max(0, Math.min(list.scrollHeight - list.clientHeight, Math.round(top)));
      list.scrollTop = Math.round(list.scrollTop);
    });
  }

  function layoutTimeMenu() {
    const start = $("timeStartBtn");
    const end = $("timeEndBtn");
    const menu = $("timeMenu");
    if (!start || !end || !menu) return;
    const range = start.closest(".time-range");
    if (!range) return;
    const rr = range.getBoundingClientRect();
    const sr = start.getBoundingClientRect();
    const er = end.getBoundingClientRect();
    const px = (v) => `${Math.round(v * 1000) / 1000}px`;
    menu.style.left = px(sr.left - rr.left);
    menu.style.right = "auto";
    menu.style.width = px(er.right - sr.left);
  }

  function openTimePicker(kind) {
    const menu = $("timeMenu");
    if (!menu.hidden && timeTarget === kind) {
      closeTimeMenu();
      return;
    }
    closeAllMenus("time");
    timeTarget = kind;
    const [h, m] = (state[kind] || "00:00").split(":").map(Number);
    timeHour = Number.isFinite(h) ? h : 0;
    timeMinute = Number.isFinite(m) ? m : 0;
    $("timeMenuTitle").textContent = kind === "start" ? "开始时间" : "结束时间";
    $("timeStartBtn").classList.toggle("active", kind === "start");
    $("timeEndBtn").classList.toggle("active", kind === "end");
    $("timeStartBtn").setAttribute("aria-expanded", String(kind === "start"));
    $("timeEndBtn").setAttribute("aria-expanded", String(kind === "end"));
    layoutTimeMenu();
    menu.hidden = false;
    markTimeOptions();
    setTimeout(() => {
      scrollSelectedTime();
      updateTimeScrollbars();
    }, 0);
  }

  function selectTimePart(part, value) {
    if (part === "hour") {
      timeHour = Math.max(0, Math.min(23, value));
    } else {
      timeMinute = Math.max(0, Math.min(59, value));
    }
    state[timeTarget] = `${pad2(timeHour)}:${pad2(timeMinute)}`;
    syncTimeLabels();
    markTimeOptions();
    scheduleTimeRender();
  }

  function stepTime(part, delta) {
    const current = part === "hour" ? timeHour : timeMinute;
    const next = part === "hour"
      ? Math.max(0, Math.min(23, current + delta))
      : Math.max(0, Math.min(59, current + delta));
    if (next === current) return;
    selectTimePart(part, next);
    scrollSelectedTime();
  }

  function bindTimeWheel(list) {
    const part = list.id === "hourList" ? "hour" : "minute";
    let accumulated = 0;
    list.addEventListener("wheel", (event) => {
      if (!event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      accumulated += event.deltaY;
      if (Math.abs(accumulated) < 25) return;
      const direction = accumulated > 0 ? 1 : -1;
      accumulated = 0;
      const rowHeight = list.querySelector(".time-option")?.offsetHeight || 30;
      const step = part === "minute" ? 3 : 1;
      const maxTop = list.scrollHeight - list.clientHeight;
      list.scrollTop = Math.round(Math.max(0, Math.min(maxTop, list.scrollTop + direction * rowHeight * step)));
    }, { passive: false });
    list.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      stepTime(part, event.key === "ArrowDown" ? 1 : -1);
    });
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
        <span class="next-code">${esc(displayCode(entry.train))}</span>
        <span class="next-meta">
          <span class="next-time">${clockLabel(entry.time)}</span>
          <span class="next-platform">${entry.platform ? `${esc(entry.platform)}站台` : "UNKNOWN"}</span>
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
    return `<div class="train-tags">${tags.join("")}</div>`;
  }

  function cardHTML(train) {
    const pass = stopStatus(train) === "pass";
    let timeHTML = "";
    if (pass) {
      const passTime = fmtTime(train.arrive || train.depart, train.role === "origin" ? train.departDay : train.arriveDay);
      timeHTML = `<span class="est">预计跨越</span><span class="time-main">${esc(passTime || "—")}</span><span class="status-label">跨越</span>`;
    } else if (train.role === "origin") {
      timeHTML = `<span class="time-main">${esc(fmtTime(train.depart, train.departDay) || "—")}</span><span class="time-kind-label">始发</span>`;
    } else if (train.role === "dest") {
      timeHTML = `<span class="time-main">${esc(fmtTime(train.arrive, train.arriveDay) || "—")}</span><span class="time-kind-label">终到</span>`;
    } else {
      timeHTML = `<span class="time-main">${esc(fmtTime(train.arrive, train.arriveDay) || "—")}-${esc(fmtTime(train.depart, train.departDay) || "—")}</span><span class="status-label">停站</span>`;
    }
    const originTime = train.originTime ? fmtTime(train.originTime, train.originDay) : "—";
    const destTime = train.destTime ? fmtTime(train.destTime, train.destDay) : "—";
    const stationName = PAGE.station || "南京南";
    const prev = train.prevStation || (train.role === "origin" ? stationName : "—");
    const next = train.nextStation || (train.role === "dest" ? stationName : "—");
    const emuMissing = !(train.emu && train.emu.length);
    const bureau = bureauDetailText(train);
    const bureauBaseTitle = [train.bureauName, train.trainDepartment, train.passengerDepartment].filter(Boolean).join(" · ");
    const bureauTitle = !bureauBaseTitle ? "路局信息未公布" : (train.trainDepartment ? bureauBaseTitle : `${bureauBaseTitle}（担当动车段未公布）`);
    const selected = state.selected === train.code ? " selected" : "";
    const shownCode = displayCode(train);
    return `
      <article class="train-card${selected}" data-code="${esc(train.code)}" tabindex="0" role="button" aria-label="${esc(shownCode)} ${esc(train.origin)}到${esc(train.destination)}，${esc(train.arrive || train.depart)}，${platformText(train)}">
        <div class="card-top">
          <div class="code-block">
            <div class="code${shownCode.length > 12 ? " code-long" : ""}">${esc(shownCode)}</div>
            ${tagsHTML(train)}
          </div>
          <div class="od">${esc(train.origin)} <span class="t">${esc(originTime)}</span><span class="arrow">→</span>${esc(train.destination)} <span class="t">${esc(destTime)}</span></div>
        </div>
        <div class="card-mid">
          <div class="station-line"><span class="dot ${pass ? "pass" : "stop"}"></span>${timeHTML}</div>
          <div class="card-platform${train.platform ? "" : " unknown"}">${train.platform ? `${esc(train.platform)} 站台` : "UNKNOWN"}</div>
        </div>
        <div class="card-bottom${emuMissing ? " unknown" : ""}">
          <span class="card-emu" title="${esc(emuText(train))}">${esc(emuText(train))}</span>
          <span class="card-bureau" title="${esc(bureauTitle)}">${esc(bureau)}</span>
          <span class="card-nav">${esc(prev)}<span class="arrow">→</span>${esc(next)}</span>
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
      direct.textContent = `打开 ${displayCode(exact)} 全程详情`;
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

  function displayCode(train) {
    const codes = [train.code, ...getAllCodes(train), ...(Array.isArray(train.aliases) ? train.aliases : [])].filter(Boolean);
    return [...new Set(codes)].join("/");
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

  function drawerInfoHTML(train) {
    const stationName = PAGE.station || "南京南";
    const prev = train.role === "origin" ? "/" : (train.prevStation || "UNKNOWN");
    const next = train.role === "dest" ? "/" : (train.nextStation || "UNKNOWN");
    const rows = [
      ["站台", train.platform || "UNKNOWN"],
      ["路局", bureauDetailText(train)],
      ["上一站", prev],
      ["下一站", next]
    ];
    return `<div class="drawer-ops-main">${rows.map(([label, value]) =>
      `<div class="drawer-ops-row"><span class="drawer-ops-label">${esc(label)}：</span><span class="drawer-ops-value">${esc(value)}</span></div>`
    ).join("")}</div><span class="drawer-ops-station">${esc(stationName)}</span>`;
  }

  function historyHTML(records, train) {
    if (!records || !records.length) return '<div class="meet-empty">暂无历史车底记录</div>';
    return records.map((rec) => {
      const current = rec.date === train.runDate || rec.serviceDay === train.serviceDay;
      const dateText = rec.date ? String(rec.date).slice(5) : String(rec.serviceDay || "");
      const emu = formatEmuValues(rec.emu || []);
      return `<div class="meet-row history-meet-row${current ? " current" : ""}">
        <span class="meet-time">${esc(dateText)}</span>
        <span class="meet-emu">${esc(emu)}</span>
        ${current ? '<span class="emu-current-tag">本趟</span>' : '<span></span>'}
      </div>`;
    }).join("");
  }

  function circulationHTML(detail) {
    const circ = detail.circulation || {};
    const nodes = circ.nodes || [];
    if (!nodes.length) {
      return `<div class="meet-empty">计划交路暂缺${detail.detailSource === "history_fallback" ? "（跨日车次由历史时刻表补全）" : ""}。</div>`;
    }
    const currentCodes = getAllCodes(currentDrawerTrain || {});
    return nodes.map((node) => {
      const isCurrent = (node.codes || []).some((c) => currentCodes.includes(c)) || (node.code && currentCodes.includes(node.code));
      const codes = (node.codes && node.codes.length ? node.codes : [node.code]).filter(Boolean).join("/");
      const dayLabel = (node.startDay || 0) > 0 ? ` · 第${(node.startDay || 0) + 1}天` : "";
      const clockText = `${node.startTime || "—"}–${node.endTime || "—"}`;
      const routeText = `${node.startStation || ""} → ${node.endStation || ""}${dayLabel}`;
      return `<div class="meet-row circ-meet-row${isCurrent ? " current" : ""}">
        <span class="meet-time">${esc(clockText)}</span>
        <span class="meet-interval">${esc(routeText)}</span>
        <span class="meet-right">${isCurrent ? '<span class="circ-now">本车</span>' : ""}<span class="ops-code meet-code">${esc(codes)}</span></span>
      </div>`;
    }).join("");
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

  function stopDwellMinutes(stop) {
    if (!stop.arrive || !stop.depart) return null;
    const arr = toMin(stop.arrive) + (Number(stop.arriveDay) || 0) * 1440;
    const dep = toMin(stop.depart) + (Number(stop.departDay) || 0) * 1440;
    return Math.max(0, dep - arr);
  }

  function stopBadge(stop) {
    if (stop.isStart) return "始发";
    if (stop.isEnd) return "终到";
    if (stop.status === "pass") return "跨站";
    const dwell = stopDwellMinutes(stop);
    return dwell === null ? "停站" : `停 ${dwell} 分`;
  }

  function timelineHTML(detail, train) {
    const stops = detail.stops || [];
    if (!stops.length) return '<div class="fold-empty">暂无完整经停站信息。</div>';
    const stationName = PAGE.station || "南京南";
    return stops.map((stop) => {
      let main = "";
      let sub = "";
      if (stop.isStart) {
        main = fmtTimeHTML(stop.depart, stop.departDay);
        sub = "始发";
      } else if (stop.isEnd) {
        main = fmtTimeHTML(stop.arrive, stop.arriveDay);
        sub = "终到";
      } else if (stop.status === "pass") {
        main = fmtTimeHTML(stop.ref || stop.arrive || stop.depart, stop.refDay ?? stop.arriveDay);
        sub = "跨站";
      } else {
        main = fmtTimeHTML(stop.arrive, stop.arriveDay);
        sub = fmtTimeHTML(stop.depart, stop.departDay);
      }
      const dotClass = (stop.isStart || stop.isEnd) ? "terminal" : (stop.status === "pass" ? "pass" : "stop");
      const isQuery = stop.station === stationName;
      return `<div class="tl-row${isQuery ? " is-query-station" : ""}"${isQuery ? ' aria-current="true"' : ""}>
        <div class="tl-time"><span class="main">${main}</span><span class="sub">${sub}</span></div>
        <div class="tl-rail"><span class="tl-dot ${dotClass}"></span></div>
        <div class="tl-body">
          <div class="tl-station">${esc(stop.station)}<span class="tl-badge">${esc(stopBadge(stop))}</span></div>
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
    $("drawerCode").textContent = displayCode(train);
    $("drawerCode").classList.toggle("long", displayCode(train).length > 12);
    $("drawerOd").innerHTML = `${esc(train.origin)} <span class="t">${fmtTimeHTML(train.originTime, train.originDay)}</span><span class="arrow">→</span>${esc(train.destination)} <span class="t">${fmtTimeHTML(train.destTime, train.destDay)}</span>`;
    $("drawerEmu").textContent = emuText(train);
    $("drawerOps").innerHTML = drawerInfoHTML(train);
    $("timeline").innerHTML = '<div class="fold-empty">正在读取详情…</div>';
    $("circSummary").textContent = "";
    $("historyCount").textContent = "";
    $("circulationBody").innerHTML = '<div class="meet-empty">正在读取交路…</div>';
    $("historyBody").innerHTML = '<div class="meet-empty">正在读取历史车底…</div>';
    ["circMeetBtn", "historyMeetBtn"].forEach((id) => {
      const btn = $(id);
      if (!btn) return;
      btn.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
    });
    ["circulationBody", "historyBody"].forEach((id) => {
      const list = $(id);
      if (!list) return;
      list.hidden = true;
      list.style.maxHeight = "";
    });
    drawer.classList.add("open");
    drawer.inert = false;
    drawer.setAttribute("aria-hidden", "false");
    document.body.classList.add("drawer-open");
    loadDetails().then((doc) => {
      if (currentDrawerTrain !== train) return;
      const detail = (doc.details || {})[train.code] || detailFallback(train);
      $("timeline").innerHTML = timelineHTML(detail, train);
      $("circulationBody").innerHTML = circulationHTML(detail);
      const nodes = (detail.circulation || {}).nodes || [];
      const source = (detail.circulation || {}).source;
      const sourceText = source === "official" ? "官方" : source === "inferred" ? "推算" : "UNKNOWN";
      $("circSummary").textContent = nodes.length ? `${sourceText} · ${nodes.length} 节点` : "暂缺";
      $("historyBody").innerHTML = historyHTML(detail.historyEmu || [], train);
      $("historyCount").textContent = (detail.historyEmu || []).length ? `${(detail.historyEmu || []).length} 条` : "暂无";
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
    if (stationSuggestList) stationSuggestList.innerHTML = "";
    closeStationSuggest();
    $("bureauSearch").value = "";
    $("bureauLabel").textContent = "全部路局";
    $("platformLabel").textContent = "全部站台";
    $("trainPrefixLabel").textContent = "G";
    $("trainNumber").value = "";
    $("timeStartLabel").textContent = state.start;
    $("timeEndLabel").textContent = state.end;
    syncTimeLabels();
    closeTimeMenu();
    document.querySelectorAll("#stopSeg button").forEach((b) => { b.classList.add("active"); b.setAttribute("aria-pressed", "true"); });
    document.querySelectorAll("#trainTypeChips button").forEach((b) => { b.classList.add("active"); b.setAttribute("aria-pressed", "true"); });
    $("sortAscBtn").classList.add("active"); $("sortDescBtn").classList.remove("active");
    $("sortAscBtn").setAttribute("aria-pressed", "true"); $("sortDescBtn").setAttribute("aria-pressed", "false");
    renderBureauMenu();
    renderPlatformMenu();
    render();
  }

  function bindMeetPanel(btnId, listId) {
    const btn = $(btnId);
    const list = $(listId);
    if (!btn || !list) return;
    btn.addEventListener("click", () => {
      const opening = list.hidden;
      list.hidden = !opening;
      if (opening) {
        const row = list.querySelector(".meet-row");
        if (row) list.style.maxHeight = `${row.offsetHeight * 5 + 2}px`;
      }
      btn.classList.toggle("open", opening);
      btn.setAttribute("aria-expanded", String(opening));
    });
    let accum = 0;
    list.addEventListener("wheel", (e) => {
      const row = list.querySelector(".meet-row");
      if (!row) return;
      const rowH = row.offsetHeight;
      if (list.scrollHeight <= list.clientHeight + 1) return;
      e.preventDefault();
      accum += e.deltaY;
      if (Math.abs(accum) < 18) return;
      const dir = Math.sign(accum);
      accum = 0;
      list.scrollTop += dir * rowH * 3;
    }, { passive: false });
  }

  function bindEvents() {
    $("stationQuery").addEventListener("input", (e) => { state.stationQuery = e.target.value; renderStationSuggestions(); render(); });
    $("stationQuery").addEventListener("focus", () => { if (String($("stationQuery").value || "").trim()) renderStationSuggestions(); });
    $("stationQuery").addEventListener("keydown", (e) => { if (e.key === "Escape") { closeStationSuggest(); $("stationQuery").blur(); } });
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

    $("datePrevBtn").addEventListener("click", (event) => { event.stopPropagation(); stepDate(-1); });
    $("dateNextBtn").addEventListener("click", (event) => { event.stopPropagation(); stepDate(1); });
    $("dateBtn").addEventListener("click", (e) => { e.stopPropagation(); if ($("dateMenu").hidden) openDateMenu(); else closeDateMenu(); });
    $("dateMenuClose").addEventListener("click", (e) => {
      const tag = `${dateDraftYear}${pad2(dateDraftMonth)}${pad2(dateDraftDay)}`;
      if (tag !== (PAGE.tag || DATE.replace(/-/g, ""))) {
        e.currentTarget.disabled = true;
        e.currentTarget.textContent = "正在加载…";
        location.href = `./njn_${tag}.html`;
        return;
      }
      closeDateMenu();
    });

    $("bureauBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const open = !$("bureauMenu").classList.contains("open");
      closeAllMenus("bureau");
      if (document.activeElement && document.activeElement.tagName === "INPUT") document.activeElement.blur();
      $("bureauMenu").classList.toggle("open", open);
      $("bureauBtn").setAttribute("aria-expanded", String(open));
      if (open) {
        $("bureauSearch").value = "";
        renderBureauMenu();
        setTimeout(() => {
          centerActive(bureauList, ".station-option");
          $("bureauSearch").focus({ preventScroll: true });
          updateTimeScrollbars();
        }, 40);
      }
    });
    $("bureauMenuClose").addEventListener("click", closeBureauMenu);
    $("bureauSearch").addEventListener("input", () => { renderBureauMenu(); centerActive(bureauList, ".station-option"); });

    $("platformBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const open = $("platformMenu").hidden;
      closeAllMenus("platform");
      $("platformMenu").hidden = !open;
      $("platformBtn").setAttribute("aria-expanded", String(open));
      if (open) { renderPlatformMenu(); setTimeout(() => { centerActive(platformList, ".date-option"); updateTimeScrollbars(); }, 0); }
    });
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
      state.start = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
      state.end = "23:59";
      syncTimeLabels();
      closeTimeMenu();
      render();
    });
    $("allDayBtn").addEventListener("click", () => { state.start = "00:00"; state.end = "23:59"; syncTimeLabels(); closeTimeMenu(); render(); });
    $("sortAscBtn").addEventListener("click", () => { state.sortOrder = "asc"; $("sortAscBtn").classList.add("active"); $("sortDescBtn").classList.remove("active"); $("sortAscBtn").setAttribute("aria-pressed", "true"); $("sortDescBtn").setAttribute("aria-pressed", "false"); render(); });
    $("sortDescBtn").addEventListener("click", () => { state.sortOrder = "desc"; $("sortDescBtn").classList.add("active"); $("sortAscBtn").classList.remove("active"); $("sortDescBtn").setAttribute("aria-pressed", "true"); $("sortAscBtn").setAttribute("aria-pressed", "false"); render(); });

    $("timeStartBtn").addEventListener("click", (e) => { e.stopPropagation(); openTimePicker("start"); });
    $("timeEndBtn").addEventListener("click", (e) => { e.stopPropagation(); openTimePicker("end"); });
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
    window.addEventListener("resize", () => {
      if (!$("dateMenu").hidden) layoutDateMenu();
      if (!$("timeMenu").hidden) layoutTimeMenu();
      updateTimeScrollbars();
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".date-field")) closeDateMenu();
      if (!e.target.closest(".platform-field")) closePlatformMenu();
      if (!e.target.closest(".bureau-field")) closeBureauMenu();
      if (!e.target.closest(".time-field")) closeTimeMenu();
      if (!e.target.closest(".train-prefix-picker")) closeTrainPrefixMenu();
      if (!e.target.closest(".station-query-field")) closeStationSuggest();
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeAllMenus(); if ($("drawer").classList.contains("open")) closeDrawer(); } });

    $("helpBtn").addEventListener("click", () => { const dialog = $("helpDialog"); if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", ""); });
    $("helpClose").addEventListener("click", () => { const dialog = $("helpDialog"); if (typeof dialog.close === "function") dialog.close(); else dialog.removeAttribute("open"); });
    $("helpDialog").addEventListener("click", (e) => { if (e.target === $("helpDialog")) $("helpDialog").close(); });

    bindSingleWheel(bureauList, ".station-option", 3);
    bindSingleWheel(platformList, ".date-option", 3);
    bindSingleWheel(stationSuggestList, ".station-option", 3);
    bindMeetPanel("circMeetBtn", "circulationBody");
    bindMeetPanel("historyMeetBtn", "historyBody");
    buildTimeLists();
    buildDateLists();
  }

  function initEmuStatus() {
    if ($("emuRefreshWrap")) $("emuRefreshWrap").hidden = false;
    const emuAt = PAGE.meta && PAGE.meta.emuUpdatedAt;
    $("emuUpdated").textContent = emuAt ? `车底更新于 ${String(emuAt).slice(5, 16).replace("T", " ")}` : (TRAINS.some((t) => t.emu && t.emu.length) ? "车底已更新" : "车底未更新");
    const generated = PAGE.generatedAt ? String(PAGE.generatedAt).slice(5, 16).replace("T", " ") : "";
    if (generated) $("dataUpdated").textContent = `车次更新于 ${generated}`;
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

(function(){
  "use strict";
  const KEY = "nanjingnan_theme";
  const MODES = ["auto", "light", "dark"];
  const LABELS = { auto: "自动", light: "浅色", dark: "深色" };
  const root = document.documentElement;
  const meta = document.getElementById("themeColorMeta");
  const btn = document.getElementById("themeBtn");
  const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  let mode = "auto";
  try {
    const saved = localStorage.getItem(KEY);
    if (MODES.includes(saved)) mode = saved;
  } catch (e) {}

  function resolveTheme() {
    if (mode === "dark") return "dark";
    if (mode === "light") return "light";
    return mq && mq.matches ? "dark" : "light";
  }

  function applyTheme() {
    const resolved = resolveTheme();
    root.dataset.theme = mode;
    root.dataset.resolved = resolved;
    if (meta) meta.content = resolved === "dark" ? "#0E1411" : "#F3F4F0";
    if (btn) {
      const next = LABELS[MODES[(MODES.indexOf(mode) + 1) % MODES.length]];
      const label = `主题：${LABELS[mode]}（点击切换${next}）`;
      btn.title = label;
      btn.setAttribute("aria-label", label);
    }
  }

  if (btn) {
    btn.addEventListener("click", () => {
      mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
      try { localStorage.setItem(KEY, mode); } catch (e) {}
      applyTheme();
    });
  }
  if (mq) {
    const onSystemChange = () => { if (mode === "auto") applyTheme(); };
    if (mq.addEventListener) mq.addEventListener("change", onSystemChange);
    else if (mq.addListener) mq.addListener(onSystemChange);
  }
  applyTheme();
})();