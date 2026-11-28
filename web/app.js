const app = document.querySelector("#app");
const statusNode = document.querySelector("#dataStatus");
const modalRoot = document.querySelector("#modalRoot");
const toastRegion = document.querySelector("#toastRegion");
const offline = typeof offlineStore !== "undefined";

const energyRows = [
  { key: "attribute", label: "属性" },
  { key: "effect", label: "衍生效应" },
  { key: "specialEffect", label: "特殊衍生效应" },
];

const energyColumnColors = ["#71818d", "#c65846", "#227eaa", "#7b67ae", "#925e9d", "#a47317"];

const state = {
  data: null,
  view: "teams",
  selectedId: null,
  teamOrigin: { view: "teams", id: null },
  teamPanels: { lineup: true, flow: true },
  teamEnergy: "全部",
};

let characterById = new Map();
let teamById = new Map();
let teamEditor = null;
let pendingUnknown = null;
let pendingDelete = null;

const escapeHtml = (value = "") => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

const deepClone = (value) => structuredClone(value);

function newCharacterTemplate(id, data = state.data) {
  const professions = catalogProfessionOptions(data);
  const attributes = characterAttributeOptions(data);
  const effects = characterEffectOptions(data);
  return {
    id,
    name: "",
    shortName: "",
    rank: "",
    rankStatus: "confirmed",
    profession: professions[0] || "",
    attribute: attributes[0] || "",
    effect: effects[0] || "",
    hasSignatureWeapon: true,
    weaponResonanceCount: 0,
  };
}

function nextEntityId(prefix, items) {
  const used = new Set(items.map((item) => item.id));
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  const numbers = items
    .map((item) => String(item.id).match(pattern))
    .filter(Boolean)
    .map((match) => Number(match[1]));
  let number = (numbers.length ? Math.max(...numbers) : 0) + 1;
  let candidate = `${prefix}-${String(number).padStart(3, "0")}`;
  while (used.has(candidate)) {
    number += 1;
    candidate = `${prefix}-${String(number).padStart(3, "0")}`;
  }
  return candidate;
}

function energyRefKey(ref) {
  return ref && energyRows.some((row) => row.key === ref.row) && Number.isInteger(ref.column)
    ? `${ref.row}:${ref.column}`
    : "";
}

function parseEnergyRef(value) {
  const [row, rawColumn] = String(value).split(":");
  const column = Number(rawColumn);
  return energyRows.some((item) => item.key === row) && Number.isInteger(column) ? { row, column } : null;
}

function taxonomyEntries(data = state.data, { includeEmpty = false } = {}) {
  const taxonomy = data?.catalogs?.effectTaxonomy || [];
  return taxonomy.flatMap((column, columnIndex) => energyRows.map((row) => {
    const rawValue = column?.[row.key];
    const label = typeof rawValue === "string" ? rawValue.trim() : "";
    return {
      key: `${row.key}:${columnIndex}`,
      row: row.key,
      rowLabel: row.label,
      column: columnIndex,
      label,
      color: energyColumnColors[columnIndex] || "#65dcff",
    };
  })).filter((entry) => includeEmpty || entry.label);
}

function uniqueNonEmptyStrings(values) {
  return [...new Set(values
    .filter((value) => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean))];
}

function catalogProfessionOptions(data = state.data) {
  return uniqueNonEmptyStrings(data?.catalogs?.professions || []);
}

function taxonomyValues(data = state.data, rows = []) {
  const taxonomy = data?.catalogs?.effectTaxonomy || [];
  return uniqueNonEmptyStrings(taxonomy.flatMap((column) => rows.map((row) => column?.[row])));
}

function characterAttributeOptions(data = state.data) {
  return taxonomyValues(data, ["attribute"]);
}

function characterEffectOptions(data = state.data) {
  const values = taxonomyValues(data, ["effect", "specialEffect"]);
  const noneEffect = typeof data?.catalogs?.noneEffect === "string" ? data.catalogs.noneEffect.trim() : "";
  if (noneEffect && !values.includes(noneEffect)) values.push(noneEffect);
  return values;
}

function energyEntry(ref, data = state.data) {
  const key = energyRefKey(ref);
  return taxonomyEntries(data, { includeEmpty: true }).find((entry) => entry.key === key) || null;
}

function teamEnergy(team, data = state.data) {
  return energyEntry(team.energyRef, data) || {
    key: "unconfigured",
    row: "",
    rowLabel: "未配置",
    column: -1,
    label: "未配置",
    color: "#65dcff",
  };
}

function energyOptions(selectedRef, data = state.data) {
  const selectedKey = energyRefKey(selectedRef);
  const entries = taxonomyEntries(data);
  return energyRows.map((row) => {
    const options = entries.filter((entry) => entry.row === row.key).map((entry) => `
      <option value="${entry.key}" ${entry.key === selectedKey ? "selected" : ""}>${escapeHtml(entry.label)}</option>`).join("");
    return options ? `<optgroup label="${escapeHtml(row.label)}">${options}</optgroup>` : "";
  }).join("");
}

function setStatus(label, tone = "ready") {
  statusNode.textContent = label;
  statusNode.dataset.tone = tone;
}

function toast(message, tone = "success") {
  const item = document.createElement("div");
  item.className = `toast toast-${tone}`;
  item.textContent = message;
  toastRegion.append(item);
  requestAnimationFrame(() => item.classList.add("is-visible"));
  setTimeout(() => {
    item.classList.remove("is-visible");
    setTimeout(() => item.remove(), 250);
  }, 2800);
}

function rebuildMaps() {
  characterById = new Map(state.data.characters.map((character) => [character.id, character]));
  teamById = new Map(state.data.teams.map((team) => [team.id, team]));
}

function rebuildCharacterTeams(data) {
  const index = Object.fromEntries(data.characters.map((character) => [character.id, []]));
  data.teams.forEach((team) => team.lineup.forEach((member) => {
    if (index[member.characterId]) index[member.characterId].push(team.id);
  }));
  data.indexes = data.indexes || {};
  data.indexes.characterTeams = index;
}

function memberBadges(team, member) {
  const labels = [];
  if (member.characterId === team.leaderCharacterId) labels.push("队长");
  if (member.characterId === team.starterCharacterId) labels.push("首发");
  return labels;
}

function teamsForCharacter(characterId) {
  return (state.data.indexes.characterTeams[characterId] || [])
    .map((teamId) => teamById.get(teamId))
    .filter(Boolean);
}

function routeHash(view, id) {
  if (view === "team") return `#/teams/${encodeURIComponent(id)}`;
  if (view === "character") return `#/characters/${encodeURIComponent(id)}`;
  return `#/${view}`;
}

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  let id = parts[1];
  if (id) {
    try {
      id = decodeURIComponent(id);
    } catch {
      // Older manually entered routes may contain a literal percent sign.
    }
  }
  if (parts[0] === "teams" && teamById.has(id)) {
    return { view: "team", id };
  }
  if (parts[0] === "characters" && characterById.has(id)) {
    return { view: "character", id };
  }
  if (parts[0] === "characters") return { view: "characters", id: null };
  return { view: "teams", id: null };
}

function navigate(view, id = null, options = {}) {
  state.view = view;
  state.selectedId = id;
  if (view === "team") {
    state.teamOrigin = options.origin || state.teamOrigin || { view: "teams", id: null };
    state.teamPanels = { lineup: true, flow: true };
  }
  const historyState = { view, id, origin: state.teamOrigin };
  if (options.replace) history.replaceState(historyState, "", routeHash(view, id));
  else history.pushState(historyState, "", routeHash(view, id));
  renderCurrentView();
}

function routeFromLocation() {
  const route = parseRoute();
  state.view = route.view;
  state.selectedId = route.id;
  state.teamOrigin = history.state?.origin || { view: "teams", id: null };
  if (route.view === "team") state.teamPanels = { lineup: true, flow: true };
  renderCurrentView();
}

function setActiveNav() {
  const active = state.view === "character" || state.view === "characters" ? "characters" : "teams";
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.view === active);
  });
}

function renderCurrentView() {
  if (!state.data) return;
  setActiveNav();
  if (state.view === "characters") renderCharacters();
  else if (state.view === "character") renderCharacterDetail(state.selectedId);
  else if (state.view === "team") renderTeamDetail(state.selectedId);
  else renderTeams();
  window.scrollTo({ top: 0, behavior: "auto" });
}

function teamCard(team) {
  const energy = teamEnergy(team);
  const orderLabel = escapeHtml(String(team.order).padStart(2, "0"));
  const lineup = team.lineup.map((member) => {
    const character = characterById.get(member.characterId);
    const badges = memberBadges(team, member);
    return `
      <div class="member-line">
        <span class="position-dot position-${escapeHtml(member.position)}">${escapeHtml(member.position)}</span>
        <span class="member-name">${escapeHtml(character?.shortName || character?.name)}</span>
        <span class="role-badges">${escapeHtml(badges.join(" · "))}</span>
      </div>`;
  }).join("");
  const searchText = `${team.displayName} ${energy.label} ${energy.rowLabel} ${team.lineup.map((member) => characterById.get(member.characterId)?.name || "").join(" ")}`.toLowerCase();
  return `
    <article class="team-card" data-action="view-team" data-team-id="${escapeHtml(team.id)}" data-order="${orderLabel}" data-energy="${escapeHtml(energy.key)}" data-search="${escapeHtml(searchText)}" style="--accent:${energy.color}" tabindex="0" role="button" aria-label="查看${escapeHtml(team.displayName)}">
      <div class="team-card-head">
        <div><span class="team-index">${orderLabel}</span><h2>${escapeHtml(team.displayName)}</h2></div>
        <button class="mini-action" data-action="edit-team" data-team-id="${escapeHtml(team.id)}" aria-label="编辑${escapeHtml(team.displayName)}">编辑</button>
      </div>
      <div class="lineup-mini">${lineup}</div>
      <div class="team-foot"><span>能量 <strong>${escapeHtml(energy.label)}</strong></span><span class="tag">${escapeHtml(energy.rowLabel)}</span><span class="arrow" aria-hidden="true">→</span></div>
    </article>`;
}

function renderTeams() {
  const usedEnergyKeys = [...new Set(state.data.teams.map((team) => energyRefKey(team.energyRef)).filter(Boolean))];
  const usedEnergies = usedEnergyKeys.map((key) => energyEntry(parseEnergyRef(key))).filter(Boolean);
  if (state.teamEnergy !== "全部" && !usedEnergyKeys.includes(state.teamEnergy)) state.teamEnergy = "全部";
  app.innerHTML = `
    <section>
      <header class="page-head">
        <div>
          <h1>队伍矩阵</h1>
          <p>按能量或角色查找队伍，点开查看配队与流程。</p>
        </div>
        <div class="page-head-actions">
          <div class="count-stack">
            <div class="metric"><strong>${state.data.teams.length}</strong><span>支队伍</span></div>
            <div class="metric"><strong>${state.data.characters.length}</strong><span>名角色</span></div>
          </div>
          <button class="primary-button create-button" data-action="new-team">＋ 新建队伍</button>
        </div>
      </header>
      <div class="toolbar">
        <input class="search-box" id="teamSearch" type="search" placeholder="搜索队伍、能量或角色…" aria-label="搜索队伍" />
        <div class="filter-row"><button class="filter-chip ${state.teamEnergy === "全部" ? "is-active" : ""}" data-action="filter-team" data-energy="全部">全部</button>${usedEnergies.map((energy) => `<button class="filter-chip ${energy.key === state.teamEnergy ? "is-active" : ""}" data-action="filter-team" data-energy="${escapeHtml(energy.key)}">${escapeHtml(energy.label)}</button>`).join("")}</div>
      </div>
      <div class="team-grid" id="teamGrid">${state.data.teams.map(teamCard).join("")}</div>
      <div class="empty-filter" id="teamEmpty" hidden>没有符合当前条件的队伍。</div>
    </section>`;
  applyTeamFilter();
}

