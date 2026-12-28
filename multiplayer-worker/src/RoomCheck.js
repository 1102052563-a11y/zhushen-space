// 房间 D20 只处理协作意愿、掷骰和保留结果。加值、优势类型由房主按卡片确定。
const EDGES = new Set(["norm", "adv", "dis"]);
const validText = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max;

export function checkOutcome(check, helpers, roll = () => 1 + Math.floor(Math.random() * 20)) {
  const edge = helpers.length ? check.helpEdge : check.edge;
  const dice = edge === "norm" ? [roll()] : [roll(), roll()];
  const chosen = edge === "dis" ? Math.min(...dice) : Math.max(...dice);
  const total = chosen + check.modifier;
  const success = chosen === 20 || (chosen !== 1 && total >= check.dc);
  return { dice, chosen, edge, total, success, helpers };
}

function online(seats, id) {
  return id === "HOST" || seats.some(s => s.seatId === id && !s.offlineUntil);
}

// 调用前已核对回合号、房间模式、当前阶段；仅成功时改动 turn.check。
export function updateCheck(turn, msg, actor, seats, hostName) {
  const host = actor.role === "host";
  if (!host && (actor.role !== "player" || msg.type !== "choose_check")) return "仅房主可管理检定，玩家只能提交本人选择。";
  const existing = turn.check;
  if (existing?.result) return "本轮检定已有结果，不能重投、撤销或替换。";
  if (msg.type === "open_check") {
    if (existing) return "当前有待决检定，请先掷骰或取消。";
    const { id, action, skill, dc, lead, leadName, modifier, edge, helpEdge } = msg.check || {};
    if (!validText(id, 128) || !validText(action, 100) || !validText(skill, 40) ||
        !validText(leadName, 100) || !Number.isInteger(dc) || dc < 5 || dc > 30 ||
        !Number.isSafeInteger(modifier) || !Number.isSafeInteger(modifier + 20) ||
        !EDGES.has(edge) || !EDGES.has(helpEdge)) return "请核对检定名称、技能、难度、加值和优势。";
    if (!online(seats, lead)) return "请选择在线的主判玩家。";
    // 只接收声明字段，协助意愿及结果必须由房间单独确认。
    turn.check = {
      id, action: action.trim(), skill: skill.trim(), dc, lead, leadName: leadName.trim(),
      modifier, edge, helpEdge, choices: lead === "HOST" ? { HOST: "lead" } : {},
    };
    return;
  }
  if (!existing || msg.checkId !== existing.id) return "检定已变更，请核对后再操作。";
  if (msg.type === "cancel_check") {
    delete turn.check;
    return;
  }
  if (msg.type === "choose_check") {
    const id = host ? "HOST" : actor.seatId;
    if (msg.choice !== "solo" && msg.choice !== (id === existing.lead ? "lead" : "help"))
      return "主判者可接受或独行，其他队员可协助或独行。";
    existing.choices[id] = msg.choice;
    return;
  }
  if (!online(seats, existing.lead) || existing.choices[existing.lead] !== "lead") return "请等待主判玩家在线并同意。";
  const helpers = existing.choices.HOST === "help" ? [hostName] : [];
  for (const seat of seats) {
    if (seat.offlineUntil || existing.choices[seat.seatId] !== "help") continue;
    const real = seat.snapshot?.name;
    helpers.push(validText(real, 100) ? real.trim() : seat.name);
  }
  existing.result = checkOutcome(existing, helpers);
}
