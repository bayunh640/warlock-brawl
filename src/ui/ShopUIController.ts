import { BOT_DIFFICULTY_LABELS, type BotDifficulty } from '../ai/BotController.ts';
import {
  SKILL_CATALOG,
  SKILL_SCHOOLS,
  type ConfigurableSkillId,
  type SkillId,
} from '../config/constants.ts';
import {
  CONSUMABLE_CATALOG,
  CONSUMABLE_LIST,
  ECONOMY,
  PASSIVE_ITEM_CATALOG,
  PASSIVE_ITEM_LIST,
  SKILL_UNLOCK_COSTS,
  buyConsumable,
  buyPassiveItem,
  buySkill,
  canBuySkill,
  cloneEconomyState,
  getOwnedSkillInSchool,
  getOwnedSkills,
  getSkillInvestedGold,
  getSkillLevel,
  getSkillStatPreview,
  getUpgradeCost,
  refundConsumable,
  sellConsumable,
  sellPassiveItem,
  sellSkill,
  upgradeSkill,
  type ConsumableId,
  type ParticipantEconomyState,
} from '../config/economy.ts';
import { SKILL_ICON_SVGS } from './SkillIcons.ts';
import { attachLongPressSlotSwap } from './SlotDragSwap.ts';

export type ShopTab = 'skills' | 'items' | 'consumables';

export interface ShopOpponentIntel {
  id: string;
  displayLabel: string;
  portraitUrl?: string;
  points: number;
  econ: ParticipantEconomyState;
}

export interface ShopRenderContext {
  currentRound: number;
  standingText: string;
  playerHeroName: string;
  playerHeroPortraitUrl: string;
  playerHeroAccent: string;
  playerEcon: ParticipantEconomyState;
  botDifficulty: BotDifficulty;
  opponents: ShopOpponentIntel[];
}

export interface ScoreboardParticipantView {
  id: string;
  displayLabel: string;
  portraitUrl?: string;
  isPlayer: boolean;
  placement: number;
  directDmg: number;
  indirectDmg: number;
  kills: number;
  lavaExecs: number;
  consumableUsed: ConsumableId | null;
  skills: SkillId[];
  econ: ParticipantEconomyState | null;
  tournamentPoints: number;
}

export interface ShopUIHandlers {
  onReturnToTitle: () => void;
  onLaunchRound: () => void;
  onTransaction: (action: 'select' | 'buy' | 'undo') => void;
  getRenderContext: () => ShopRenderContext;
  onPlayerEconReplaced: (nextState: ParticipantEconomyState) => void;
  isShopActive: () => boolean;
}

/**
 * Encapsulates the 6-Round Economy Shop modal (buy/upgrade/sell/undo/reset)
 * and the post-round 4-Player FFA Scoreboard renderer.
 */
export class ShopUIController {
  private readonly modalShop = document.getElementById('modal-shop');
  private readonly shopCard = document.querySelector('#modal-shop .shop-card') as HTMLElement | null;
  private readonly shopRoundBadge = document.getElementById('shop-round-badge');
  private readonly shopHeroPill = document.getElementById('shop-hero-pill');
  private readonly shopScorePill = document.getElementById('shop-score-pill');
  private readonly shopGoldPill = document.getElementById('shop-gold-pill');
  private readonly shopIncomeBar = document.getElementById('shop-income-bar');
  private readonly shopOwnedSkills = document.getElementById('shop-owned-skills');
  private readonly shopGearTitle = document.getElementById('shop-gear-title');
  private readonly shopOwnedGear = document.getElementById('shop-owned-gear');
  private readonly shopBotIntel = document.getElementById('shop-bot-intel');
  private readonly shopCatalog = document.getElementById('shop-catalog');
  private readonly shopUndoBtn = document.getElementById('shop-undo-btn') as HTMLButtonElement | null;
  private readonly shopResetBtn = document.getElementById('shop-reset-btn') as HTMLButtonElement | null;
  private readonly shopStartRoundBtn = document.getElementById('shop-start-round');
  private readonly shopTabSkillsBtn = document.getElementById('shop-tab-skills');
  private readonly shopTabItemsBtn = document.getElementById('shop-tab-items');
  private readonly shopTabConsumablesBtn = document.getElementById('shop-tab-consumables');

