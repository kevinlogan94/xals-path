import './blighted-scroll.css';
import type { GameContext } from '../game/GameContext';
import type { ChapterDef, CreatureDef, CreatureVariant, GameSave, RegionId, TabId } from '../types';
import { formatNumber } from '../utils/format';
import {
  NAV,
  REGION_SHORT_TITLES,
  bestiaryHtml,
  bindBestiary,
  bindPortal,
  bindRewards,
  bindSettings,
  bindTomes,
  chapterHtml,
  claimInfo,
  creditsHtml,
  openFeedback,
  portalHtml,
  rewardsHtml,
  settingsHtml,
  syncTomes,
  tomesHtml,
  unlockedCreatureCount,
  type AchievementClaimInfo,
  type RewardId,
  type RewardsSubTab,
} from './panels';
import {
  achievementSplash,
  bindCreature,
  bindCreatureInspect,
  bindCredits,
  bindEndGame,
  bindSimple,
  bindVariantEncounter,
  buffSplash,
  endGameSplash,
  feedbackSplash,
  influenceSplash,
  levelUpSplash,
  newGameSplash,
  whatsNewSplash,
  type SplashBind,
} from './splashes';
import { ACHIEVEMENTS, WHATS_NEW_IDS, type AchievementDef } from '../systems/AchievementSystem';

export type HudOverlayHandlers = {
  onTab: (tab: TabId) => void;
  onOpenAchievements: () => void;
  onOpenBestiary: () => void;
  onCloseBestiary: () => void;
  onOpenPortal: () => void;
  onClosePortal: () => void;
  onSelectPortalRegion: (region: RegionId) => void;
  onLevelTap: () => void;
  onNewGame: () => void;
  onJump: (state: GameSave) => void;
  onBuyHelper: (id: string) => void;
  onClaimReward: (info: AchievementClaimInfo) => void;
  onChapter: () => void;
  onStoryBack: () => void;
  claimReward: (id: RewardId) => boolean;
};

export class HudOverlay {
  readonly root: HTMLElement;
  readonly topStack: HTMLElement;
  private readonly hudCrystal: HTMLElement;
  private readonly hudAmt: HTMLElement;
  private readonly hudRate: HTMLElement;
  private readonly hudLvl: HTMLElement;
  private readonly hudUp: HTMLElement;
  private readonly xpFill: HTMLElement;
  private readonly manaFill: HTMLElement;
  private readonly manaBar: HTMLElement;
  private readonly buff: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly achBanner: HTMLButtonElement;
  private readonly achBannerIcon: HTMLImageElement;
  private readonly achBannerTitle: HTMLElement;
  private readonly finger: HTMLImageElement;
  private readonly fingerClip: HTMLElement;
  private readonly splash: HTMLElement;
  private readonly storyBack: HTMLButtonElement;
  private readonly bookcase: HTMLButtonElement;
  private readonly bookcaseCount: HTMLElement;
  private readonly bookcaseDot: HTMLElement;
  private readonly portal: HTMLButtonElement;
  private readonly portalPlaque: HTMLElement;
  private readonly portalRealm: HTMLElement;
  private readonly outlookPill: HTMLElement;
  private readonly comboHud: HTMLElement;
  private readonly comboMult: HTMLElement;
  private readonly comboLabel: HTMLElement;
  private readonly comboPips: HTMLElement[];
  private readonly comboDecay: HTMLElement;
  private readonly frenzyHud: HTMLElement;
  private readonly frenzyLabel: HTMLElement;
  private readonly frenzyDecay: HTMLElement;
  private toastTimer = 0;
  private achBannerTimer = 0;
  private achQueue: AchievementDef[] = [];
  private achBannerActive = false;
  private achChimed = false;
  private achGen = 0;
  private splashCleanup: (() => void) | null = null;
  private view: TabId | 'credits' | 'bestiary' | 'portal' | null = null;
  private rewardsSubTab: RewardsSubTab = 'goals';
  private tabAllowed: (tab: TabId) => boolean = () => true;