function applyTeamFilter() {
  const query = document.querySelector("#teamSearch")?.value.trim().toLowerCase() || "";
  let visible = 0;
  document.querySelectorAll(".team-card").forEach((card) => {
    const matchQuery = card.dataset.search.includes(query);
    const matchEnergy = state.teamEnergy === "全部" || card.dataset.energy === state.teamEnergy;
    const show = matchQuery && matchEnergy;
    card.hidden = !show;
    if (show) visible += 1;
  });
  const empty = document.querySelector("#teamEmpty");
  if (empty) empty.hidden = visible !== 0;
}

function characterCard(character) {
  const teams = teamsForCharacter(character.id);
  const tags = teams.slice(0, 4).map((team) => `<span>${escapeHtml(team.displayName)}</span>`).join("");
  const hasSignatureWeapon = character.hasSignatureWeapon !== false;
  const weaponResonanceCount = Number.isInteger(character.weaponResonanceCount) ? character.weaponResonanceCount : 0;
  const searchText = `${character.name} ${character.shortName} ${character.rank} ${character.profession || ""} ${character.attribute || ""} ${character.effect || ""} ${teams.map((team) => team.displayName).join(" ")}`.toLowerCase();
  return `
    <article class="character-card" data-action="view-character" data-character-id="${escapeHtml(character.id)}" data-search="${escapeHtml(searchText)}" tabindex="0" role="button" aria-label="查看${escapeHtml(character.name)}">
      <div class="character-sigil">${escapeHtml(character.shortName.slice(0, 1))}</div>
      <div class="character-main">
        <h2>${escapeHtml(character.name)}</h2>
        <div class="character-meta"><strong>${escapeHtml(character.rank)}</strong><span>${teams.length} 支队伍</span></div>
        <div class="character-trait-list">
          <span data-trait="profession">${escapeHtml(character.profession || "未填写")}</span>
          <span data-trait="attribute">${escapeHtml(character.attribute || "未填写")}</span>
          <span data-trait="effect">${escapeHtml(character.effect || "无效应")}</span>
        </div>
        <div class="character-equipment"><span>专武 ${hasSignatureWeapon ? "有" : "无"}</span><span>武器共鸣 ${weaponResonanceCount}</span></div>
        <div class="team-tag-list">${tags}${teams.length > 4 ? `<span>+${teams.length - 4}</span>` : ""}</div>
      </div>
      <button class="mini-action" data-action="edit-character" data-character-id="${escapeHtml(character.id)}">编辑</button>
    </article>`;
}

function renderCharacters() {
  app.innerHTML = `
    <section>
      <header class="page-head">
        <div>
          <h1>角色列表</h1>
          <p>查看角色的养成、装备，以及参与的队伍。</p>
        </div>
        <div class="page-head-actions">
          <div class="count-stack"><div class="metric"><strong>${state.data.characters.length}</strong><span>名角色</span></div></div>
          <button class="primary-button create-button" data-action="new-character">＋ 新建角色</button>
        </div>
      </header>
      <div class="toolbar"><input class="search-box" id="characterSearch" type="search" placeholder="搜索角色、职业、属性、效应或队伍…" aria-label="搜索角色" /></div>
      <div class="character-grid">${state.data.characters.map(characterCard).join("")}</div>
      <div class="empty-filter" id="characterEmpty" hidden>没有符合当前条件的角色。</div>
    </section>`;
  applyCharacterFilter();
}

function applyCharacterFilter() {
  const query = document.querySelector("#characterSearch")?.value.trim().toLowerCase() || "";
  let visible = 0;
  document.querySelectorAll(".character-card").forEach((card) => {
    const show = card.dataset.search.includes(query);
    card.hidden = !show;
    if (show) visible += 1;
  });
  const empty = document.querySelector("#characterEmpty");
  if (empty) empty.hidden = visible !== 0;
}

function renderCharacterDetail(characterId) {
  const character = characterById.get(characterId);
  if (!character) return navigate("characters", null, { replace: true });
  const teams = teamsForCharacter(character.id);
  const teamRows = teams.map((team) => {
    const energy = teamEnergy(team);
    const member = team.lineup.find((item) => item.characterId === character.id);
    const badges = memberBadges(team, member);
    return `
      <button class="participation-row" data-action="view-team-from-character" data-team-id="${escapeHtml(team.id)}" data-character-id="${escapeHtml(character.id)}" style="--accent:${energy.color}">
        <span class="participation-position">${escapeHtml(member.position)}</span>
        <span class="participation-team"><strong>${escapeHtml(team.displayName)}</strong><small>${escapeHtml(energy.rowLabel)} · ${escapeHtml(energy.label)}</small></span>
        <span class="participation-badges">${badges.map((badge) => `<em>${escapeHtml(badge)}</em>`).join("")}</span>
        <span class="arrow">→</span>
      </button>`;
  }).join("");
  app.innerHTML = `
    <section>
      <header class="detail-head detail-head-spread">
        <div class="detail-heading-group">
          <button class="back-button" data-action="go-characters">← 角色列表</button>
          <div class="character-hero-sigil">${escapeHtml(character.shortName.slice(0, 1))}</div>
          <div class="detail-title"><h1>${escapeHtml(character.name)}</h1><p>${escapeHtml(character.shortName)} · ${escapeHtml(character.profession || "未填写")}</p></div>
        </div>
        <button class="primary-button" data-action="edit-character" data-character-id="${escapeHtml(character.id)}">编辑角色</button>
      </header>
      <div class="character-detail-grid">
        <article class="profile-panel">
          <span class="panel-kicker">基础信息</span>
          <dl class="profile-list">
            <div><dt>完整名称</dt><dd>${escapeHtml(character.name)}</dd></div>
            <div><dt>流程简称</dt><dd>${escapeHtml(character.shortName)}</dd></div>
            <div><dt>阶级</dt><dd class="rank-value">${escapeHtml(character.rank)}</dd></div>
            <div><dt>职业</dt><dd>${escapeHtml(character.profession || "未填写")}</dd></div>
            <div><dt>属性</dt><dd>${escapeHtml(character.attribute || "未填写")}</dd></div>
            <div><dt>效应</dt><dd>${escapeHtml(character.effect || "无")}</dd></div>
            <div><dt>专武</dt><dd>${character.hasSignatureWeapon !== false ? "有" : "无"}</dd></div>
            <div><dt>武器共鸣</dt><dd>${Number.isInteger(character.weaponResonanceCount) ? character.weaponResonanceCount : 0}</dd></div>
            <div><dt>参与队伍</dt><dd>${teams.length}</dd></div>
          </dl>
        </article>
        <article class="participation-panel">
          <div class="panel-heading"><h2>参与的队伍</h2><span class="panel-count">${teams.length}</span></div>
          <div class="participation-list">${teamRows || '<p>暂未加入队伍。</p>'}</div>
        </article>
      </div>
    </section>`;
}

function lineupValue(items, separator = " · ") {
  return items?.length ? items.map((item) => typeof item === "string" ? item : `${item.count ?? ""}${item.name}`).join(separator) : "—";
}

function renderCompositionPanel(team) {
  const members = team.lineup.map((member) => {
    const character = characterById.get(member.characterId);
    const badges = memberBadges(team, member);
    return `
      <article class="loadout-card position-card-${escapeHtml(member.position)}">
        <div class="loadout-head">
          <span class="position-flag">${escapeHtml(member.position)}位</span>
          <div><h3>${escapeHtml(character.name)}</h3><p>${escapeHtml(character.rank)}</p></div>
          <div class="badge-stack">${badges.map((badge) => `<span>${escapeHtml(badge)}</span>`).join("")}</div>
        </div>
        <dl class="loadout-list">
          <div><dt>意识</dt><dd>${escapeHtml(lineupValue(member.consciousness, " / "))}</dd></div>
          <div><dt>共鸣</dt><dd>${escapeHtml(lineupValue(member.resonance))}</dd></div>
          <div><dt>武共</dt><dd>${escapeHtml(lineupValue(member.weaponResonance))}</dd></div>
          <div><dt>辅机</dt><dd>${escapeHtml(lineupValue(member.auxiliaryMachine, " / "))}</dd></div>
        </dl>
      </article>`;
  }).join("");
  return `
    <section class="detail-panel composition-panel">
      <header class="panel-heading sticky-panel-head">
        <h2>配队信息</h2>
        <button class="panel-close" data-action="close-team-panel" data-panel="lineup" aria-label="关闭配队信息">×</button>
      </header>
      <div class="loadout-stack">${members}</div>
    </section>`;
}