  private readonly handlers: ShopUIHandlers;
  private shopTab: ShopTab = 'skills';
  private roundBaseline: ParticipantEconomyState | null = null;
  private undoStack: ParticipantEconomyState[] = [];
  private readonly detachShopSwap: (() => void) | null = null;

  constructor(handlers: ShopUIHandlers) {
    this.handlers = handlers;
    this.bindEvents();
    if (this.shopOwnedSkills) {
      this.detachShopSwap = attachLongPressSlotSwap(this.shopOwnedSkills, {
        ignoreSelector: '.shop-tiny-btn',
        onSwap: (fromIdx, toIdx) => this.swapShopSkillSlots(fromIdx, toIdx),
      });
    }
  }

  private bindEvents(): void {
    document.getElementById('shop-return-menu')?.addEventListener('click', () => {
      this.handlers.onReturnToTitle();
    });
    this.shopUndoBtn?.addEventListener('click', () => this.undoLastAction());
    this.shopResetBtn?.addEventListener('click', () => this.resetRoundPurchases());
    this.modalShop?.addEventListener('contextmenu', (e) => {
      if (!this.handlers.isShopActive()) return;
      e.preventDefault();
      this.undoLastAction();
    });
    this.shopStartRoundBtn?.addEventListener('click', () => {
      this.handlers.onLaunchRound();
    });
    this.shopTabSkillsBtn?.addEventListener('click', () => {
      this.shopTab = 'skills';
      this.render();
    });
    this.shopTabItemsBtn?.addEventListener('click', () => {
      this.shopTab = 'items';
      this.render();
    });
    this.shopTabConsumablesBtn?.addEventListener('click', () => {
      this.shopTab = 'consumables';
      this.render();
    });
    window.addEventListener('resize', this.onWindowResize);
  }

  private readonly onWindowResize = (): void => {
    this.fitShopToViewport();
  };

  // Fit five schools on laptops. Smaller screens use the scrollable CSS layout.
  public fitShopToViewport(): void {
    const card = this.shopCard;
    if (!card || !this.modalShop || this.modalShop.classList.contains('hidden')) return;
    card.style.transform = '';
    if (window.matchMedia('(max-width: 839px), (max-height: 539px)').matches) return;
    const naturalH = card.offsetHeight;
    const naturalW = card.offsetWidth;
    if (naturalH <= 0 || naturalW <= 0) return;
    const availH = window.innerHeight - 16;
    const availW = window.innerWidth - 16;
    const scale = Math.min(1, availH / naturalH, availW / naturalW);
    if (scale < 0.995) {
      card.style.transform = `scale(${scale.toFixed(4)})`;
    }
  }

  public open(initialPlayerEcon: ParticipantEconomyState, resetTab = false): void {
    if (resetTab) this.shopTab = 'skills';
    this.roundBaseline = cloneEconomyState(initialPlayerEcon);
    this.undoStack.length = 0;
    this.modalShop?.classList.remove('hidden');
    this.render();
    this.shopCard?.scrollTo(0, 0);
  }

  public hide(): void {
    this.modalShop?.classList.add('hidden');
  }

  private runTransaction(mutate: (state: ParticipantEconomyState) => boolean): void {
    const ctx = this.handlers.getRenderContext();
    const prev = cloneEconomyState(ctx.playerEcon);
    if (mutate(ctx.playerEcon)) {
      this.undoStack.push(prev);
      const spent = prev.gold - ctx.playerEcon.gold;
      this.handlers.onTransaction(spent === 0 ? 'select' : spent > 0 ? 'buy' : 'undo');
      this.render();
    }
  }

  private undoLastAction(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.handlers.onPlayerEconReplaced(prev);
    this.handlers.onTransaction('undo');
    this.render();
  }

  private resetRoundPurchases(): void {
    if (!this.roundBaseline || this.undoStack.length === 0) return;
    this.handlers.onPlayerEconReplaced(cloneEconomyState(this.roundBaseline));
    this.handlers.onTransaction('undo');
    this.undoStack.length = 0;
    this.render();
  }

  private swapShopSkillSlots(fromIdx: number, toIdx: number): void {
    if (fromIdx < 1 || fromIdx > 4 || toIdx < 1 || toIdx > 4 || fromIdx === toIdx) return;
    this.runTransaction((state) => {
      if (state.slots[fromIdx] === null && state.slots[toIdx] === null) return false;
      const tmp = state.slots[fromIdx];
      state.slots[fromIdx] = state.slots[toIdx];
      state.slots[toIdx] = tmp;
      return true;
    });
  }

