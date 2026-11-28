function validateOfflineDataset(data, { checkOperations = true } = {}) {
  function requireValue(condition, message) {
    if (!condition) throw new Error(message);
  }

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const hasText = (value) => typeof value === "string" && value.trim().length > 0;
  const isTextList = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");

  function collectIds(items, label) {
    requireValue(Array.isArray(items), `${label}列表格式不正确`);
    const ids = new Set();
    for (const item of items) {
      requireValue(isObject(item) && hasText(item.id) && !ids.has(item.id), `${label}编号缺失或重复`);
      ids.add(item.id);
    }
    return ids;
  }

  function validateSequence(sequence) {
    requireValue(isTextList(sequence) && sequence.length > 0 && sequence.every(hasText), "流程步骤必须包含非空的操作文本");
  }

  function validateStep(step, lineupIds) {
    requireValue(isObject(step) && lineupIds.has(step.actorId), "流程中的操作角色必须属于当前队伍");
    if (step.mode !== "alternating") {
      validateSequence(step.sequence);
      return;
    }
    requireValue(Array.isArray(step.variants) && step.variants.length >= 2, "交替步骤至少需要两个变体");
    const variantIds = collectIds(step.variants, "交替变体");
    for (const variant of step.variants) validateSequence(variant.sequence);
    const rule = step.selectionRule;
    requireValue(isObject(rule) && variantIds.has(rule.initialVariant), "交替步骤必须指定已存在的首次变体");
    requireValue(isTextList(rule.order) && rule.order.length > 0 && rule.order.every((id) => variantIds.has(id)), "交替顺序中含有未设置的变体");
  }

  requireValue(isObject(data), "无法识别这份战区资料");
  const characterIds = collectIds(data.characters, "角色");
  collectIds(data.teams, "队伍");
  const catalogs = data.catalogs;
  requireValue(isObject(catalogs), "未找到有效的配置资料");
  const professions = catalogs.professions;
  requireValue(isTextList(professions) && professions.every((name) => hasText(name) && name === name.trim()) &&
    new Set(professions).size === professions.length, "职业列表格式有误，或职业名称为空、重复或首尾含空格");
  requireValue(hasText(catalogs.noneEffect) && catalogs.noneEffect === catalogs.noneEffect.trim(), "无效应名称配置不能为空");
  requireValue(Array.isArray(catalogs.effectTaxonomy) && catalogs.effectTaxonomy.length === 6, "能量配置必须恰好包含六列");
  for (const column of catalogs.effectTaxonomy) {
    requireValue(isObject(column), "能量配置中有无法读取的列");
    for (const { key } of energyRows) {
      requireValue(column[key] == null || typeof column[key] === "string", "能量配置单元格只能是文本或空值");
    }
  }
  requireValue(catalogs.knownOperationTokens == null || isTextList(catalogs.knownOperationTokens), "已登记的操作列表格式不正确");
  requireValue(catalogs.operationGroups == null ||
    (isObject(catalogs.operationGroups) && Object.values(catalogs.operationGroups).every(isTextList)), "操作分类列表格式不正确");
  requireValue(catalogs.operationPresentation == null || isObject(catalogs.operationPresentation), "操作图例格式不正确");

  const attributes = characterAttributeOptions(data);
  const effects = characterEffectOptions(data);
  for (const character of data.characters) {
    requireValue([character.name, character.shortName, character.rank].every(hasText), "角色名称、简称和阶级不能为空");
    requireValue(professions.includes(character.profession), `角色 ${character.name} 的职业未在职业配置中`);
    requireValue(attributes.includes(character.attribute), `角色 ${character.name} 的属性未在能量配置中`);
    requireValue(effects.includes(character.effect), `角色 ${character.name} 的效应未在能量配置中`);
    requireValue(typeof character.hasSignatureWeapon === "boolean", "角色专武状态必须是有或无");
    const count = character.weaponResonanceCount;
    requireValue(Number.isInteger(count) && count >= 0 && count <= 3, "角色武器共鸣数目必须是 0 到 3 的整数");
  }

  for (const team of data.teams) {
    requireValue(hasText(team.name) && hasText(team.displayName), "队伍名称和显示名称不能为空");
    requireValue(energyEntry(team.energyRef, data)?.label, `请为${team.displayName}选择已配置的能量`);
    requireValue(Array.isArray(team.lineup) && team.lineup.length === 3, `${team.displayName} 必须恰好有三名角色`);
    const lineupIds = new Set();
    for (const member of team.lineup) {
      requireValue(isObject(member) && characterIds.has(member.characterId) && !lineupIds.has(member.characterId),
        `${team.displayName} 的三名角色必须有效且不重复`);
      lineupIds.add(member.characterId);
      requireValue(member.consciousness == null || (Array.isArray(member.consciousness) &&
        member.consciousness.every((item) => typeof item === "string" || (isObject(item) && hasText(item.name)))), "意识配置必须是包含名称的列表");
      for (const field of ["resonance", "weaponResonance", "auxiliaryMachine"]) {
        requireValue(member[field] == null || isTextList(member[field]), "共鸣、武器共鸣或辅机列表格式不正确");
      }
    }
    requireValue(lineupIds.has(team.leaderCharacterId) && lineupIds.has(team.starterCharacterId), "队长和首发必须属于当前队伍");
    const phases = team.flow?.phases;
    requireValue(Array.isArray(phases) && phases.length > 0, "队伍流程不能为空");
    for (const phase of phases) {
      requireValue(isObject(phase) && ["startup", "loop"].includes(phase.type), "流程阶段只能是启动或循环");
      requireValue(Array.isArray(phase.steps), "无法读取此阶段的操作步骤");
      for (const step of phase.steps) validateStep(step, lineupIds);
    }
  }

  requireValue(data.indexes == null || isObject(data.indexes), "角色与队伍的关联资料格式不正确");
  const unknown = checkOperations ? findUnknownOperations(data) : [];
  if (unknown.length) {
    const error = new Error(`发现未登记的操作：${unknown.join("、")}`);
    error.tokens = unknown;
    throw error;
  }
  rebuildCharacterTeams(data);
  return data;
}