  constructor(
    parent: HTMLElement,
    private readonly ctx: GameContext,
    private readonly handlers: HudOverlayHandlers,
  ) {
    parent.querySelector('#hud-root')?.remove();
    this.root = document.createElement('div');
    this.root.id = 'hud-root';
    this.root.className = 'hud-root';
    this.root.innerHTML = `
      <div class="env-vignette-top"></div>
      <div class="env-vignette-bottom"></div>
      <header class="scroll-hud">
        <img class="hud-crystal" src="./assets/ui/influence.png" alt="" />
        <div class="hud-influence">
          <div class="hud-count" data-amt>0</div>
          <div class="hud-rate" data-rate>+0/sec</div>
        </div>
        <button type="button" class="hud-level" data-level>
          <div class="hud-level-row">
            <span class="hud-lvl" data-lvl>LVL 1</span>
            <span class="hud-up" data-up hidden>! LVL UP</span>
          </div>
          <div class="hud-bar"><img src="./assets/ui/star.png" alt="" /><div class="hud-track"><div class="hud-fill xp" data-xp></div></div></div>
          <div class="hud-bar" data-mana-bar><img src="./assets/ui/manaIcon.png" alt="" /><div class="hud-track"><div class="hud-fill mana" data-mana></div></div></div>
          <div class="hud-buff" data-buff hidden></div>
        </button>
      </header>
      <div class="hud-stage" data-stage></div>
      <button type="button" class="bookcase-hotspot" data-bookcase hidden aria-label="Open Bestiary">
        <span class="bookcase-shimmer-aura"></span>
        <span class="glowing-spine-1"></span>
        <span class="glowing-spine-2"></span>
        <span class="bookcase-mote m1"></span>
        <span class="bookcase-mote m2"></span>
        <span class="bookcase-mote m3"></span>
        <span class="bookcase-plaque">
          <img src="./assets/ui/Tomes.png" alt="" />
          <span class="bookcase-plaque-title">Bestiary</span>
          <span class="bookcase-plaque-count" data-bookcase-count>0/10</span>
          <span class="bookcase-new-dot" data-bookcase-dot hidden>!</span>
        </span>
      </button>
      <button type="button" class="portal-hotspot" data-portal hidden aria-label="Open Portal">
        <span class="portal-rune-aura"></span>
        <span class="portal-mote m1"></span>
        <span class="portal-mote m2"></span>
        <span class="portal-mote m3"></span>
        <span class="portal-plaque" data-portal-plaque hidden>
          <img src="./assets/ui/Portal2.png" alt="" />
          <span class="portal-plaque-title">Portal</span>
          <span class="portal-plaque-realm" data-portal-realm>Meadows</span>
        </span>
      </button>
      <button type="button" class="scroll-card back-btn story-back" data-story-back hidden>Back</button>
      <div class="hud-top-stack" data-top-stack>
        <div class="combo-hud" data-combo-hud hidden>
          <span class="combo-mult" data-combo-mult>2× COMBO</span>
          <div class="combo-right">
            <span class="combo-label" data-combo-label>NEXT SURGE 2/10</span>
            <div class="combo-pips">${Array.from({ length: 10 }, () => '<span class="combo-pip" data-combo-pip></span>').join('')}</div>
          </div>
          <div class="combo-decay" data-combo-decay></div>
        </div>
        <div class="frenzy-hud" data-frenzy-hud hidden>
          <span class="frenzy-label" data-frenzy-label>WILD FRENZY ×2 • 12s</span>
          <div class="frenzy-decay" data-frenzy-decay></div>
        </div>
      </div>
      <div class="outlook-pill" data-outlook-pill hidden>Tap creatures to cleanse • Light 3 for a Triad Burst</div>
      <nav class="nav-dock">${NAV.map(
        (n) =>
          `<button type="button" class="nav-btn" data-tab="${n.id}"><img src="${n.icon}" alt="" /><span>${n.label}</span><span class="nav-dot" data-dot="${n.id}" hidden>!</span></button>`,
      ).join('')}</nav>
      <div class="hud-toast" data-toast></div>
      <button type="button" class="ach-banner" data-ach-banner hidden>
        <img class="ach-banner-icon" data-ach-banner-icon src="./assets/ui/trophy.png" alt="" />
        <div class="ach-banner-copy">
          <span class="ach-banner-kicker">Achievement Unlocked</span>
          <span class="ach-banner-title" data-ach-banner-title></span>
        </div>
      </button>
      <div class="hud-finger-clip" data-finger-clip>
        <img class="hud-finger" data-finger src="./assets/ui/pointer.png" alt="" hidden />
      </div>
      <div class="splash-layer" data-splash hidden></div>
    `;
    parent.append(this.root);
    this.hudCrystal = this.root.querySelector('.hud-crystal')!;
    this.hudAmt = this.root.querySelector('[data-amt]')!;
    this.hudRate = this.root.querySelector('[data-rate]')!;
    this.hudLvl = this.root.querySelector('[data-lvl]')!;
    this.hudUp = this.root.querySelector('[data-up]')!;
    this.xpFill = this.root.querySelector('[data-xp]')!;
    this.manaFill = this.root.querySelector('[data-mana]')!;
    this.manaBar = this.root.querySelector('[data-mana-bar]')!;
    this.buff = this.root.querySelector('[data-buff]')!;
    this.stage = this.root.querySelector('[data-stage]')!;
    this.toast = this.root.querySelector('[data-toast]')!;
    this.achBanner = this.root.querySelector('[data-ach-banner]')!;
    this.achBannerIcon = this.root.querySelector('[data-ach-banner-icon]')!;
    this.achBannerTitle = this.root.querySelector('[data-ach-banner-title]')!;
    this.finger = this.root.querySelector('[data-finger]')!;
    this.fingerClip = this.root.querySelector('[data-finger-clip]')!;
    this.splash = this.root.querySelector('[data-splash]')!;
    this.storyBack = this.root.querySelector('[data-story-back]')!;
    this.bookcase = this.root.querySelector('[data-bookcase]')!;
    this.bookcaseCount = this.root.querySelector('[data-bookcase-count]')!;
    this.bookcaseDot = this.root.querySelector('[data-bookcase-dot]')!;
    this.portal = this.root.querySelector('[data-portal]')!;
    this.portalPlaque = this.root.querySelector('[data-portal-plaque]')!;
    this.portalRealm = this.root.querySelector('[data-portal-realm]')!;
    this.outlookPill = this.root.querySelector('[data-outlook-pill]')!;
    this.topStack = this.root.querySelector('[data-top-stack]')!;
    this.comboHud = this.root.querySelector('[data-combo-hud]')!;
    this.comboMult = this.root.querySelector('[data-combo-mult]')!;
    this.comboLabel = this.root.querySelector('[data-combo-label]')!;
    this.comboPips = Array.from(this.root.querySelectorAll<HTMLElement>('[data-combo-pip]'));
    this.comboDecay = this.root.querySelector('[data-combo-decay]')!;
    this.frenzyHud = this.root.querySelector('[data-frenzy-hud]')!;
    this.frenzyLabel = this.root.querySelector('[data-frenzy-label]')!;
    this.frenzyDecay = this.root.querySelector('[data-frenzy-decay]')!;

    this.bookcase.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.bookcase.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.handlers.onOpenBestiary();
    });

    this.portal.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.portal.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.handlers.onOpenPortal();
    });

    this.achBanner.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.achBanner.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.clearAchBanner();
      this.rewardsSubTab = 'achievements';
      this.handlers.onOpenAchievements();
    });
    this.root.querySelector('[data-level]')?.addEventListener('click', () => this.handlers.onLevelTap());
    this.storyBack.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.storyBack.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.handlers.onStoryBack();
    });
    this.root.querySelectorAll<HTMLElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as TabId;
        if (!this.tabAllowed(tab)) return;
        this.handlers.onTab(tab);
      });
    });
  }

  destroy(): void {
    window.clearTimeout(this.toastTimer);
    window.clearTimeout(this.achBannerTimer);
    this.achGen++;
    this.clearSplash();
    this.root.remove();
  }

  isSplashOpen(): boolean {
    return !this.splash.hidden;
  }

  isAchBannerOpen(): boolean {
    return this.achBannerActive || this.achQueue.length > 0;
  }

  setStoryBack(on: boolean): void {
    this.storyBack.hidden = !on;
  }

  /** Phaser still sees pointer coords when the click landed on HTML HUD chrome. */
  hitsHud(pointer: { x: number; y: number; event?: Event }): boolean {
    const ev = pointer.event as MouseEvent | TouchEvent | undefined;
    let cx: number;
    let cy: number;
    if (ev && 'clientX' in ev) {
      cx = ev.clientX;
      cy = ev.clientY;
    } else if (ev && 'changedTouches' in ev && ev.changedTouches[0]) {
      cx = ev.changedTouches[0].clientX;
      cy = ev.changedTouches[0].clientY;
    } else {
      const canvas = this.root.parentElement?.querySelector('canvas');
      if (!canvas) return false;
      const cr = canvas.getBoundingClientRect();
      cx = cr.left + (pointer.x / canvas.clientWidth) * cr.width;
      cy = cr.top + (pointer.y / canvas.clientHeight) * cr.height;
    }
    const hit = document.elementFromPoint(cx, cy);
    return !!hit && hit !== this.root && this.root.contains(hit);
  }

  dismissSplash(): void {
    const wasOpen = this.isSplashOpen();
    this.clearSplash();
    if (wasOpen) this.onSplashClosed();
  }

  private clearSplash(): void {
    this.splashCleanup?.();
    this.splashCleanup = null;
    this.splash.hidden = true;
    this.splash.replaceChildren();
  }

  private openSplash(html: string, bind: SplashBind): void {
    this.clearSplash();
    this.pauseAchBanner();
    this.splash.hidden = false;
    this.splash.innerHTML = html;
    const close = (silent?: boolean) => {
      this.dismissSplash();
      if (!silent) this.ctx.audio.playSfx('ui-tap', 0.22);
    };
    this.splashCleanup = bind(this.splash, close);
  }

  showInfluenceSplash(amount: number, onCollect: () => void): void {
    this.openSplash(influenceSplash(amount), bindSimple(onCollect, true));
  }

  showAchievementSplash(opts: Parameters<typeof achievementSplash>[0]): void {
    this.openSplash(achievementSplash(opts), bindSimple());
  }

  showBuffSplash(onCollect: () => void): void {
    this.openSplash(buffSplash(), bindSimple(onCollect, true));
  }

  showNewGameSplash(onConfirm: () => void): void {
    this.openSplash(newGameSplash(), bindSimple(onConfirm));
  }

  showLevelUpSplash(
    opts: Parameters<typeof levelUpSplash>[0],
    onContinue: () => void,
  ): void {
    this.openSplash(levelUpSplash(opts), bindSimple(onContinue, true));
  }

  showFeedbackSplash(): void {
    this.openSplash(
      feedbackSplash(),
      bindSimple(() => openFeedback('level11', this.ctx.state.playerLevel)),
    );
  }

  showEndGameSplash(onCredits: () => void): void {
    this.openSplash(
      endGameSplash(),
      bindEndGame(onCredits, () => openFeedback('endgame', this.ctx.state.playerLevel)),
    );
  }

  showCreatureSplash(creature: CreatureDef): void {
    this.openSplash(
      '',
      bindCreature(creature, (key, volume) => this.ctx.audio.playSfx(key, volume)),
    );
  }

  showCreatureInspectSplash(creature: CreatureDef): void {
    const def = this.ctx.economy.def(creature.helperId);
    const cleansed = this.ctx.state.cleansedCounts[creature.id] ?? 0;
    this.openSplash('', bindCreatureInspect(creature, def?.name ?? creature.helperId, cleansed));
  }

  showVariantEncounterSplash(variant: CreatureVariant, creatureId: string): void {
    this.openSplash('', bindVariantEncounter(variant, creatureId));
  }

  isBestiaryOpen(): boolean {
    return this.view === 'bestiary';
  }

  isPortalOpen(): boolean {
    return this.view === 'portal';
  }

  setBookcaseVisible(visible: boolean): void {
    this.bookcase.hidden = !visible || this.view === 'bestiary' || this.view === 'portal';
    if (!this.bookcase.hidden) {
      const count = unlockedCreatureCount(this.ctx);
      const total = this.ctx.spawn.creatures.length;
      this.bookcaseCount.textContent = `${count}/${total}`;
      this.bookcaseDot.hidden = count <= this.ctx.state.bestiarySeenCount;
    }
  }

  setPortalVisible(visible: boolean, unlocked: boolean, region: RegionId): void {
    this.portal.hidden = !visible || this.view === 'bestiary' || this.view === 'portal';
    if (!this.portal.hidden) {
      this.portal.classList.toggle('is-dormant', !unlocked);
      this.portalPlaque.hidden = !unlocked;
      this.portalRealm.textContent = REGION_SHORT_TITLES[region];
    }
  }

  showBestiary(): void {
    this.bookcase.hidden = true;
    this.portal.hidden = true;
    const count = unlockedCreatureCount(this.ctx);
    if (count > this.ctx.state.bestiarySeenCount) {
      this.ctx.state.bestiarySeenCount = count;
      this.ctx.persist();
    }
    this.renderStage('bestiary', bestiaryHtml(this.ctx));
    bindBestiary(
      this.stage,
      this.ctx,
      (creature) => {
        this.ctx.audio.playSfx('ui-tap', 0.22);
        this.showCreatureInspectSplash(creature);
      },
      () => this.handlers.onCloseBestiary(),
    );
  }

  showPortal(): void {
    this.bookcase.hidden = true;
    this.portal.hidden = true;
    this.renderStage('portal', portalHtml(this.ctx));
    bindPortal(
      this.stage,
      (region) => this.handlers.onSelectPortalRegion(region),
      () => this.handlers.onClosePortal(),
    );
  }

  showCreditsSplash(): void {
    this.openSplash(
      creditsHtml(),
      bindCredits(() => {
        this.ctx.audio.playSfx('ui-tap', 0.22);
        openFeedback('credits', this.ctx.state.playerLevel);
      }),
    );
  }

  showWhatsNewSplash(unseenOnly = false, onDismiss?: () => void): void {
    const unlockedSet = new Set(this.ctx.state.unlockedAchievements);
    const achievementsUnlocked = ACHIEVEMENTS.filter((a) => unlockedSet.has(a.id)).length;
    const creaturesUnlocked = unlockedCreatureCount(this.ctx);
    const unseen = WHATS_NEW_IDS.filter((id) => !this.ctx.state.whatsNewSeen.includes(id));
    const unseenIds = unseenOnly && unseen.length > 0 ? unseen : [...WHATS_NEW_IDS];
    this.openSplash(
      whatsNewSplash({
        unseenIds,
        creaturesUnlocked,
        creaturesTotal: this.ctx.spawn.creatures.length,
        achievementsUnlocked,
        achievementsTotal: ACHIEVEMENTS.length,
        canViewOutlook: this.tabAllowed('outlook'),
        canViewBestiary: this.tabAllowed('scene'),
        canViewAchievements: this.tabAllowed('achievements'),
      }),
      (host, close) => {
        const closeAndMark = (silent = false) => {
          onDismiss?.();
          close(silent);
        };
        host.querySelector('[data-whats-new-outlook]')?.addEventListener('click', () => {
          closeAndMark();
          this.handlers.onTab('outlook');
        });
        host.querySelectorAll('[data-whats-new-bestiary]').forEach((el) => {
          el.addEventListener('click', () => {
            closeAndMark(true);
            this.handlers.onOpenBestiary();
          });
        });
        host.querySelector('[data-whats-new-achievements]')?.addEventListener('click', () => {
          closeAndMark();
          this.rewardsSubTab = 'achievements';
          this.handlers.onOpenAchievements();
        });
        host.querySelector('[data-splash-close]')?.addEventListener('click', () => closeAndMark());
        return () => undefined;
      },
    );
  }

  clearAchBanner(): void {
    this.achQueue.length = 0;
    this.hideAchBanner();
  }

  enqueueAchievements(items: AchievementDef[]): void {
    if (items.length === 0) return;
    this.achQueue.push(...items);
    if (this.view === 'achievements') {
      this.showRewards(this.rewardsSubTab);
    }
    if (!this.achBannerActive && !this.isSplashOpen()) this.nextAchBanner();
  }

  private hideAchBanner(): void {
    this.achGen++;
    window.clearTimeout(this.achBannerTimer);
    this.achBannerActive = false;
    this.achChimed = false;
    this.achBanner.classList.remove('is-on');
    this.achBanner.hidden = true;
    this.topStack.classList.remove('has-ach');
  }

  private pauseAchBanner(): void {
    this.achGen++;
    window.clearTimeout(this.achBannerTimer);
  }

  private onSplashClosed(): void {
    if (this.achBannerActive) this.armAchBanner();
    else if (this.achQueue.length > 0) this.nextAchBanner();
  }

  private armAchBanner(): void {
    window.clearTimeout(this.achBannerTimer);
    const gen = ++this.achGen;
    requestAnimationFrame(() => {
      if (gen !== this.achGen || !this.achBannerActive || this.isSplashOpen()) return;
      if (!this.achChimed) {
        this.achChimed = true;
        this.ctx.audio.playSfx('achievement', 0.4);
      }
      this.achBannerTimer = window.setTimeout(() => {
        this.achBanner.classList.remove('is-on');
        this.achBannerTimer = window.setTimeout(() => this.nextAchBanner(), 260);
      }, 2800);
    });
  }

  private nextAchBanner(): void {
    window.clearTimeout(this.achBannerTimer);
    if (this.isSplashOpen()) return;
    const next = this.achQueue.shift();
    if (!next) {
      this.hideAchBanner();
      return;
    }
    this.achBannerActive = true;
    this.achChimed = false;
    this.achBannerIcon.src = next.icon;
    this.achBannerTitle.textContent = next.title;
    this.achBanner.hidden = false;
    this.topStack.classList.add('has-ach');
    requestAnimationFrame(() => {
      if (this.achBannerActive) this.achBanner.classList.add('is-on');
    });
    this.armAchBanner();
  }

  setTabAllowed(fn: (tab: TabId) => boolean): void {
    this.tabAllowed = fn;
    this.root.querySelectorAll<HTMLElement>('[data-tab]').forEach((btn) => {
      btn.classList.toggle('is-off', !fn(btn.dataset.tab as TabId));
    });
  }

  setActive(tab: TabId): void {
    this.root.querySelectorAll<HTMLElement>('[data-tab]').forEach((btn) => {
      btn.classList.toggle('is-on', btn.dataset.tab === tab);
    });
  }

  refresh(levelReady: boolean, reading: boolean, chapterReady: boolean): void {
    const s = this.ctx.state;
    const frenzyMult = this.ctx.economy.frenzyMultiplier();
    const effectivePps = this.ctx.economy.effectivePassivePerSecond(s);
    this.hudAmt.textContent = formatNumber(s.influence);
    this.hudRate.textContent =
      frenzyMult > 1
        ? `+${formatNumber(effectivePps)}/sec (×${frenzyMult})`
        : `+${formatNumber(effectivePps)}/sec`;
    this.hudRate.classList.toggle('is-frenzy', frenzyMult > 1);
    this.hudLvl.textContent = `LVL ${s.playerLevel}`;
    this.hudUp.hidden = !levelReady;
    this.xpFill.style.width = `${Math.min(100, (s.totalInfluenceEarned / Math.max(1, s.experienceRequired)) * 100)}%`;
    const locked = this.ctx.economy.isManaLocked();
    const buffOn = s.buffRemaining > 0;
    this.manaBar.hidden = locked || buffOn;
    this.buff.hidden = !locked && !buffOn;
    this.buff.classList.toggle('is-locked', locked);
    if (locked) {
      this.buff.textContent = `✕ LOCKED ${Math.ceil(this.ctx.economy.manaLockRemaining)}s`;
    } else if (buffOn) {
      this.buff.textContent = `∞ MANA ${Math.ceil(s.buffRemaining)}s`;
    } else {
      this.manaFill.style.width = `${Math.min(100, (s.mana / Math.max(1, s.manaMax)) * 100)}%`;
    }
    this.setDot('achievements', this.ctx.economy.anyClaimable(s));
    this.setDot('scene', chapterReady);
    this.setDot('shop', this.ctx.economy.anyAffordableHelper(s, reading));
    if (this.view === 'shop') syncTomes(this.stage, this.ctx);
  }

  showToast(msg: string): void {
    this.toast.textContent = msg;
    this.toast.classList.add('is-on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('is-on'), 2700);
  }

  pulseInfluence(): void {
    const keyframes = [{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }];
    const opts: KeyframeAnimationOptions = { duration: 120, easing: 'ease-out' };
    this.hudCrystal.animate(keyframes, opts);
    this.hudAmt.animate(keyframes, opts);
  }

  private renderStage(
    view: TabId | 'credits' | 'bestiary' | 'portal',
    html: string,
    preserveScroll = this.view === view,
  ): void {
    const scrollTop = preserveScroll
      ? (this.stage.querySelector<HTMLElement>('.scroll-body')?.scrollTop ?? 0)
      : 0;
    this.view = view;
    this.stage.innerHTML = html;
    if (scrollTop > 0) {
      const body = this.stage.querySelector<HTMLElement>('.scroll-body');
      if (body) body.scrollTop = scrollTop;
    }
  }

  clearStage(): void {
    this.view = null;
    this.stage.replaceChildren();
  }

  showSettings(): void {
    this.renderStage('settings', settingsHtml(this.ctx));
    bindSettings(this.stage, this.ctx, {
      onWhatsNew: () => this.showWhatsNewSplash(false),
      onCredits: () => this.showCredits(),
      onNewGame: this.handlers.onNewGame,
      onJump: this.handlers.onJump,
    });
  }

  showTomes(): void {
    this.renderStage('shop', tomesHtml(this.ctx));
    bindTomes(this.stage, this.handlers.onBuyHelper);
  }

  showRewards(subTab?: RewardsSubTab): void {
    const nextSubTab = subTab ?? this.rewardsSubTab;
    const sameView = this.view === 'achievements' && this.rewardsSubTab === nextSubTab;
    this.rewardsSubTab = nextSubTab;
    this.renderStage('achievements', rewardsHtml(this.ctx, this.rewardsSubTab), sameView);
    bindRewards(
      this.stage,
      (id, meta) => {
        if (!this.handlers.claimReward(id)) return;
        this.ctx.audio.playSfx('reward', 0.42);
        this.showRewards();
        this.handlers.onClaimReward(claimInfo(id, this.ctx, meta));
      },
      (next) => {
        if (this.rewardsSubTab === next) return;
        this.ctx.audio.playSfx('ui-tap', 0.22);
        this.showRewards(next);
      },
    );
  }

  showCredits(): void {
    this.renderStage('credits', creditsHtml());
    this.stage.querySelector('[data-credits-feedback]')?.addEventListener('click', () => {
      this.ctx.audio.playSfx('ui-tap', 0.22);
      openFeedback('credits', this.ctx.state.playerLevel);
    });
    this.stage.querySelector('[data-credits-close]')?.addEventListener('click', () => {
      this.ctx.audio.playSfx('ui-tap', 0.22);
      this.showSettings();
    });
  }

  setChapter(chapter: ChapterDef | undefined, locked: boolean, visible: boolean): void {
    if (
      this.view === 'settings' ||
      this.view === 'shop' ||
      this.view === 'achievements' ||
      this.view === 'credits' ||
      this.view === 'bestiary' ||
      this.view === 'portal'
    ) {
      return;
    }
    if (!visible || !chapter) {
      if (this.view === 'scene') this.clearStage();
      return;
    }
    this.renderStage('scene', chapterHtml(chapter, locked), false);
    this.stage.querySelector('[data-chapter]')?.addEventListener('click', () => this.handlers.onChapter());
  }

  navButtonCenter(tab: TabId): { x: number; y: number } | null {
    return this.centerOf(`[data-tab="${tab}"]`);
  }

  natureRowCenter(): { x: number; y: number } | null {
    return this.centerOf('[data-tome="nature"]');
  }

  chapterCardCenter(): { x: number; y: number } {
    return this.centerOf('[data-chapter]') ?? { x: this.root.clientWidth / 2, y: this.root.clientHeight - 140 };
  }

  levelChipCenter(): { x: number; y: number } {
    return this.centerOf('[data-level]') ?? { x: this.root.clientWidth - 70, y: 50 };
  }

  crystalCenter(): { x: number; y: number } {
    return this.centerOf('.hud-crystal') ?? { x: 34, y: 38 };
  }

  setComboHud(opts: {
    visible: boolean;
    multiplier: number;
    steps: number;
    decayRatio: number;
    surgeUnlocked: boolean;
  }): void {
    this.comboHud.hidden = !opts.visible;
    if (!opts.visible) return;
    this.comboHud.classList.toggle('is-max', opts.multiplier >= 5 || opts.steps === 10);
    this.comboMult.textContent = `${opts.multiplier}× COMBO`;
    const burstName = opts.surgeUnlocked ? 'ARCANE SURGE' : 'SPELL BURST';
    this.comboLabel.textContent =
      opts.steps === 10 ? `${burstName}!` : `${burstName} ${opts.steps}/10`;
    for (let i = 0; i < this.comboPips.length; i++) {
      this.comboPips[i].classList.toggle('is-on', i < opts.steps);
    }
    this.comboDecay.style.transform = `scaleX(${opts.decayRatio.toFixed(3)})`;
  }

  setFrenzyHud(opts: {
    visible: boolean;
    multiplier: number;
    remainingSeconds: number;
    decayRatio: number;
  }): void {
    this.frenzyHud.hidden = !opts.visible;
    if (!opts.visible) return;
    this.frenzyLabel.textContent = `WILD FRENZY ×${opts.multiplier} • ${Math.ceil(opts.remainingSeconds)}s`;
    this.frenzyDecay.style.transform = `scaleX(${opts.decayRatio.toFixed(3)})`;
  }

  setOutlookPill(
    visible: boolean,
    mode: 'normal' | CreatureVariant,
  ): void {
    this.outlookPill.hidden = !visible;
    if (!visible) return;
    this.outlookPill.classList.toggle('is-blighted', mode === 'blighted');
    this.outlookPill.classList.toggle('is-vessel', mode === 'vessel');
    this.outlookPill.classList.toggle('is-volatile', mode === 'volatile');
    this.outlookPill.classList.toggle('is-phasing', mode === 'phasing');
    this.outlookPill.classList.toggle('is-siphon', mode === 'siphon');
    switch (mode) {
      case 'volatile':
        this.outlookPill.textContent =
          "Unstable • Don't tap! Plant a Bloom Rune ahead";
        break;
      case 'phasing':
        this.outlookPill.textContent =
          'Phantom • Tap 2× while solid, wait if faded';
        break;
      case 'siphon':
        this.outlookPill.textContent =
          'Leech • Tap 2× fast to stop the drain!';
        break;
      case 'vessel':
        this.outlookPill.textContent =
          'Golden • Catch it 3× before it escapes!';
        break;
      case 'blighted':
        this.outlookPill.textContent = 'Corrupted • Tap 3× to cleanse';
        break;
      default:
        this.outlookPill.textContent =
          'Tap creatures to cleanse • Light 3 for a Triad Burst';
        break;
    }
  }

  setFinger(visible: boolean, x: number, y: number, pointDown: boolean, clipSel?: string): void {
    this.finger.hidden = !visible;
    if (!visible) {
      this.fingerClip.classList.remove('is-clipped');
      this.fingerClip.style.inset = '0';
      return;
    }
    const clipEl = clipSel ? this.root.querySelector<HTMLElement>(clipSel) : null;
    const root = this.root.getBoundingClientRect();
    let ox = 0;
    let oy = 0;
    if (clipEl) {
      const clip = clipEl.getBoundingClientRect();
      ox = clip.left - root.left;
      oy = clip.top - root.top;
      this.fingerClip.style.inset = `${oy}px ${root.right - clip.right}px ${root.bottom - clip.bottom}px ${ox}px`;
      this.fingerClip.classList.add('is-clipped');
    } else {
      this.fingerClip.classList.remove('is-clipped');
      this.fingerClip.style.inset = '0';
    }
    this.finger.style.left = `${x - ox}px`;
    this.finger.style.top = `${y - oy}px`;
    this.finger.classList.toggle('is-down', pointDown);
  }

  private setDot(tab: TabId, on: boolean): void {
    const dot = this.root.querySelector<HTMLElement>(`[data-dot="${tab}"]`);
    if (dot) dot.hidden = !on;
  }

  private centerOf(sel: string): { x: number; y: number } | null {
    const el = this.root.querySelector<HTMLElement>(sel);
    if (!el) return null;
    const a = el.getBoundingClientRect();
    const b = this.root.getBoundingClientRect();
    return { x: a.left - b.left + a.width / 2, y: a.top - b.top + a.height / 2 };
  }
}