  public dispose(): void {
    this.detachShopSwap?.();
    window.removeEventListener('resize', this.onWindowResize);
  }

  public render(): void {
    if (!this.modalShop) return;
    const ctx = this.handlers.getRenderContext();
    const p = ctx.playerEcon;

    if (this.shopRoundBadge) {
      this.shopRoundBadge.textContent = `第 ${ctx.currentRound} / ${ECONOMY.TOTAL_ROUNDS} 回合`;
    }
    if (this.shopHeroPill) {
      this.shopHeroPill.style.borderColor = ctx.playerHeroAccent;
      this.shopHeroPill.innerHTML = `<img class="shop-hero-avatar" src="${ctx.playerHeroPortraitUrl}" alt="${ctx.playerHeroName}" /><span>${ctx.playerHeroName}</span><span class="shop-hero-lock">🔒 已锁定</span>`;
    }
    if (this.shopScorePill) {
      this.shopScorePill.textContent = ctx.standingText;
    }
    if (this.shopGoldPill) {
      this.shopGoldPill.textContent = `💰 ${p.gold} G`;
    }
    const undoDepth = this.undoStack.length;
    if (this.shopUndoBtn) {
      this.shopUndoBtn.disabled = undoDepth === 0;
      this.shopUndoBtn.textContent =
        undoDepth > 0 ? `↶ 撤销 (右键 · ${undoDepth})` : '↶ 撤销 (右键)';
    }
    if (this.shopResetBtn) {
      this.shopResetBtn.disabled = undoDepth === 0;
    }
    if (this.shopStartRoundBtn) {
      this.shopStartRoundBtn.textContent = `开始第 ${ctx.currentRound} 回合 ▶`;
    }

    // Round settlement breakdown banner
    if (this.shopIncomeBar) {
      const bd = p.lastBreakdown;
      if (bd) {
        this.shopIncomeBar.classList.remove('hidden');
        this.shopIncomeBar.classList.toggle('lost', !bd.wonRound);
        const parts: string[] = [
          `第 ${bd.roundNumber} 回合${bd.wonRound ? '胜出' : '落败'}`,
          `回合低保 +${bd.stipend}G`,
        ];
        if (bd.damageGold > 0) parts.push(`伤害赏金 +${bd.damageGold}G`);
        if (bd.killGold > 0) parts.push(`击杀 +${bd.killGold}G`);
        if (bd.lavaExecGold > 0) parts.push(`🔥熔岩处决 +${bd.lavaExecGold}G`);
        parts.push(`${bd.wonRound ? '胜场' : '连败补贴'} +${bd.resultGold}G`);
        if (bd.firstOutGold > 0) parts.push(`🕊️首淘抚恤 +${bd.firstOutGold}G`);
        if (bd.savingsGold > 0) parts.push(`余韵 +${bd.savingsGold}G`);
        this.shopIncomeBar.innerHTML = `${parts.join(' · ')} &nbsp;⇒&nbsp; <strong>本轮共入账 +${bd.total} G</strong>`;
      } else {
        this.shopIncomeBar.classList.add('hidden');
      }
    }

    // Owned 5 skill slots strip
    if (this.shopOwnedSkills) {
      this.shopOwnedSkills.innerHTML = '';
      p.slots.forEach((skillId, idx) => {
        const card = document.createElement('div');
        if (idx > 0) {
          card.dataset.swapSlot = String(idx);
          card.title = '左键长按拖拽可与其他技能槽互换位置';
        }
        if (!skillId) {
          card.className = 'shop-slot-card empty';
          card.innerHTML = `<span>槽位 ${idx + 1}</span><span>空位</span>`;
          this.shopOwnedSkills!.appendChild(card);
          return;
        }
        const def = SKILL_CATALOG[skillId];
        const lv = getSkillLevel(p, skillId);
        const upCost = getUpgradeCost(lv);
        card.className = `shop-slot-card ${lv === 2 ? 'lv2' : lv === 3 ? 'lv3' : ''}`;
        card.innerHTML = `
          ${SKILL_ICON_SVGS[skillId]}
          <span class="skill-name">${def.name}</span>
          <span class="shop-slot-lv">Lv.${lv}${lv === 3 ? ' MAX' : ''}</span>
          <div class="shop-slot-btns"></div>
        `;
        const btnWrap = card.querySelector('.shop-slot-btns') as HTMLElement;
        if (upCost !== null) {
          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = 'shop-tiny-btn';
          upBtn.textContent = `升Lv.${lv + 1} ${upCost}G`;
          upBtn.disabled = p.gold < upCost;
          upBtn.onclick = () => {
            this.runTransaction((state) => upgradeSkill(state, skillId).ok);
          };
          btnWrap.appendChild(upBtn);
        }
        if (idx > 0) {
          const refund = Math.floor(
            getSkillInvestedGold(p, skillId as ConfigurableSkillId) * ECONOMY.SELL_REFUND_RATIO,
          );
          const sellBtn = document.createElement('button');
          sellBtn.type = 'button';
          sellBtn.className = 'shop-tiny-btn sell';
          sellBtn.textContent = `卖+${refund}G`;
          sellBtn.onclick = () => {
            this.runTransaction((state) => sellSkill(state, skillId as ConfigurableSkillId).ok);
          };
          btnWrap.appendChild(sellBtn);
        }
        this.shopOwnedSkills!.appendChild(card);
      });
    }

    const itemsUnlocked = ctx.currentRound >= ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND;
    const consumablesUnlocked = ctx.currentRound >= ECONOMY.CONSUMABLE_UNLOCK_ROUND;

    // Owned passive items + consumable strip
    if (this.shopGearTitle) {
      const unlockHints: string[] = [];
      if (!itemsUnlocked) unlockHints.push(`R${ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND}解锁装备`);
      if (!consumablesUnlocked) unlockHints.push(`R${ECONOMY.CONSUMABLE_UNLOCK_ROUND}解锁卷轴`);
      const unlockTag = unlockHints.length > 0 ? ` · ${unlockHints.join(' / ')}` : '';
      this.shopGearTitle.textContent = `装备栏 (${p.items.length}/${ECONOMY.MAX_PASSIVE_ITEMS}) 与 主动卷轴 (${p.consumable ? 1 : 0}/1)${unlockTag}`;
    }
    if (this.shopOwnedGear) {
      this.shopOwnedGear.innerHTML = '';
      if (p.items.length === 0 && !p.consumable) {
        this.shopOwnedGear.innerHTML = `<span class="shop-gear-empty">暂无装备与卷轴（R${ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND} 解锁装备 · R${ECONOMY.CONSUMABLE_UNLOCK_ROUND} 解锁卷轴）</span>`;
      } else {
        for (const itemId of p.items) {
          const item = PASSIVE_ITEM_CATALOG[itemId];
          const refund = Math.floor(item.cost * ECONOMY.SELL_REFUND_RATIO);
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'shop-gear-chip';
          chip.title = `${item.summary}（点击半价出售 +${refund}G）`;
          chip.textContent = `${item.icon} ${item.name} [卖+${refund}G]`;
          chip.onclick = () => {
            this.runTransaction((state) => sellPassiveItem(state, itemId).ok);
          };
          this.shopOwnedGear.appendChild(chip);
        }
        if (p.consumable) {
          const cons = CONSUMABLE_CATALOG[p.consumable];
          // A carried scroll can be sold and bought again in this very shop.
          // While it has never left the slot, every snapshot still contains it.
          const isCarriedOver = this.roundBaseline?.consumable === p.consumable
            && this.undoStack.every(before => before.consumable === p.consumable);
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'shop-gear-chip consumable';
          if (isCarriedOver) {
            const sellVal = Math.floor(cons.cost * ECONOMY.SELL_REFUND_RATIO);
            chip.title = `${cons.summary}（上回合未释放保留，点击半价出售 +${sellVal}G）`;
            chip.textContent = `${cons.icon} ${cons.name} [保留 · 卖+${sellVal}G]`;
            chip.onclick = () => {
              this.runTransaction((state) => sellConsumable(state) > 0);
            };
          } else {
            chip.title = `${cons.summary}（本回合新购，开战前点击全额退换 +${cons.cost}G）`;
            chip.textContent = `${cons.icon} ${cons.name} [退+${cons.cost}G]`;
            chip.onclick = () => {
              this.runTransaction((state) => refundConsumable(state) > 0);
            };
          }
          this.shopOwnedGear.appendChild(chip);
        }
      }
    }

    // 3-Enemy FFA Bot Intel Strip
    if (this.shopBotIntel) {
      const diffText = BOT_DIFFICULTY_LABELS[ctx.botDifficulty];
      const rows = ctx.opponents.map((opp) => {
        const b = opp.econ;
        const botSkillsText = getOwnedSkills(b)
          .map((id) => `${SKILL_CATALOG[id].name}Lv.${getSkillLevel(b, id)}`)
          .join('·');
        const botItemsText =
          b.items.length > 0
            ? b.items
                .map((id) => `${PASSIVE_ITEM_CATALOG[id].icon}${PASSIVE_ITEM_CATALOG[id].name}`)
                .join('/')
            : '无装备';
        const botConsText = b.consumable ? `·${CONSUMABLE_CATALOG[b.consumable].icon}` : '';
        const avatarHtml = opp.portraitUrl
          ? `<img class="intel-avatar" src="${opp.portraitUrl}" alt="" />`
          : '';
        const fullText = `${opp.displayLabel} (${opp.points}分)：${botSkillsText} ｜ ${botItemsText}${botConsText}`;
        return `<div class="intel-row" title="${fullText}">${avatarHtml}<span><strong>${opp.displayLabel} (${opp.points}分)</strong>：${botSkillsText} ｜ ${botItemsText}${botConsText}</span></div>`;
      });
      this.shopBotIntel.innerHTML = `<div><strong>4 人混战对手情报 [${diffText} AI]（每回合前四积分 +4/+2/+1/+0）：</strong></div><div class="shop-intel-grid">${rows.join('')}</div>`;
    }

    // Sync tab buttons
    this.shopTabSkillsBtn?.classList.toggle('active', this.shopTab === 'skills');
    this.shopTabSkillsBtn?.classList.toggle('secondary', this.shopTab !== 'skills');
    if (this.shopTabItemsBtn) {
      this.shopTabItemsBtn.textContent = itemsUnlocked
        ? '被动装备（最多 3 件）'
        : `🔒 被动装备（第 ${ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND} 回合开放）`;
    }
    this.shopTabItemsBtn?.classList.toggle('active', this.shopTab === 'items');
    this.shopTabItemsBtn?.classList.toggle('secondary', this.shopTab !== 'items');
    if (this.shopTabConsumablesBtn) {
      this.shopTabConsumablesBtn.textContent = consumablesUnlocked
        ? '主动卷轴（最多 1 个）'
        : `🔒 主动卷轴（第 ${ECONOMY.CONSUMABLE_UNLOCK_ROUND} 回合开放）`;
    }
    this.shopTabConsumablesBtn?.classList.toggle('active', this.shopTab === 'consumables');
    this.shopTabConsumablesBtn?.classList.toggle('secondary', this.shopTab !== 'consumables');

    // Render active shop catalog tab
    if (!this.shopCatalog) return;
    this.shopCatalog.innerHTML = '';

    if (this.shopTab === 'skills') {
      for (const school of SKILL_SCHOOLS) {
        const section = document.createElement('div');
        section.className = 'school-section';
        const ownedInSchool = getOwnedSkillInSchool(p, school.id);
        const header = document.createElement('div');
        header.className = 'school-header';
        header.innerHTML = `
          <span style="color: ${school.accentHex};">● ${school.name}系</span>
          <span class="school-badge ${ownedInSchool ? 'picked' : ''}">
            ${ownedInSchool ? `已购 1/1 · ${SKILL_CATALOG[ownedInSchool].name} Lv.${getSkillLevel(p, ownedInSchool)}` : '未购 0/1'}
          </span>
        `;
        section.appendChild(header);

        const row = document.createElement('div');
        row.className = 'school-row';
        for (const skillId of school.skills) {
          const def = SKILL_CATALOG[skillId];
          const owned = p.slots.includes(skillId);
          const lv = getSkillLevel(p, skillId);
          const upCost = owned ? getUpgradeCost(lv) : null;
          const buyCheck = owned ? { ok: false } : canBuySkill(p, skillId);
          const cost = SKILL_UNLOCK_COSTS[skillId];

          const card = document.createElement('button');
          card.type = 'button';
          card.className = `pool-card ${owned ? 'equipped' : ''}`;
          card.dataset.skill = skillId;
          card.disabled = owned ? upCost === null || p.gold < upCost : !buyCheck.ok;

          const rightBadge = owned
            ? upCost !== null
              ? `升Lv.${lv + 1} · ${upCost}G`
              : '已满级 Lv.3'
            : `${cost} G`;
          const statLine = owned
            ? `当前 Lv.${lv}: ${getSkillStatPreview(skillId, lv)}${lv < 3 ? ` → Lv.${lv + 1}: ${getSkillStatPreview(skillId, (lv + 1) as 2 | 3)}` : ''}`
            : def.summary;

          const reason = owned ? (upCost === null ? '已满级' : '金币不足') : buyCheck.reason;
          const lock = card.disabled ? ` · ${reason}` : '';
          card.title = `${def.name}（${rightBadge}）${lock} — ${statLine}`;
          card.innerHTML = `
            ${SKILL_ICON_SVGS[skillId]}
            <div class="pool-card-info">
              <div class="pool-card-name">
                <span>${def.name}</span>
                <span style="color: ${owned ? '#fde047' : buyCheck.ok ? '#fde047' : '#94a3b8'}; font-size: 11px;">
                  ${rightBadge}
                </span>
              </div>
              <div class="pool-card-desc">${statLine}</div>
            </div>
          `;
          card.onclick = () => {
            this.runTransaction((state) =>
              owned ? upgradeSkill(state, skillId).ok : buySkill(state, skillId).ok,
            );
          };
          row.appendChild(card);
        }
        section.appendChild(row);
        this.shopCatalog.appendChild(section);
      }
    } else if (this.shopTab === 'items') {
      if (!itemsUnlocked) {
        const notice = document.createElement('div');
        notice.className = 'shop-lock-notice';
        notice.textContent = `🔒 被动装备将于第 ${ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND} 回合起开放购买（第 1~${ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND - 1} 回合请优先解锁与升级技能或囤金）`;
        this.shopCatalog.appendChild(notice);
      }
      const grid = document.createElement('div');
      grid.className = 'shop-items-grid';
      for (const item of PASSIVE_ITEM_LIST) {
        const owned = p.items.includes(item.id);
        const full = p.items.length >= ECONOMY.MAX_PASSIVE_ITEMS;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `shop-item-card ${owned ? 'owned' : ''}`;
        card.disabled = !itemsUnlocked || owned || full || p.gold < item.cost;
        card.innerHTML = `
          <div>
            <div style="font-weight:700;font-size:13px;margin-bottom:3px;">${item.icon} ${item.name} <span style="font-size:10px;color:#7dd3fc;">[${item.tag}]</span></div>
            <div style="font-size:11px;color:#94a3b8;">${item.summary}</div>
          </div>
          <span class="shop-price-tag">${owned ? '已装备' : !itemsUnlocked ? `R${ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND}解锁 · ${item.cost}G` : `${item.cost} G`}</span>
        `;
        card.onclick = () => {
          this.runTransaction((state) => buyPassiveItem(state, item.id, ctx.currentRound).ok);
        };
        grid.appendChild(card);
      }
      this.shopCatalog.appendChild(grid);
    } else {
      if (!consumablesUnlocked) {
        const notice = document.createElement('div');
        notice.className = 'shop-lock-notice';
        notice.textContent = `🔒 主动卷轴消耗品将于第 ${ECONOMY.CONSUMABLE_UNLOCK_ROUND} 回合起开放购买（战局内按快捷键主动释放，未使用可保留至下回合）`;
        this.shopCatalog.appendChild(notice);
      }
      const grid = document.createElement('div');
      grid.className = 'shop-items-grid';
      for (const cons of CONSUMABLE_LIST) {
        const owned = p.consumable === cons.id;
        const hasOther = p.consumable !== null && !owned;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `shop-item-card ${owned ? 'owned' : ''}`;
        card.disabled = !consumablesUnlocked || owned || hasOther || p.gold < cons.cost;
        card.innerHTML = `
          <div>
            <div style="font-weight:700;font-size:13px;margin-bottom:3px;">${cons.icon} ${cons.name}</div>
            <div style="font-size:11px;color:#94a3b8;">${cons.summary}</div>
          </div>
          <span class="shop-price-tag">${owned ? '已持有' : !consumablesUnlocked ? `R${ECONOMY.CONSUMABLE_UNLOCK_ROUND}解锁 · ${cons.cost}G` : `${cons.cost} G`}</span>
        `;
        card.onclick = () => {
          this.runTransaction((state) => buyConsumable(state, cons.id, ctx.currentRound).ok);
        };
        grid.appendChild(card);
      }
      this.shopCatalog.appendChild(grid);
    }

    this.fitShopToViewport();
    requestAnimationFrame(() => this.fitShopToViewport());
  }