function splitTopLevel(value) {
  const tokens = [];
  let current = "";
  let depth = 0;
  for (const character of String(value)) {
    if (character === "(" || character === "（") depth += 1;
    else if (character === ")" || character === "）") depth = Math.max(0, depth - 1);
    if (character === "-" && depth === 0) {
      if (current.trim()) tokens.push(current.trim());
      current = "";
    } else current += character;
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function baseToken(value) {
  return String(value).replace(/\*\d+$/, "").trim();
}

function operationCategory(token) {
  const groups = state.data.catalogs.operationGroups || {};
  const canonical = baseToken(token);
  if (state.data.catalogs.operationPresentation?.[canonical]) return "hint";
  for (const [category, tokens] of Object.entries(groups)) {
    if (tokens.includes(canonical)) return category;
  }
  if ((canonical.startsWith("(") && canonical.endsWith(")")) || (canonical.startsWith("（") && canonical.endsWith("）"))) return "conditional";
  if (canonical.startsWith("垫（")) return "prompt";
  const annotatedBase = canonical.split("（")[0];
  for (const [category, tokens] of Object.entries(groups)) {
    if (tokens.includes(annotatedBase)) return category;
  }
  return "unknown";
}

function operationColorClass(token) {
  const canonical = baseToken(token);
  if (canonical === "红" || canonical === "长红") return "op-red";
  if (canonical === "黄" || canonical === "长黄") return "op-yellow";
  if (canonical === "蓝" || canonical === "长蓝") return "op-blue";
  if (canonical === "白") return "op-white";
  if (canonical === "绿") return "op-green";
  if (canonical === "特" || canonical === "长特") return "op-special";
  if (canonical.includes("大")) return "op-ultimate";
  return "";
}

function renderOperationToken(token) {
  const repeat = String(token).match(/\*(\d+)$/);
  const label = repeat ? String(token).slice(0, repeat.index) : String(token);
  const category = operationCategory(token);
  const isHint = category === "hint";
  return `<span class="op-node op-${escapeHtml(category)} ${operationColorClass(token)}">${isHint ? '<span class="op-marker">提示</span>' : ""}<span>${escapeHtml(label)}</span>${repeat ? `<b>×${repeat[1]}</b>` : ""}</span>`;
}

function renderOperationBlock(block, index) {
  const tokens = splitTopLevel(block);
  const nodes = tokens.map((token, tokenIndex) => `
    <span class="op-segment">
      ${tokenIndex ? '<span class="op-connector" aria-hidden="true">›</span>' : ""}
      ${renderOperationToken(token)}
    </span>`).join("");
  return `<div class="operation-block"><span class="block-number">${String(index + 1).padStart(2, "0")}</span><div class="operation-track">${nodes}</div></div>`;
}

function renderSequence(sequence) {
  return `<div class="operation-lines">${sequence.map(renderOperationBlock).join("")}</div>`;
}

function renderFlowStep(step) {
  const character = characterById.get(step.actorId);
  if (step.mode === "alternating") {
    const rule = step.selectionRule;
    const variants = step.variants.map((variant) => `
      <section class="variant-lane">
        <div class="variant-label"><strong>${escapeHtml(variant.id)}</strong><span>${variant.id === rule.initialVariant ? "首次使用" : "交替使用"}</span></div>
        ${renderSequence(variant.sequence)}
      </section>`).join("");
    return `
      <article class="rotation-step advanced-step">
        <aside class="actor-rail"><strong>${escapeHtml(character?.shortName || step.actorLabel)}</strong></aside>
        <div class="step-content">
          <div class="advanced-banner"><span>${escapeHtml(step.technique)}</span><strong>${escapeHtml(rule.order.join(" / "))} 每轮交替</strong><em>首次 ${escapeHtml(rule.initialVariant)}</em></div>
          <div class="variant-stack">${variants}</div>
        </div>
      </article>`;
  }
  return `
    <article class="rotation-step">
      <aside class="actor-rail"><strong>${escapeHtml(character?.shortName || step.actorLabel)}</strong></aside>
      <div class="step-content">${renderSequence(step.sequence)}</div>
    </article>`;
}

function renderFlowPanel(team) {
  const phases = team.flow.phases.map((phase) => `
    <section class="phase-section phase-${escapeHtml(phase.type)}">
      <header class="phase-head"><h3>${phase.type === "startup" ? "启动" : "循环"}</h3><em>${phase.steps.length} 个步骤</em></header>
      <div class="rotation-list">${phase.steps.map(renderFlowStep).join("")}</div>
    </section>`).join("");
  return `
    <section class="detail-panel flow-panel">
      <header class="panel-heading sticky-panel-head">
        <div><h2>操作流程</h2>${team.flow.variant ? `<p>${escapeHtml(team.flow.variant)}</p>` : ""}</div>
        <div class="flow-panel-actions">
          <button class="export-flow-button" data-action="export-flow" data-team-id="${escapeHtml(team.id)}" title="导出适合手机查看的长图">导出图片</button>
          <button class="panel-close" data-action="close-team-panel" data-panel="flow" aria-label="关闭操作流程">×</button>
        </div>
      </header>
      <div class="phase-stack">${phases}</div>
    </section>`;
}

function returnFromTeam() {
  const origin = state.teamOrigin || { view: "teams", id: null };
  navigate(origin.view, origin.id, { replace: true });
}

function renderTeamDetail(teamId) {
  const team = teamById.get(teamId);
  if (!team) return navigate("teams", null, { replace: true });
  if (!state.teamPanels.lineup && !state.teamPanels.flow) return returnFromTeam();
  const originLabel = state.teamOrigin.view === "character" ? characterById.get(state.teamOrigin.id)?.shortName || "角色" : "队伍矩阵";
  const panelClass = state.teamPanels.lineup && state.teamPanels.flow ? "two-panels" : "one-panel";
  const energy = teamEnergy(team);
  app.innerHTML = `
    <section>
      <header class="detail-head detail-head-spread team-detail-header">
        <div class="detail-heading-group">
          <button class="back-button" data-action="return-team-origin">← ${escapeHtml(originLabel)}</button>
          <div class="detail-title">
            <h1>${escapeHtml(team.displayName)}</h1>
            <dl class="team-summary" aria-label="队伍概况">
              <div class="summary-energy" style="--accent:${energy.color}"><dt>能量</dt><dd>${escapeHtml(energy.label)}</dd></div>
              <div><dt>队长</dt><dd>${escapeHtml(characterById.get(team.leaderCharacterId)?.shortName)}</dd></div>
              <div><dt>首发</dt><dd>${escapeHtml(characterById.get(team.starterCharacterId)?.shortName)}</dd></div>
            </dl>
          </div>
        </div>
        <div class="detail-tools">
          <div class="panel-switches">
            <button class="switch-button ${state.teamPanels.lineup ? "is-on" : ""}" data-action="toggle-team-panel" data-panel="lineup" aria-pressed="${state.teamPanels.lineup}">配队</button>
            <button class="switch-button ${state.teamPanels.flow ? "is-on" : ""}" data-action="toggle-team-panel" data-panel="flow" aria-pressed="${state.teamPanels.flow}">流程</button>
          </div>
          <button class="primary-button" data-action="edit-team" data-team-id="${escapeHtml(team.id)}">编辑队伍</button>
        </div>
      </header>
      <div class="team-detail-grid ${panelClass}">
        ${state.teamPanels.lineup ? renderCompositionPanel(team) : ""}
        ${state.teamPanels.flow ? renderFlowPanel(team) : ""}
      </div>
    </section>`;
}

function openModal(content, className = "") {
  modalRoot.innerHTML = `<div class="modal-layer" data-modal-backdrop="true"><section class="modal-panel ${className}" role="dialog" aria-modal="true">${content}</section></div>`;
  document.body.classList.add("modal-open");
  modalRoot.querySelector("input, textarea, select, button")?.focus();
}

function closeModal() {
  modalRoot.innerHTML = "";
  document.body.classList.remove("modal-open");
  teamEditor = null;
  pendingUnknown = null;
  pendingDelete = null;
}

function requestCloseModal() {
  const hasEditor = Boolean(document.querySelector("#teamEditorForm, #characterEditorForm, #energyConfigForm"));
  if (hasEditor && !confirm("当前修改尚未保存，确定关闭编辑器吗？")) return;
  closeModal();
}

function closeDeleteConfirmation() {
  document.querySelector("#deleteConfirmationLayer")?.remove();
  pendingDelete = null;
}

function showDeleteConfirmation({ title, message, confirmLabel, onConfirm }) {
  pendingDelete = { onConfirm };
  const layer = document.createElement("div");
  layer.className = "modal-layer confirmation-layer";
  layer.id = "deleteConfirmationLayer";
  layer.dataset.deleteBackdrop = "true";
  layer.innerHTML = `
    <section class="modal-panel modal-small" role="alertdialog" aria-modal="true" aria-labelledby="deleteConfirmationTitle">
      <header class="modal-head"><h2 id="deleteConfirmationTitle">${escapeHtml(title)}</h2></header>
      <p class="modal-intro">${escapeHtml(message)}</p>
      <p class="form-note">保存时会将当前资料放入历史备份。</p>
      <footer class="modal-footer"><button class="secondary-button" type="button" data-modal-action="delete-cancel">取消</button><button class="danger-button" type="button" data-modal-action="delete-confirm">${escapeHtml(confirmLabel)}</button></footer>
    </section>`;
  modalRoot.append(layer);
  layer.querySelector("[data-modal-action='delete-cancel']")?.focus();
}

function openCharacterEditor(characterId = null) {
  const isNew = !characterId;
  const character = isNew
    ? newCharacterTemplate(nextEntityId("character", state.data.characters), state.data)
    : characterById.get(characterId);
  if (!character) return toast("未找到该角色", "error");
  const professions = catalogProfessionOptions(state.data);
  const attributes = characterAttributeOptions(state.data);
  const effects = characterEffectOptions(state.data);
  const hasSignatureWeapon = character.hasSignatureWeapon !== false;
  const weaponResonanceCount = Number.isInteger(character.weaponResonanceCount) ? character.weaponResonanceCount : 0;
  const deleteButton = isNew ? "" : `<button class="danger-button" type="button" data-modal-action="delete-character" data-character-id="${escapeHtml(character.id)}">删除角色</button>`;
  openModal(`
    <form id="characterEditorForm" data-character-id="${escapeHtml(character.id)}" data-editor-mode="${isNew ? "create" : "edit"}">
      <header class="modal-head"><h2>${isNew ? "新建角色" : "编辑角色"}</h2><button class="modal-close" type="button" data-modal-action="close" aria-label="关闭">×</button></header>
      <div class="form-grid">
        <label class="field field-wide"><span>完整名称</span><input name="name" value="${escapeHtml(character.name)}" required /></label>
        <label class="field"><span>流程简称</span><input name="shortName" value="${escapeHtml(character.shortName)}" required /></label>
        <label class="field"><span>全局阶级</span><input name="rank" value="${escapeHtml(character.rank)}" required /></label>

        <label class="field">
        <span>职业</span>
        <select name="profession" required>
          ${professions.map((value) => `
            <option value="${escapeHtml(value)}"
              ${value === character.profession ? "selected" : ""}>
              ${escapeHtml(value)}
            </option>
          `).join("")}
        </select>
      </label>

      <label class="field">
        <span>属性</span>
        <select name="attribute" required>
          ${attributes.map((value) => `
            <option value="${escapeHtml(value)}"
              ${value === character.attribute ? "selected" : ""}>
              ${escapeHtml(value)}
            </option>
          `).join("")}
        </select>
      </label>

      <label class="field">
        <span>效应</span>
        <select name="effect" required>
          ${effects.map((value) => `
            <option value="${escapeHtml(value)}"
              ${value === character.effect ? "selected" : ""}>
              ${escapeHtml(value)}
            </option>
          `).join("")}
        </select>
      </label>
        <label class="field"><span>专武</span><select name="hasSignatureWeapon"><option value="true" ${hasSignatureWeapon ? "selected" : ""}>有</option><option value="false" ${hasSignatureWeapon ? "" : "selected"}>无</option></select></label>
        <label class="field"><span>武器共鸣数目</span><select name="weaponResonanceCount">${[0, 1, 2, 3].map((count) => `<option value="${count}" ${count === weaponResonanceCount ? "selected" : ""}>${count}</option>`).join("")}</select></label>
      </div>
      <p class="form-note">修改简称后，队伍和流程中的角色名会同步更新。</p>
      <footer class="modal-footer">${deleteButton}<span class="footer-spacer"></span><button class="secondary-button" type="button" data-modal-action="close">取消</button><button class="primary-button" type="submit">${isNew ? "创建角色" : "保存角色"}</button></footer>
    </form>`);
}

function openProfessionConfig() {
  const professions = catalogProfessionOptions(state.data);
  const cards = professions.map((profession) => {
    const references = state.data.characters.filter((character) => character.profession === profession);
    const referenceText = references.length ? `${references.length} 名角色使用` : "暂无角色使用";
    return `
      <article class="profession-card">
        <div class="profession-card-main">
          <strong>${escapeHtml(profession)}</strong>
          <small>${escapeHtml(referenceText)}</small>
        </div>
        <button class="danger-button compact-button profession-delete" type="button" data-modal-action="delete-profession" data-profession="${escapeHtml(profession)}" ${references.length ? "disabled" : ""} title="${references.length ? "角色正在使用该职业" : `删除${escapeHtml(profession)}`}" aria-label="删除${escapeHtml(profession)}">删除</button>
      </article>`;
  }).join("");
  const empty = professions.length ? "" : `<div class="profession-empty">当前没有职业配置，请先新增一个职业。</div>`;
  openModal(`
    <header class="modal-head"><h2>职业配置</h2><button class="modal-close" type="button" data-modal-action="close" aria-label="关闭">×</button></header>
    <p class="modal-intro">可以删除尚无角色使用的职业。</p>
    <div class="profession-config-grid">${cards}${empty}</div>
    <form id="professionConfigForm" class="profession-add-form">
      <label for="newProfessionName">职业名称</label>
      <div class="profession-add-controls"><input id="newProfessionName" name="professionName" maxlength="30" placeholder="输入新职业名称" required /><button class="primary-button compact-button" type="submit">新增职业</button></div>
    </form>
    <footer class="modal-footer"><button class="primary-button" type="button" data-modal-action="close">完成</button></footer>`, "modal-medium");
}

function openEnergyConfig() {
  const taxonomy = state.data.catalogs.effectTaxonomy;
  const referenceCounts = new Map();
  const characterReferenceCounts = new Map();
  state.data.teams.forEach((team) => {
    const key = energyRefKey(team.energyRef);
    referenceCounts.set(key, (referenceCounts.get(key) || 0) + 1);
  });
  taxonomy.forEach((column, columnIndex) => {
    const countCharacters = (row, value) => {
      if (typeof value !== "string" || !value.trim()) return;
      const count = state.data.characters.filter((character) => {
        if (row === "attribute") return character.attribute === value;
        return character.effect === value;
      }).length;
      if (count) characterReferenceCounts.set(`${row}:${columnIndex}`, count);
    };
    countCharacters("attribute", column.attribute);
    countCharacters("effect", column.effect);
    countCharacters("specialEffect", column.specialEffect);
  });
  const columnHeads = taxonomy.map((_, columnIndex) => `<div class="energy-column-head" style="--energy-color:${energyColumnColors[columnIndex]}"><span>${String(columnIndex + 1).padStart(2, "0")}</span></div>`).join("");
  const rows = energyRows.map((row) => `
    <div class="energy-row-head"><strong>${escapeHtml(row.label)}</strong></div>
    ${taxonomy.map((column, columnIndex) => {
      const key = `${row.key}:${columnIndex}`;
      const value = typeof column[row.key] === "string" ? column[row.key] : "";
      const teamCount = referenceCounts.get(key) || 0;
      const characterCount = characterReferenceCounts.get(key) || 0;
      const references = [
        teamCount ? `${teamCount} 支队伍` : "",
        characterCount ? `${characterCount} 名角色` : "",
      ].filter(Boolean).join(" · ");
      return `<label class="energy-matrix-cell" style="--energy-color:${energyColumnColors[columnIndex]}"><input data-energy-row="${row.key}" data-energy-column="${columnIndex}" aria-label="${row.label}，第 ${columnIndex + 1} 列" value="${escapeHtml(value)}" placeholder="未配置" /><small>${references || "暂无使用"}</small></label>`;
    }).join("")}`).join("");
  openModal(`
    <form id="energyConfigForm">
      <header class="modal-head modal-head-sticky"><h2>能量配置</h2><button class="modal-close" type="button" data-modal-action="close" aria-label="关闭">×</button></header>
      <p class="modal-intro">修改属性或效应名称后，使用它的角色也会同步更新。</p>
      <div class="energy-matrix-scroll">
        <div class="energy-matrix" role="group" aria-label="能量名称">
          <div class="energy-matrix-corner" aria-hidden="true"></div>${columnHeads}${rows}
        </div>
      </div>
      <p class="form-note">正在使用的能量可以改名，不能清空。</p>
      <footer class="modal-footer modal-footer-sticky"><button class="secondary-button" type="button" data-modal-action="close">取消</button><button class="primary-button" type="submit">保存能量配置</button></footer>
    </form>`, "modal-xl");
}

function consciousnessText(items) {
  return (items || []).map((item) => typeof item === "string" ? item : `${item.count ?? ""}${item.name}`).join("\n");
}

function characterOptions(selectedId) {
  return state.data.characters.map((character) => `<option value="${escapeHtml(character.id)}" ${character.id === selectedId ? "selected" : ""}>${escapeHtml(character.name)} · ${escapeHtml(character.rank)}</option>`).join("");
}

function renderLineupEditor(team) {
  return team.lineup.map((member, index) => `
    <section class="lineup-edit-card" data-lineup-index="${index}">
      <header><span class="position-flag">${escapeHtml(member.position)}位</span><strong>${escapeHtml(characterById.get(member.characterId)?.shortName || "角色")}</strong></header>
      <label class="field"><span>角色</span><select class="lineup-character">${characterOptions(member.characterId)}</select></label>
      <label class="field"><span>意识（每行一组）</span><textarea class="lineup-consciousness" rows="3">${escapeHtml(consciousnessText(member.consciousness))}</textarea></label>
      <label class="field"><span>共鸣（用 + 分隔）</span><input class="lineup-resonance" value="${escapeHtml((member.resonance || []).join("+"))}" /></label>
      <label class="field"><span>武共（每行一个）</span><textarea class="lineup-weapon" rows="3">${escapeHtml((member.weaponResonance || []).join("\n"))}</textarea></label>
      <label class="field"><span>辅机（用 / 分隔）</span><input class="lineup-machine" value="${escapeHtml((member.auxiliaryMachine || []).join("/"))}" /></label>
    </section>`).join("");
}

function stepEditorHtml(step, phaseIndex, stepIndex) {
  const controls = `
    <div class="step-edit-actions">
      <button type="button" data-modal-action="move-step" data-phase-index="${phaseIndex}" data-step-index="${stepIndex}" data-direction="-1" title="上移">↑</button>
      <button type="button" data-modal-action="move-step" data-phase-index="${phaseIndex}" data-step-index="${stepIndex}" data-direction="1" title="下移">↓</button>
      <button type="button" class="danger-action" data-modal-action="delete-step" data-phase-index="${phaseIndex}" data-step-index="${stepIndex}" title="删除">删除</button>
    </div>`;
  if (step.mode === "alternating") {
    return `
      <section class="flow-edit-step alternating-edit" data-phase-index="${phaseIndex}" data-step-index="${stepIndex}" data-mode="alternating">
        <header><div><span class="advanced-tag">进阶步骤</span><strong>${escapeHtml(step.actorLabel)}</strong></div>${controls}</header>
        <div class="form-grid compact-grid">
          <label class="field"><span>角色</span><select class="step-actor">${characterOptions(step.actorId)}</select></label>
          <label class="field"><span>技巧名称</span><input class="step-technique" value="${escapeHtml(step.technique)}" /></label>
          <label class="field"><span>首次变体</span><select class="step-initial">${step.variants.map((variant) => `<option value="${escapeHtml(variant.id)}" ${variant.id === step.selectionRule.initialVariant ? "selected" : ""}>${escapeHtml(variant.id)}</option>`).join("")}</select></label>
        </div>
        <div class="variant-edit-grid">${step.variants.map((variant, variantIndex) => `<label class="field"><span>变体 ${escapeHtml(variant.id)} 的操作</span><textarea class="variant-text" data-variant-index="${variantIndex}" rows="4" placeholder="输入操作，逗号或换行可分段" required>${escapeHtml(variant.text ?? variant.sequence.join("\n"))}</textarea></label>`).join("")}</div>
      </section>`;
  }
  return `
    <section class="flow-edit-step" data-phase-index="${phaseIndex}" data-step-index="${stepIndex}" data-mode="standard">
      <header><div><span class="standard-tag">普通步骤</span><strong>${escapeHtml(step.actorLabel)}</strong></div>${controls}</header>
      <div class="form-grid step-form-grid">
        <label class="field"><span>操作角色</span><select class="step-actor">${characterOptions(step.actorId)}</select></label>
        <label class="field field-wide"><span>操作顺序</span><textarea class="step-text" rows="4" placeholder="输入操作，逗号或换行可分段">${escapeHtml(step.text ?? step.sequence.join("\n"))}</textarea></label>
      </div>
    </section>`;
}

function renderTeamEditor() {
  const team = teamEditor.draftData.teams.find((item) => item.id === teamEditor.teamId);
  const isNew = Boolean(teamEditor.isNew);
  const selectableEnergies = energyOptions(team.energyRef, teamEditor.draftData);
  const leaderOptions = team.lineup.map((member) => `<option value="${escapeHtml(member.characterId)}" ${member.characterId === team.leaderCharacterId ? "selected" : ""}>${escapeHtml(characterById.get(member.characterId)?.name || member.characterId)}</option>`).join("");
  const starterOptions = team.lineup.map((member) => `<option value="${escapeHtml(member.characterId)}" ${member.characterId === team.starterCharacterId ? "selected" : ""}>${escapeHtml(characterById.get(member.characterId)?.name || member.characterId)}</option>`).join("");
  const phases = team.flow.phases.map((phase, phaseIndex) => `
    <section class="flow-editor-phase" data-phase-index="${phaseIndex}">
      <header class="editor-section-head phase-editor-head">
        <h3>${phase.type === "startup" ? "启动流程" : "循环流程"}</h3>
        <div class="phase-step-actions">
          <button type="button" class="secondary-button compact-button" data-modal-action="add-step" data-step-mode="standard" data-phase-index="${phaseIndex}">＋ 添加普通步骤</button>
          <button type="button" class="secondary-button compact-button" data-modal-action="add-step" data-step-mode="alternating" data-phase-index="${phaseIndex}">＋ 添加进阶步骤（错轮轴）</button>
        </div>
      </header>
      <div class="flow-editor-list">${phase.steps.map((step, stepIndex) => stepEditorHtml(step, phaseIndex, stepIndex)).join("")}</div>
    </section>`).join("");
  const content = `
    <form id="teamEditorForm" data-team-id="${escapeHtml(team.id)}">
      <header class="modal-head modal-head-sticky"><h2>${isNew ? "新建队伍" : `编辑 ${escapeHtml(team.displayName)}`}</h2><button class="modal-close" type="button" data-modal-action="close" aria-label="关闭">×</button></header>
      <div class="editor-body">
        <section class="editor-section">
          <header class="editor-section-head"><h3>队伍信息</h3></header>
          <div class="form-grid">
            <label class="field"><span>队伍名称</span><input name="teamName" value="${escapeHtml(team.name)}" required /></label>
            <label class="field"><span>显示名称</span><input name="displayName" value="${escapeHtml(team.displayName)}" required /></label>
            <label class="field"><span>能量</span><select name="energyRef" required>${selectableEnergies}</select></label>
            <label class="field"><span>队伍备注</span><input name="teamVariant" value="${escapeHtml(team.teamVariant || "")}" placeholder="可留空" /></label>
            <label class="field"><span>流程备注</span><input name="flowVariant" value="${escapeHtml(team.flow.variant || "")}" placeholder="可留空" /></label>
            <label class="field"><span>队长</span><select name="leader">${leaderOptions}</select></label>
            <label class="field"><span>首发</span><select name="starter">${starterOptions}</select></label>
          </div>
        </section>
        <section class="editor-section">
          <header class="editor-section-head"><h3>配队配置</h3><p>更换成员后，请检查队长、首发和执行操作的角色。</p></header>
          <div class="lineup-editor-grid">${renderLineupEditor(team)}</div>
        </section>
        <section class="editor-section">
          <header class="editor-section-head"><h3>操作流程</h3><p>用逗号或换行分段，同一段内用短横线连接连续操作。</p></header>
          <div class="flow-editor-stack">${phases}</div>
        </section>
      </div>
      <footer class="modal-footer modal-footer-sticky">${isNew ? "" : `<button class="danger-button" type="button" data-modal-action="delete-team" data-team-id="${escapeHtml(team.id)}">删除队伍</button>`}<span class="save-hint">保存前会检查未知操作，并自动建立本地备份。</span><button class="secondary-button" type="button" data-modal-action="close">取消</button><button class="primary-button" type="submit">${isNew ? "创建队伍" : "保存队伍"}</button></footer>
    </form>`;
  openModal(content, "modal-xl");
  if (teamEditor.scrollTop) modalRoot.querySelector(".modal-panel").scrollTop = teamEditor.scrollTop;
}

function openTeamEditor(teamId) {
  teamEditor = { teamId, draftData: deepClone(state.data), isNew: false, scrollTop: 0 };
  renderTeamEditor();
}

function emptyLoadoutMember(position, characterId) {
  return {
    position,
    characterId,
    consciousness: [],
    resonance: [],
    weaponResonance: [],
    auxiliaryMachine: [],
  };
}

function openNewTeamEditor() {
  if (state.data.characters.length < 3) {
    toast("至少需要三名角色才能新建队伍，请先补充角色", "error");
    return;
  }
  const draftData = deepClone(state.data);
  const selectedCharacters = draftData.characters.slice(0, 3);
  const firstEnergy = taxonomyEntries(draftData)[0];
  if (!firstEnergy) {
    toast("请先在能量配置中至少填写一个能量", "error");
    return;
  }
  const teamId = nextEntityId("team", draftData.teams);
  const order = Math.max(0, ...draftData.teams.map((team) => Number(team.order) || 0)) + 1;
  const starter = selectedCharacters[0];
  const loopActor = selectedCharacters[1];
  const team = {
    id: teamId,
    order,
    name: "新队伍",
    displayName: "新队伍",
    energyRef: { row: firstEnergy.row, column: firstEnergy.column },
    teamVariant: null,
    leaderCharacterId: starter.id,
    starterCharacterId: starter.id,
    lineup: [
      emptyLoadoutMember("蓝", selectedCharacters[0].id),
      emptyLoadoutMember("红", selectedCharacters[1].id),
      emptyLoadoutMember("黄", selectedCharacters[2].id),
    ],
    flow: {
      variant: null,
      phases: [
        {
          type: "startup",
          steps: [{ mode: "standard", actorId: starter.id, actorLabel: starter.shortName, text: "首发", sequence: ["首发"] }],
        },
        {
          type: "loop",
          steps: [{ mode: "standard", actorId: loopActor.id, actorLabel: loopActor.shortName, text: "出场", sequence: ["出场"] }],
        },
      ],
    },
  };
  draftData.teams.push(team);
  teamEditor = { teamId, draftData, isNew: true, scrollTop: 0 };
  renderTeamEditor();
}

function requestProfessionDelete(profession) {
  const name = String(profession || "").trim();
  if (!name || !catalogProfessionOptions(state.data).includes(name)) return;
  const linkedCharacters = state.data.characters.filter((character) => character.profession === name);
  if (linkedCharacters.length) {
    const names = linkedCharacters.map((character) => character.shortName || character.name).join("、");
    toast(`${names}正在使用「${name}」，请先更换职业。`, "error");
    return;
  }
  showDeleteConfirmation({
    title: `删除职业「${name}」？`,
    message: "该职业将从职业配置中移除，角色基础信息和队伍数据会保留。",
    confirmLabel: "确认删除职业",
    onConfirm: () => {
      const draftData = deepClone(state.data);
      draftData.catalogs.professions = draftData.catalogs.professions.filter((item) => item !== name);
      requestDatasetSave(draftData, `已删除职业 ${name}`);
    },
  });
}

function requestCharacterDelete(characterId) {
  const character = characterById.get(characterId);
  if (!character) return;
  const linkedTeams = teamsForCharacter(characterId);
  if (linkedTeams.length) {
    const names = linkedTeams.map((team) => team.displayName).join("、");
    toast(`无法删除：${character.shortName}仍参与 ${linkedTeams.length} 支队伍（${names}）`, "error");
    return;
  }
  showDeleteConfirmation({
    title: `删除角色「${character.name}」？`,
    message: "角色基础信息将从角色列表中移除。此操作不会删除任何队伍。",
    confirmLabel: "确认删除角色",
    onConfirm: () => {
      const draftData = deepClone(state.data);
      draftData.characters = draftData.characters.filter((item) => item.id !== characterId);
      rebuildCharacterTeams(draftData);
      requestDatasetSave(draftData, `已删除角色 ${character.name}`, () => navigate("characters", null, { replace: true }));
    },
  });
}

function requestTeamDelete(teamId) {
  const team = teamById.get(teamId);
  if (!team) return;
  const returnTarget = state.view === "team" ? state.teamOrigin : { view: "teams", id: null };
  showDeleteConfirmation({
    title: `删除队伍「${team.displayName}」？`,
    message: "该队伍的配队配置和全部启动、循环流程都会被移除；角色基础信息会保留。",
    confirmLabel: "确认删除队伍",
    onConfirm: () => {
      const draftData = deepClone(state.data);
      draftData.teams = draftData.teams.filter((item) => item.id !== teamId);
      rebuildCharacterTeams(draftData);
      requestDatasetSave(draftData, `已删除队伍 ${team.displayName}`, () => navigate(returnTarget.view, returnTarget.id, { replace: true }));
    },
  });
}

function parseConsciousness(value) {
  return String(value).split(/\r?\n/).map((item) => item.trim()).filter(Boolean).map((item) => {
    const match = item.match(/^(\d+)(.+)$/);
    return match ? { count: Number(match[1]), name: match[2].trim() } : { count: null, name: item };
  });
}

function splitList(value, separator) {
  return String(value).split(separator).map((item) => item.trim()).filter(Boolean);
}

function sequenceFromText(value) {
  return String(value).split(/[，,\r\n]+/).map((item) => item.trim()).filter(Boolean);
}

function syncTeamEditorFromDom(strict = false) {
  const form = document.querySelector("#teamEditorForm");
  if (!form || !teamEditor) return;
  const team = teamEditor.draftData.teams.find((item) => item.id === teamEditor.teamId);
  const formData = new FormData(form);
  team.name = String(formData.get("teamName") || "").trim();
  team.displayName = String(formData.get("displayName") || "").trim();
  team.energyRef = parseEnergyRef(formData.get("energyRef"));
  team.teamVariant = String(formData.get("teamVariant") || "").trim() || null;
  team.flow.variant = String(formData.get("flowVariant") || "").trim() || null;
  team.leaderCharacterId = String(formData.get("leader") || "");
  team.starterCharacterId = String(formData.get("starter") || "");

  form.querySelectorAll(".lineup-edit-card").forEach((card) => {
    const index = Number(card.dataset.lineupIndex);
    const member = team.lineup[index];
    member.characterId = card.querySelector(".lineup-character").value;
    member.consciousness = parseConsciousness(card.querySelector(".lineup-consciousness").value);
    member.resonance = splitList(card.querySelector(".lineup-resonance").value, "+");
    member.weaponResonance = splitList(card.querySelector(".lineup-weapon").value, /\r?\n/);
    member.auxiliaryMachine = splitList(card.querySelector(".lineup-machine").value, "/");
  });

  form.querySelectorAll(".flow-edit-step").forEach((node) => {
    const phaseIndex = Number(node.dataset.phaseIndex);
    const stepIndex = Number(node.dataset.stepIndex);
    const step = team.flow.phases[phaseIndex].steps[stepIndex];
    step.actorId = node.querySelector(".step-actor").value;
    step.actorLabel = teamEditor.draftData.characters.find((character) => character.id === step.actorId)?.shortName || step.actorLabel;
    if (step.mode === "alternating") {
      step.technique = node.querySelector(".step-technique").value.trim();
      step.selectionRule.initialVariant = node.querySelector(".step-initial").value;
      step.variants.forEach((variant, variantIndex) => {
        variant.text = node.querySelector(`[data-variant-index="${variantIndex}"]`).value.trim();
        variant.sequence = sequenceFromText(variant.text);
      });
      step.selectionRule.order = [
        step.selectionRule.initialVariant,
        ...step.variants.map((variant) => variant.id).filter((id) => id !== step.selectionRule.initialVariant),
      ];
    } else {
      step.text = node.querySelector(".step-text").value.trim();
      step.sequence = sequenceFromText(step.text);
    }
  });

  rebuildCharacterTeams(teamEditor.draftData);
  if (!strict) return;
  if (!team.name || !team.displayName) throw new Error("队伍名称和显示名称不能为空");
  if (!team.energyRef || !energyEntry(team.energyRef, teamEditor.draftData)?.label) throw new Error("请选择已配置的能量");
  const lineupIds = team.lineup.map((member) => member.characterId);
  if (new Set(lineupIds).size !== 3) throw new Error("一支队伍中的三名角色不能重复");
  if (!lineupIds.includes(team.leaderCharacterId) || !lineupIds.includes(team.starterCharacterId)) throw new Error("队长和首发必须属于当前三名角色");
  for (const phase of team.flow.phases) {
    for (const step of phase.steps) {
      if (!lineupIds.includes(step.actorId)) throw new Error(`流程角色“${step.actorLabel}”不在当前配队中`);
      if (step.mode === "alternating") {
        if (!step.technique || step.variants.some((variant) => !variant.sequence.length)) throw new Error("交替步骤的名称和各变体流程不能为空");
      } else if (!step.sequence.length) throw new Error("流程步骤不能为空");
    }
  }
}

function stripRepeat(token) {
  return String(token).replace(/\*\d+$/, "").trim();
}

function unknownToken(token, data) {
  const known = new Set(data.catalogs.knownOperationTokens || []);
  const original = String(token).trim();
  if (!original || known.has(original)) return null;
  const canonical = stripRepeat(original);
  if (known.has(canonical)) return null;
  if (((canonical.startsWith("(") && canonical.endsWith(")")) || (canonical.startsWith("（") && canonical.endsWith("）")))) {
    const inner = canonical.slice(1, -1).trim();
    return known.has(inner) ? null : canonical;
  }
  if (canonical.startsWith("垫（") && canonical.endsWith("）")) {
    const inner = canonical.slice(2, -1);
    for (const nested of splitTopLevel(inner)) {
      const unknown = unknownToken(nested, data);
      if (unknown) return unknown;
    }
    return null;
  }
  const annotationIndex = canonical.indexOf("（");
  if (annotationIndex > 0 && canonical.endsWith("）")) {
    const base = canonical.slice(0, annotationIndex).trim();
    return known.has(base) ? null : base;
  }
  return canonical;
}

function findUnknownOperations(data) {
  const unknown = new Set();
  data.teams.forEach((team) => team.flow.phases.forEach((phase) => phase.steps.forEach((step) => {
    const sequences = step.mode === "alternating" ? step.variants.map((variant) => variant.sequence) : [step.sequence];
    sequences.forEach((sequence) => sequence.forEach((block) => splitTopLevel(block).forEach((token) => {
      const candidate = unknownToken(token, data);
      if (candidate) unknown.add(candidate);
    })));
  })));
  return [...unknown].sort();
}

function addKnownOperations(data, decisions) {
  data.catalogs.knownOperationTokens ||= [];
  data.catalogs.operationGroups ||= {};
  data.catalogs.operationPresentation ||= {};
  for (const { token, category } of decisions) {
    if (!data.catalogs.knownOperationTokens.includes(token)) data.catalogs.knownOperationTokens.push(token);
    data.catalogs.operationGroups[category] ||= [];
    if (!data.catalogs.operationGroups[category].includes(token)) data.catalogs.operationGroups[category].push(token);
    if (category === "hint") {
      data.catalogs.operationPresentation[token] = {
        category: "hint",
        styleKey: "custom-hint",
        keepParentheses: token.startsWith("(") || token.startsWith("（"),
      };
    }
  }
}

function showUnknownModal(tokens, draftData, onConfirm) {
  pendingUnknown = { tokens, draftData, onConfirm };
  const rows = tokens.map((token, index) => `
    <div class="unknown-row">
      <code>${escapeHtml(token)}</code>
      <select data-unknown-index="${index}" aria-label="${escapeHtml(token)}的操作类型">
        <option value="characterSpecific">角色专属操作</option>
        <option value="commonSpecial">常见特殊操作</option>
        <option value="general">通用操作</option>
        <option value="prompt">提示性操作</option>
        <option value="hint">条件提示</option>
      </select>
    </div>`).join("");
  const layer = document.createElement("div");
  layer.className = "modal-layer unknown-layer";
  layer.id = "unknownOperationLayer";
  layer.innerHTML = `
    <section class="modal-panel modal-small" role="alertdialog" aria-modal="true">
      <header class="modal-head"><h2>发现新操作</h2></header>
      <p class="modal-intro">这些名称尚未登记。返回修改，或确认创建新操作并选择分类。</p>
      <div class="unknown-list">${rows}</div>
      <footer class="modal-footer"><button class="secondary-button" type="button" data-modal-action="unknown-modify">返回修改</button><button class="primary-button" type="button" data-modal-action="unknown-confirm">确认创建并保存</button></footer>
    </section>`;
  modalRoot.append(layer);
}

async function saveToServer(draftData) {
  const response = await fetch("/api/data", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draftData),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || `HTTP ${response.status}`);
    if (result.error === "unknown_operations") error.tokens = result.tokens;
    throw error;
  }
  return result.data;
}