  public renderRoundScoreboard(
    container: HTMLElement | null,
    rows: ScoreboardParticipantView[],
    roundNum: number | null,
    matchElapsed: number,
  ): void {
    if (!container) return;

    const buildCard = (row: ScoreboardParticipantView): string => {
      const totalDmg = row.directDmg + row.indirectDmg;
      const skillChips = row.skills
        .map((id) => {
          const lv = row.econ ? getSkillLevel(row.econ, id) : 1;
          const lvClass = row.econ && lv === 3 ? 'lv3' : row.econ && lv === 2 ? 'lv2' : '';
          const lvText = row.econ ? ` Lv.${lv}` : '';
          return `<span class="sb-chip ${lvClass}">${SKILL_CATALOG[id].name}${lvText}</span>`;
        })
        .join('');

      const gearParts: string[] = [];
      if (row.econ && row.econ.items.length > 0) {
        for (const itemId of row.econ.items) {
          const it = PASSIVE_ITEM_CATALOG[itemId];
          gearParts.push(`<span class="sb-chip gear">${it.icon} ${it.name}</span>`);
        }
      }
      if (row.consumableUsed && row.consumableUsed in CONSUMABLE_CATALOG) {
        const c = CONSUMABLE_CATALOG[row.consumableUsed];
        gearParts.push(`<span class="sb-chip potion">${c.icon} ${c.name}</span>`);
      }
      if (gearParts.length === 0) {
        gearParts.push(`<span class="sb-chip empty">${row.econ ? '无装备' : '自由对局'}</span>`);
      }

      const ptsSuffix = roundNum !== null ? ` · 总${row.tournamentPoints}分` : '';
      const badgeText = row.placement === 1 ? `🏆 #1${ptsSuffix}` : `#${row.placement}${ptsSuffix}`;
      const killText = row.lavaExecs > 0 ? `${row.kills} 🔥` : `${row.kills}`;

      const avatarHtml = row.portraitUrl
        ? `<img class="sb-avatar" src="${row.portraitUrl}" alt="" />`
        : '';

      return `
        <div class="sb-card ${row.isPlayer ? 'player' : 'bot'}">
          <div class="sb-card-head">
            <span class="sb-name-wrap">${avatarHtml}<span class="sb-name">${row.displayLabel}</span></span>
            <span class="sb-badge ${row.placement === 1 ? 'win' : ''}">${badgeText}</span>
          </div>
          <div class="sb-metrics">
            <div class="sb-metric"><span>击杀</span><strong>${killText}</strong></div>
            <div class="sb-metric"><span>直接伤害</span><strong>${Math.round(row.directDmg)}</strong></div>
            <div class="sb-metric indirect" title="岩浆灼烧 / 石柱倾倒 / 奥术水晶引爆"><span>间接伤害</span><strong>${Math.round(row.indirectDmg)}</strong></div>
            <div class="sb-metric total"><span>总伤害</span><strong>${Math.round(totalDmg)}</strong></div>
          </div>
          <div class="sb-chips" role="group" aria-label="技能">${skillChips}</div>
          <div class="sb-chips" role="group" aria-label="装备与卷轴">${gearParts.join('')}</div>
        </div>
      `;
    };

    const titleRight =
      roundNum !== null
        ? `4 人混战 · 第 ${roundNum} / ${ECONOMY.TOTAL_ROUNDS} 回合 · 耗时 ${matchElapsed.toFixed(1)}s`
        : `4 人混战自由对局 · 耗时 ${matchElapsed.toFixed(1)}s`;

    container.innerHTML = `
      <div class="scoreboard-header">
        <span>📊 本回合计分板（按名次排序）</span>
        <span>${titleRight}</span>
      </div>
      <div class="scoreboard-grid">
        ${rows.map(buildCard).join('')}
      </div>
    `;
  }
}