function showDataStatus(saved = false) {
  if (offline) {
    document.querySelector("#sessionNotice").hidden = !offlineStore.sessionOnly;
    if (offlineStore.sessionOnly) return setStatus("仅本次使用", "saving");
    return setStatus(saved ? "已存入浏览器" : "单文件离线版");
  }
  setStatus(saved ? "已保存" : "已载入");
}

async function persistDataset(draftData, successMessage, onSuccess) {
  setStatus("正在保存", "saving");
  try {
    state.data = offline ? await offlineStore.save(draftData) : await saveToServer(draftData);
    rebuildMaps();
    showDataStatus(true);
    closeModal();
    renderCurrentView();
    toast(successMessage);
    onSuccess?.();
  } catch (error) {
    if (error.tokens?.length) {
      setStatus("等待确认", "saving");
      showUnknownModal(error.tokens, draftData, () => persistDataset(draftData, successMessage, onSuccess));
      return;
    }
    setStatus("保存失败", "error");
    toast(error.message, "error");
  }
}

function requestDatasetSave(draftData, successMessage, onSuccess) {
  const unknown = findUnknownOperations(draftData);
  if (unknown.length) {
    showUnknownModal(unknown, draftData, () => persistDataset(draftData, successMessage, onSuccess));
    return;
  }
  persistDataset(draftData, successMessage, onSuccess);
}

function openOperationLegend() {
  const labels = {
    general: "通用操作",
    commonSpecial: "常见特殊操作",
    characterSpecific: "角色专属操作",
    prompt: "提示性操作",
    hint: "条件提示",
  };
  const groups = Object.entries(state.data.catalogs.operationGroups || {}).map(([key, tokens]) => `
    <section class="legend-group"><header><span class="legend-dot op-${escapeHtml(key)}"></span><h3>${escapeHtml(labels[key] || key)}</h3></header><div>${tokens.map((token) => `<code>${escapeHtml(token)}</code>`).join("")}</div></section>`).join("");
  openModal(`
    <header class="modal-head"><h2>操作图例</h2><button class="modal-close" type="button" data-modal-action="close" aria-label="关闭">×</button></header>
    <p class="modal-intro">流程中的颜色对应下列操作类别。</p>
    <div class="legend-stack">${groups}</div>
    <footer class="modal-footer"><button class="primary-button" type="button" data-modal-action="close">完成</button></footer>`, "modal-medium");
}

function safeFilename(value) {
  return String(value).replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim() || "PGR流程";
}

function canvasToPng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("图片编码失败")), "image/png");
  });
}

function setFlowExportFont(context, size, weight = 700, color = "#172630", align = "left") {
  context.font = `${weight} ${size}px "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
  context.fillStyle = color;
  context.textAlign = align;
  context.textBaseline = "middle";
}

function drawFlowExportText(context, text, x, y, maxWidth, options = {}) {
  const { size = 16, weight = 700, color = "#172630", align = "left", minSize = 11 } = options;
  let fittedSize = size;
  setFlowExportFont(context, fittedSize, weight, color, align);
  while (fittedSize > minSize && context.measureText(String(text)).width > maxWidth) {
    fittedSize -= 1;
    setFlowExportFont(context, fittedSize, weight, color, align);
  }
  context.fillText(String(text), x, y, maxWidth);
}

function drawFlowExportBox(context, x, y, width, height, fill, border, { lineWidth = 1, dash = [] } = {}) {
  context.save();
  context.fillStyle = fill;
  context.fillRect(x, y, width, height);
  if (border) {
    context.strokeStyle = border;
    context.lineWidth = lineWidth;
    context.setLineDash(dash);
    const inset = lineWidth / 2;
    context.strokeRect(x + inset, y + inset, width - lineWidth, height - lineWidth);
  }
  context.restore();
}

function flowExportTokenLabel(token) {
  const repeat = String(token).match(/\*(\d+)$/);
  const label = repeat ? String(token).slice(0, repeat.index) : String(token);
  const prefix = operationCategory(token) === "hint" ? "提示 · " : "";
  return `${prefix}${label}${repeat ? ` ×${repeat[1]}` : ""}`;
}

function flowExportTokenStyle(token) {
  const styles = {
    general: { fill: "#ffffff", border: "#b3c2ca", text: "#1c2b33" },
    commonSpecial: { fill: "#f3edfb", border: "#a68bc9", text: "#5d3b82" },
    characterSpecific: { fill: "#f1f7e8", border: "#91af61", text: "#45631c" },
    prompt: { fill: "#fffaf0", border: "#c49432", text: "#66501a", dash: [6, 4], lineWidth: 2 },
    hint: { fill: "#fff4d8", border: "#c49432", text: "#5d4400" },
    conditional: { fill: "#eef9fc", border: "#4f9cb0", text: "#245d6c", dash: [6, 4], lineWidth: 2 },
    unknown: { fill: "#fff0f1", border: "#c84650", text: "#a51f2a" },
  };
  const style = { ...(styles[operationCategory(token)] || styles.general) };
  const colorClass = operationColorClass(token);
  if (colorClass === "op-red") style.text = "#b9222d";
  else if (colorClass === "op-yellow") style.text = "#866000";
  else if (colorClass === "op-blue") style.text = "#205db0";
  else if (colorClass === "op-white") style.text = "#53636b";
  else if (colorClass === "op-green") style.text = "#24723b";
  else if (colorClass === "op-special") style.text = "#70419a";
  style.ultimate = colorClass === "op-ultimate";
  return style;
}

function measureFlowExportToken(context, token, maxWidth) {
  const label = flowExportTokenLabel(token);
  setFlowExportFont(context, 18, 750);
  return {
    label,
    width: Math.max(64, Math.min(maxWidth, Math.ceil(context.measureText(label).width) + 30)),
    height: 46,
  };
}

function drawFlowExportToken(context, token, x, y, width, height) {
  const style = flowExportTokenStyle(token);
  drawFlowExportBox(context, x, y, width, height, style.fill, style.border, {
    lineWidth: style.lineWidth || 1,
    dash: style.dash || [],
  });
  if (style.ultimate) {
    context.fillStyle = "#7659a8";
    context.fillRect(x, y + height - 3, width, 3);
  }
  drawFlowExportText(context, flowExportTokenLabel(token), x + width / 2, y + height / 2, width - 20, {
    size: 18,
    minSize: 13,
    weight: 750,
    color: style.text,
    align: "center",
  });
}

function renderFlowExportBlock(context, block, x, y, width, draw = false) {
  const tokens = splitTopLevel(block);
  const tokenHeight = 46;
  const connectorWidth = 26;
  const itemGap = 10;
  const rowGap = 10;
  let cursorX = 0;
  let row = 0;

  tokens.forEach((token, tokenIndex) => {
    const hasConnector = tokenIndex > 0;
    const tokenMetrics = measureFlowExportToken(context, token, width - (hasConnector ? connectorWidth : 0));
    const itemWidth = tokenMetrics.width + (hasConnector ? connectorWidth : 0);
    if (cursorX > 0 && cursorX + itemWidth > width) {
      row += 1;
      cursorX = 0;
    }
    const rowY = y + row * (tokenHeight + rowGap);
    if (draw && hasConnector) {
      drawFlowExportText(context, "›", x + cursorX + connectorWidth / 2, rowY + tokenHeight / 2, connectorWidth, {
        size: 25,
        weight: 850,
        color: "#2b8299",
        align: "center",
      });
    }
    const tokenX = x + cursorX + (hasConnector ? connectorWidth : 0);
    if (draw) drawFlowExportToken(context, token, tokenX, rowY, tokenMetrics.width, tokenHeight);
    cursorX += itemWidth + itemGap;
  });

  return (row + 1) * tokenHeight + row * rowGap;
}

function renderFlowExportSequence(context, sequence, x, y, width, draw = false) {
  const numberWidth = 38;
  const columnGap = 10;
  const blockGap = 12;
  let cursorY = y;
  sequence.forEach((block, blockIndex) => {
    const blockHeight = renderFlowExportBlock(context, block, x + numberWidth + columnGap, cursorY, width - numberWidth - columnGap, false);
    if (draw) {
      drawFlowExportText(context, String(blockIndex + 1).padStart(2, "0"), x + numberWidth / 2, cursorY + 23, numberWidth, {
        size: 12,
        weight: 850,
        color: "#8197a2",
        align: "center",
      });
      renderFlowExportBlock(context, block, x + numberWidth + columnGap, cursorY, width - numberWidth - columnGap, true);
    }
    cursorY += blockHeight + blockGap;
  });
  return Math.max(46, cursorY - y - (sequence.length ? blockGap : 0));
}

function drawFlowExportActor(context, step, x, y, width, height) {
  const character = characterById.get(step.actorId);
  drawFlowExportBox(context, x, y, width, height, "#e4edf2", "#beced6");
  drawFlowExportText(context, character?.shortName || step.actorLabel || "角色", x + width / 2, y + height / 2, width - 24, {
    size: 20,
    minSize: 14,
    weight: 850,
    color: "#15323f",
    align: "center",
  });
}

function renderFlowExportStep(context, step, x, y, width, draw = false) {
  const actorWidth = 132;
  const padding = 18;
  const contentX = x + actorWidth;
  const contentWidth = width - actorWidth;
  const innerX = contentX + padding;
  const innerWidth = contentWidth - padding * 2;

  if (step.mode !== "alternating") {
    const sequenceHeight = renderFlowExportSequence(context, step.sequence, innerX, y + 17, innerWidth, false);
    const height = Math.max(118, sequenceHeight + 34);
    if (draw) {
      drawFlowExportBox(context, contentX, y, contentWidth, height, "#fbfcfd", null);
      drawFlowExportActor(context, step, x, y, actorWidth, height);
      renderFlowExportSequence(context, step.sequence, innerX, y + 17, innerWidth, true);
    }
    return height;
  }

  const bannerHeight = 48;
  const variantGap = 10;
  const labelWidth = 82;
  const variants = step.variants || [];
  const variantLayouts = variants.map((variant) => {
    const sequenceWidth = innerWidth - labelWidth - 28;
    const sequenceHeight = renderFlowExportSequence(context, variant.sequence, innerX + labelWidth + 14, 0, sequenceWidth, false);
    return { variant, sequenceHeight, height: Math.max(96, sequenceHeight + 26) };
  });
  const variantsHeight = variantLayouts.reduce((sum, item) => sum + item.height, 0) + Math.max(0, variantLayouts.length - 1) * variantGap;
  const height = Math.max(132, padding + bannerHeight + 12 + variantsHeight + padding);

  if (draw) {
    drawFlowExportBox(context, contentX, y, contentWidth, height, "#fafcf7", null);
    drawFlowExportActor(context, step, x, y, actorWidth, height);
    drawFlowExportBox(context, innerX, y + padding, innerWidth, bannerHeight, "#ebf3df", "#b8cba5", { lineWidth: 1 });
    const rule = step.selectionRule || {};
    const ruleText = `${step.technique || "进阶技巧"} · ${(rule.order || variants.map((variant) => variant.id)).join(" / ")} 每轮交替${rule.initialVariant ? ` · 首次 ${rule.initialVariant}` : ""}`;
    drawFlowExportText(context, ruleText, innerX + 13, y + padding + bannerHeight / 2, innerWidth - 26, {
      size: 16,
      minSize: 12,
      weight: 800,
      color: "#45631c",
    });

    let variantY = y + padding + bannerHeight + 12;
    variantLayouts.forEach(({ variant, height: variantHeight }) => {
      drawFlowExportBox(context, innerX, variantY, innerWidth, variantHeight, "#f7fafb", "#bdcbd2");
      context.fillStyle = "#c5d2d8";
      context.fillRect(innerX + labelWidth, variantY, 1, variantHeight);
      drawFlowExportText(context, variant.id, innerX + labelWidth / 2, variantY + variantHeight / 2 - 12, labelWidth - 16, {
        size: 26,
        minSize: 18,
        weight: 850,
        color: "#55792a",
        align: "center",
      });
      drawFlowExportText(context, variant.id === rule.initialVariant ? "首次使用" : "交替使用", innerX + labelWidth / 2, variantY + variantHeight / 2 + 17, labelWidth - 12, {
        size: 10,
        weight: 700,
        color: "#566b75",
        align: "center",
      });
      renderFlowExportSequence(context, variant.sequence, innerX + labelWidth + 14, variantY + 13, innerWidth - labelWidth - 28, true);
      variantY += variantHeight + variantGap;
    });
  }
  return height;
}

function renderFlowExportPhase(context, phase, x, y, width, draw = false) {
  const headerHeight = 66;
  const accentWidth = 5;
  const stepHeights = phase.steps.map((step) => renderFlowExportStep(context, step, x + accentWidth, 0, width - accentWidth, false));
  const totalHeight = headerHeight + stepHeights.reduce((sum, height) => sum + height, 0);
  const isStartup = phase.type === "startup";
  const accent = isStartup ? "#168daa" : "#7659a8";

  if (draw) {
    drawFlowExportBox(context, x, y, width, totalHeight, "#fbfcfd", "#aebfc8");
    context.fillStyle = accent;
    context.fillRect(x, y, accentWidth, totalHeight);
    context.fillStyle = "#dce8ee";
    context.fillRect(x + accentWidth, y, width - accentWidth, headerHeight);
    context.fillStyle = "#bdcdd5";
    context.fillRect(x + accentWidth, y + headerHeight - 1, width - accentWidth, 1);
    drawFlowExportText(context, isStartup ? "启动" : "循环", x + 25, y + headerHeight / 2, 120, {
      size: 22,
      weight: 850,
      color: "#18303b",
    });
    drawFlowExportText(context, `${phase.steps.length} 个角色步骤`, x + width - 22, y + headerHeight / 2, 180, {
      size: 13,
      weight: 650,
      color: "#526975",
      align: "right",
    });

    let stepY = y + headerHeight;
    phase.steps.forEach((step, stepIndex) => {
      renderFlowExportStep(context, step, x + accentWidth, stepY, width - accentWidth, true);
      stepY += stepHeights[stepIndex];
      if (stepIndex < phase.steps.length - 1) {
        context.fillStyle = "#c7d4da";
        context.fillRect(x + accentWidth, stepY - 1, width - accentWidth, 1);
      }
    });
  }
  return totalHeight;
}

function renderFlowExportImage(context, team, draw = false) {
  const width = 1200;
  const padding = 40;
  const contentWidth = width - padding * 2;
  const coverHeight = 150;
  const flowHeaderHeight = 88;
  const sectionGap = 20;
  let cursorY = padding;

  if (draw) {
    drawFlowExportBox(context, padding, cursorY, contentWidth, coverHeight, "#f9fbfc", "#9fb5c0");
    context.fillStyle = "#087f9d";
    context.fillRect(padding, cursorY, contentWidth, 6);
    drawFlowExportText(context, "PGR 战区作战台", padding + 28, cursorY + 38, 560, {
      size: 13,
      weight: 850,
      color: "#087c98",
    });
    drawFlowExportText(context, team.displayName, padding + 28, cursorY + 91, 580, {
      size: 40,
      minSize: 25,
      weight: 850,
      color: "#132630",
    });
    const energy = teamEnergy(team);
    const metadata = [
      ["能量", energy.label],
      ["队长", characterById.get(team.leaderCharacterId)?.shortName || "—"],
      ["首发", characterById.get(team.starterCharacterId)?.shortName || "—"],
    ];
    const metadataWidth = 420;
    const metadataGap = 10;
    const itemWidth = (metadataWidth - metadataGap * 2) / 3;
    const metadataX = padding + contentWidth - metadataWidth - 24;
    metadata.forEach(([label, value], index) => {
      const itemX = metadataX + index * (itemWidth + metadataGap);
      drawFlowExportBox(context, itemX, cursorY + 45, itemWidth, 70, "#edf4f7", "#c1d0d7");
      drawFlowExportText(context, label, itemX + 12, cursorY + 65, itemWidth - 24, { size: 11, weight: 700, color: "#617681" });
      drawFlowExportText(context, value, itemX + 12, cursorY + 93, itemWidth - 24, { size: 17, minSize: 12, weight: 850, color: "#18303b" });
    });
  }
  cursorY += coverHeight + sectionGap;

  if (draw) {
    drawFlowExportBox(context, padding, cursorY, contentWidth, flowHeaderHeight, "#f9fbfc", "#a9bdc8");
    drawFlowExportText(context, "操作流程", padding + 24, cursorY + flowHeaderHeight / 2, 300, { size: 29, weight: 850, color: "#132630" });
    if (team.flow.variant) {
      drawFlowExportText(context, team.flow.variant, padding + contentWidth - 24, cursorY + flowHeaderHeight / 2, 650, {
        size: 15,
        minSize: 12,
        weight: 650,
        color: "#526975",
        align: "right",
      });
    }
  }
  cursorY += flowHeaderHeight + sectionGap;

  team.flow.phases.forEach((phase, phaseIndex) => {
    const phaseHeight = renderFlowExportPhase(context, phase, padding, cursorY, contentWidth, false);
    if (draw) renderFlowExportPhase(context, phase, padding, cursorY, contentWidth, true);
    cursorY += phaseHeight + (phaseIndex < team.flow.phases.length - 1 ? sectionGap : 0);
  });
  cursorY += 34;
  if (draw) {
    drawFlowExportText(context, `PGR 操作流程 · ${new Date().toLocaleDateString("zh-CN")}`, padding, cursorY, contentWidth, {
      size: 12,
      weight: 650,
      color: "#71858f",
    });
  }
  return Math.ceil(cursorY + 34);
}

async function exportFlowImage(teamId, button) {
  const team = teamById.get(teamId);
  if (!team) return toast("请先打开要导出的流程", "error");

  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = "生成中…";
  setStatus("正在导出图片", "saving");

  try {
    if (document.fonts?.ready) await document.fonts.ready;
    const measureCanvas = document.createElement("canvas");
    const measureContext = measureCanvas.getContext("2d");
    if (!measureContext) throw new Error("浏览器不支持图片画布");
    const logicalWidth = 1200;
    const logicalHeight = renderFlowExportImage(measureContext, team, false);
    const scale = Math.min(2, 15000 / logicalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(logicalWidth * scale));
    canvas.height = Math.max(1, Math.round(logicalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器不支持图片画布");
    context.scale(scale, scale);
    context.fillStyle = "#e8f0f4";
    context.fillRect(0, 0, logicalWidth, logicalHeight);
    renderFlowExportImage(context, team, true);

    const png = await canvasToPng(canvas);
    const pngUrl = URL.createObjectURL(png);
    const anchor = document.createElement("a");
    anchor.href = pngUrl;
    anchor.download = `${safeFilename(team.displayName)}-操作流程-${new Date().toISOString().slice(0, 10)}.png`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
    toast("流程长图已导出，可发送到手机查看");
  } catch (error) {
    toast(`导出失败：${error.message}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
    showDataStatus();
  }
}

function exportJson() {
  const blob = new Blob([`${JSON.stringify(state.data, null, 2)}\n`], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `warzone-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("已导出当前资料");
}

function openDataMenu() {
  let storageNote = "可以导出当前资料，或重新载入已保存的版本。";
  if (offline) {
    storageNote = offlineStore.sessionOnly
      ? "修改仅在本次打开期间保留。关闭前请另存为 HTML。"
      : "修改保存在当前浏览器。要分享最新配队或换设备继续编辑，请另存为 HTML。";
  }
  openModal(`
    <header class="modal-head"><h2>数据与分享</h2><button class="modal-close" type="button" data-modal-action="close" aria-label="关闭">×</button></header>
    <p class="modal-intro">${storageNote}</p>
    <div class="offline-files">
      ${offline ? '<button class="primary-button" id="downloadHtmlButton">另存为单文件 HTML</button>' : ""}
      <div class="offline-tools">
        <button class="secondary-button" id="exportJsonButton">导出 JSON</button>
        ${offline ? `<button class="secondary-button" id="importJsonButton">导入 JSON</button>
        <button class="secondary-button" id="historyButton" aria-expanded="false" aria-controls="backupHistory">历史备份</button>` : ""}
        <button class="secondary-button" id="reloadDataButton">重新载入</button>
      </div>
      <input id="importJsonInput" type="file" accept=".json,application/json" hidden />
      <div id="backupHistory" aria-live="polite" hidden></div>
    </div>`, "modal-small");

  document.querySelector("#exportJsonButton").onclick = exportJson;
  document.querySelector("#reloadDataButton").onclick = () => {
    closeModal();
    loadData({ announce: true });
  };
  if (!offline) return;

  const fileInput = document.querySelector("#importJsonInput");
  document.querySelector("#importJsonButton").onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      // The save dialog will ask how to classify any new operation tokens.
      const data = validateOfflineDataset(JSON.parse(await file.text()), { checkOperations: false });
      if (fileInput.isConnected) confirmDatasetReplacement(data, `导入「${file.name}」`);
    } catch (error) {
      toast(`导入失败：${error instanceof SyntaxError ? "文件不是有效的 JSON" : error.message}`, "error");
    } finally {
      fileInput.value = "";
    }
  };
  document.querySelector("#downloadHtmlButton").onclick = () => {
    try {
      offlineStore.exportHtml(state.data);
      toast("已生成包含当前资料的 HTML");
    } catch (error) {
      toast(`导出失败：${error.message}`, "error");
    }
  };
  document.querySelector("#historyButton").onclick = toggleBackupHistory;
}

function confirmDatasetReplacement(data, action) {
  if (confirm(`${action}将用 ${data.teams.length} 支队伍、${data.characters.length} 名角色替换当前资料。继续吗？`)) {
    requestDatasetSave(data, "资料已更新");
  }
}

async function toggleBackupHistory(event) {
  const button = event.currentTarget;
  const historyPanel = document.querySelector("#backupHistory");
  historyPanel.hidden = !historyPanel.hidden;
  button.setAttribute("aria-expanded", String(!historyPanel.hidden));
  if (historyPanel.hidden) return;
  historyPanel.textContent = "正在读取备份…";
  try {
    const backups = await offlineStore.listBackups();
    if (!backups.length) {
      historyPanel.textContent = "还没有备份。首次保存后，可以在这里恢复之前的资料。";
      return;
    }
    historyPanel.innerHTML = `<label class="field"><span>选择保存前的版本</span><select id="backupSelect"></select></label>
      <button class="secondary-button" id="restoreBackupButton">恢复所选备份</button>`;
    const select = historyPanel.querySelector("select");
    for (const backup of backups) {
      const time = new Date(backup.savedAt).toLocaleString("zh-CN", { hour12: false });
      select.add(new Option(`版本 ${backup.id} · ${time}`));
    }
    historyPanel.querySelector("button").onclick = async () => {
      try {
        const data = await offlineStore.readBackup(backups[select.selectedIndex].id);
        if (select.isConnected) confirmDatasetReplacement(data, "恢复所选备份");
      } catch (error) {
        toast(error.message, "error");
      }
    };
  } catch (error) {
    historyPanel.textContent = error.message;
  }
}

async function readServerData() {
  const response = await fetch(`/api/data?t=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function loadData({ announce = false } = {}) {
  setStatus("正在读取", "saving");
  try {
    state.data = offline ? await offlineStore.load() : await readServerData();
    rebuildMaps();
    showDataStatus();
    if (announce) toast("已重新载入资料");
    const route = parseRoute();
    if ((route.view === "team" && !teamById.has(route.id)) || (route.view === "character" && !characterById.has(route.id))) navigate("teams", null, { replace: true });
    else routeFromLocation();
  } catch (error) {
    setStatus("读取失败", "error");
    app.innerHTML = `<section class="error-state"><h1>无法读取资料</h1><p>${escapeHtml(error.message)}</p><button class="primary-button" data-action="retry-load">重试</button></section>`;
  }
}

app.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  if (action === "new-team") openNewTeamEditor();
  else if (action === "new-character") openCharacterEditor();
  else if (action === "view-team") navigate("team", target.dataset.teamId, { origin: { view: "teams", id: null } });
  else if (action === "view-team-from-character") navigate("team", target.dataset.teamId, { origin: { view: "character", id: target.dataset.characterId } });
  else if (action === "edit-team") openTeamEditor(target.dataset.teamId);
  else if (action === "view-character") navigate("character", target.dataset.characterId);
  else if (action === "edit-character") openCharacterEditor(target.dataset.characterId);
  else if (action === "go-characters") navigate("characters");
  else if (action === "return-team-origin") returnFromTeam();
  else if (action === "export-flow") exportFlowImage(target.dataset.teamId, target);
  else if (action === "filter-team") {
    state.teamEnergy = target.dataset.energy;
    document.querySelectorAll("[data-action='filter-team']").forEach((button) => button.classList.toggle("is-active", button === target));
    applyTeamFilter();
  } else if (action === "close-team-panel") {
    state.teamPanels[target.dataset.panel] = false;
    renderTeamDetail(state.selectedId);
  } else if (action === "toggle-team-panel") {
    state.teamPanels[target.dataset.panel] = !state.teamPanels[target.dataset.panel];
    renderTeamDetail(state.selectedId);
  } else if (action === "retry-load") loadData({ announce: true });
});

app.addEventListener("input", (event) => {
  if (event.target.id === "teamSearch") applyTeamFilter();
  if (event.target.id === "characterSearch") applyCharacterFilter();
});

app.addEventListener("keydown", (event) => {
  if ((event.key === "Enter" || event.key === " ") && event.target.matches("[role='button'][data-action]")) {
    event.preventDefault();
    event.target.click();
  }
});

modalRoot.addEventListener("click", (event) => {
  if (event.target.dataset.deleteBackdrop === "true") {
    closeDeleteConfirmation();
    return;
  }
  if (event.target.dataset.modalBackdrop === "true") return requestCloseModal();
  const target = event.target.closest("[data-modal-action]");
  if (!target) return;
  const action = target.dataset.modalAction;
  if (action === "close") requestCloseModal();
  else if (action === "delete-cancel") closeDeleteConfirmation();
  else if (action === "delete-confirm" && pendingDelete) {
    const callback = pendingDelete.onConfirm;
    closeDeleteConfirmation();
    callback();
  } else if (action === "delete-character") requestCharacterDelete(target.dataset.characterId);
  else if (action === "delete-team") requestTeamDelete(target.dataset.teamId);
  else if (action === "delete-profession") requestProfessionDelete(target.dataset.profession);
  else if (action === "move-step" && teamEditor) {
    teamEditor.scrollTop = modalRoot.querySelector(".modal-panel")?.scrollTop || 0;
    syncTeamEditorFromDom(false);
    const team = teamEditor.draftData.teams.find((item) => item.id === teamEditor.teamId);
    const phase = team.flow.phases[Number(target.dataset.phaseIndex)];
    const index = Number(target.dataset.stepIndex);
    const next = index + Number(target.dataset.direction);
    if (next >= 0 && next < phase.steps.length) [phase.steps[index], phase.steps[next]] = [phase.steps[next], phase.steps[index]];
    renderTeamEditor();
  } else if (action === "delete-step" && teamEditor) {
    teamEditor.scrollTop = modalRoot.querySelector(".modal-panel")?.scrollTop || 0;
    syncTeamEditorFromDom(false);
    const team = teamEditor.draftData.teams.find((item) => item.id === teamEditor.teamId);
    const phase = team.flow.phases[Number(target.dataset.phaseIndex)];
    if (phase.steps.length <= 1) return toast("每个阶段至少保留一个步骤", "error");
    phase.steps.splice(Number(target.dataset.stepIndex), 1);
    renderTeamEditor();
  } else if (action === "add-step" && teamEditor) {
    teamEditor.scrollTop = modalRoot.querySelector(".modal-panel")?.scrollTop || 0;
    syncTeamEditorFromDom(false);
    const team = teamEditor.draftData.teams.find((item) => item.id === teamEditor.teamId);
    const phaseIndex = Number(target.dataset.phaseIndex);
    const phase = team.flow.phases[phaseIndex];
    const actorId = team.lineup[0].characterId;
    const actorLabel = characterById.get(actorId)?.shortName || "角色";
    if (target.dataset.stepMode === "alternating") {
      phase.steps.push({
        mode: "alternating", actorId, actorLabel, technique: "错轮轴",
        selectionRule: { type: "alternateEachLoop", initialVariant: "A", order: ["A", "B"] },
        variants: ["A", "B"].map((id) => ({ id, text: "", sequence: [] })),
      });
    } else {
      phase.steps.push({ mode: "standard", actorId, actorLabel, text: "出场", sequence: ["出场"] });
    }
    renderTeamEditor();
    const added = modalRoot.querySelector(`.flow-edit-step[data-phase-index="${phaseIndex}"][data-step-index="${phase.steps.length - 1}"]`);
    added.querySelector("textarea").focus();
  } else if (action === "unknown-modify") {
    document.querySelector("#unknownOperationLayer")?.remove();
    pendingUnknown = null;
  } else if (action === "unknown-confirm" && pendingUnknown) {
    const decisions = pendingUnknown.tokens.map((token, index) => ({ token, category: document.querySelector(`[data-unknown-index="${index}"]`).value }));
    addKnownOperations(pendingUnknown.draftData, decisions);
    const callback = pendingUnknown.onConfirm;
    document.querySelector("#unknownOperationLayer")?.remove();
    pendingUnknown = null;
    callback();
  }
});

modalRoot.addEventListener("change", (event) => {
  if (!event.target.matches(".lineup-character") || !teamEditor) return;
  teamEditor.scrollTop = modalRoot.querySelector(".modal-panel")?.scrollTop || 0;
  syncTeamEditorFromDom(false);
  const team = teamEditor.draftData.teams.find((item) => item.id === teamEditor.teamId);
  const lineupIds = team.lineup.map((member) => member.characterId);
  if (!lineupIds.includes(team.leaderCharacterId)) team.leaderCharacterId = lineupIds[0];
  if (!lineupIds.includes(team.starterCharacterId)) team.starterCharacterId = lineupIds[0];
  renderTeamEditor();
});

modalRoot.addEventListener("submit", (event) => {
  event.preventDefault();
  if (event.target.id === "professionConfigForm") {
    const name = String(new FormData(event.target).get("professionName") || "").trim();
    if (!name) return toast("职业名称不能为空", "error");
    if (catalogProfessionOptions(state.data).includes(name)) return toast(`职业“${name}”已经存在`, "error");
    const draft = deepClone(state.data);
    draft.catalogs.professions.push(name);
    requestDatasetSave(draft, `已新增职业 ${name}`);
  } else if (event.target.id === "energyConfigForm") {
    const draft = deepClone(state.data);
    const changedCharacterTraits = [];
    event.target.querySelectorAll("[data-energy-row][data-energy-column]").forEach((input) => {
      const row = input.dataset.energyRow;
      const column = Number(input.dataset.energyColumn);
      const value = input.value.trim();
      const previousValue = typeof state.data.catalogs.effectTaxonomy[column][row] === "string"
        ? state.data.catalogs.effectTaxonomy[column][row].trim()
        : "";
      if (previousValue !== value) changedCharacterTraits.push({ row, previousValue, value });
      draft.catalogs.effectTaxonomy[column][row] = value || null;
    });
    const unconfiguredTeams = draft.teams.filter((team) => !energyEntry(team.energyRef, draft)?.label);
    if (unconfiguredTeams.length) {
      const names = unconfiguredTeams.map((team) => team.displayName).join("、");
      return toast(`不能清空正在使用的能量：${names}`, "error");
    }
    const clearedCharacterTraits = changedCharacterTraits.filter(({ row, previousValue, value }) =>
      previousValue && !value && draft.characters.some((character) =>
        row === "attribute" ? character.attribute === previousValue : character.effect === previousValue));
    if (clearedCharacterTraits.length) {
      const names = draft.characters.filter((character) => clearedCharacterTraits.some(({ row, previousValue }) =>
        row === "attribute" ? character.attribute === previousValue : character.effect === previousValue))
        .map((character) => character.shortName || character.name).join("、");
      return toast(`不能清空角色正在使用的属性或效应：${names}`, "error");
    }
    changedCharacterTraits.forEach(({ row, previousValue, value }) => {
      if (!previousValue || !value) return;
      draft.characters.forEach((character) => {
        if (row === "attribute" && character.attribute === previousValue) character.attribute = value;
        if (row !== "attribute" && character.effect === previousValue) character.effect = value;
      });
    });
    const configuredAttributes = new Set(characterAttributeOptions(draft));
    const configuredEffects = new Set(characterEffectOptions(draft));
    const unconfiguredCharacters = draft.characters.filter((character) =>
      !configuredAttributes.has(character.attribute) || !configuredEffects.has(character.effect));
    if (unconfiguredCharacters.length) {
      const names = unconfiguredCharacters.map((character) => character.shortName || character.name).join("、");
      return toast(`不能清空角色正在使用的属性或效应：${names}`, "error");
    }
    requestDatasetSave(draft, "能量配置已更新");
  } else if (event.target.id === "characterEditorForm") {
    const draft = deepClone(state.data);
    const characterId = event.target.dataset.characterId;
    const isNew = event.target.dataset.editorMode === "create";
    const character = isNew
      ? newCharacterTemplate(characterId, draft)
      : draft.characters.find((item) => item.id === characterId);
    if (!character) return toast("未找到该角色", "error");
    const formData = new FormData(event.target);
    character.name = String(formData.get("name") || "").trim();
    character.shortName = String(formData.get("shortName") || "").trim();
    character.rank = String(formData.get("rank") || "").trim();
    character.profession = String(formData.get("profession") || "").trim();
    character.attribute = String(formData.get("attribute") || "").trim();
    character.effect = String(formData.get("effect") || "").trim();
    character.hasSignatureWeapon = formData.get("hasSignatureWeapon") !== "false";
    character.weaponResonanceCount = Number(formData.get("weaponResonanceCount"));
    if (![character.name, character.shortName, character.rank, character.profession, character.attribute, character.effect].every(Boolean)) return toast("角色信息不能为空", "error");
    if (!catalogProfessionOptions(draft).includes(character.profession)) return toast("请选择当前职业配置中的职业", "error");
    if (!characterAttributeOptions(draft).includes(character.attribute)) return toast("请选择当前能量配置中的属性", "error");
    if (!characterEffectOptions(draft).includes(character.effect)) return toast("请选择当前能量配置中的效应", "error");
    if (!Number.isInteger(character.weaponResonanceCount) || character.weaponResonanceCount < 0 || character.weaponResonanceCount > 3) return toast("武器共鸣数目必须是 0 到 3", "error");
    if (isNew) draft.characters.push(character);
    draft.teams.forEach((team) => team.flow.phases.forEach((phase) => phase.steps.forEach((step) => {
      if (step.actorId === characterId) step.actorLabel = character.shortName;
    })));
    rebuildCharacterTeams(draft);
    requestDatasetSave(
      draft,
      isNew ? `已创建角色 ${character.name}` : `已更新 ${character.name}`,
      isNew ? () => navigate("characters", null, { replace: true }) : undefined,
    );
  } else if (event.target.id === "teamEditorForm") {
    try {
      syncTeamEditorFromDom(true);
      const team = teamEditor.draftData.teams.find((item) => item.id === teamEditor.teamId);
      const isNew = teamEditor.isNew;
      requestDatasetSave(
        teamEditor.draftData,
        isNew ? `已创建队伍 ${team.displayName}` : `已保存 ${team.displayName}`,
        isNew ? () => {
          state.teamEnergy = "全部";
          navigate("teams", null, { replace: true });
        } : undefined,
      );
    } catch (error) {
      toast(error.message, "error");
    }
  }
});

document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.view)));
document.querySelector("#homeButton").addEventListener("click", () => navigate("teams"));
document.querySelector("#energyConfigButton").addEventListener("click", () => state.data && openEnergyConfig());
document.querySelector("#professionConfigButton").addEventListener("click", () => state.data && openProfessionConfig());
document.querySelector("#operationLegendButton").addEventListener("click", () => state.data && openOperationLegend());
document.querySelector("#offlineButton").addEventListener("click", () => state.data && openDataMenu());
document.body.classList.toggle("offline-mode", offline);
window.addEventListener("popstate", () => state.data && routeFromLocation());
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && modalRoot.innerHTML) {
    if (document.querySelector("#deleteConfirmationLayer")) {
      closeDeleteConfirmation();
    } else if (document.querySelector("#unknownOperationLayer")) {
      document.querySelector("#unknownOperationLayer").remove();
      pendingUnknown = null;
    } else requestCloseModal();
  }
});

loadData();
