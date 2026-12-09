import Phaser from 'phaser';
import { getContext } from '../game/GameContext';
import economy from '../data/economy.json';
import { formatNumber } from '../utils/format';
import type { CreatureVariant, RegionId, TabId } from '../types';
import { HudOverlay } from '../hud/HudOverlay';
import type { RewardId } from '../hud/panels';
import {
   evaluateAchievements,
  hasUnseenWhatsNew,
  markAllWhatsNewSeen,
  unlockAchievement,
  type AchievementDef,
  type AchievementId,
} from '../systems/AchievementSystem';
import { XalView } from './play/xal/XalView';
import { NewsBanner } from './play/outlook/NewsBanner';
import { PegasusFlyby } from './play/outlook/PegasusFlyby';
import { BarlogView } from './play/outlook/BarlogView';
import { OutlookView } from './play/outlook/OutlookView';
import {
  playCastBurst,
  playLeylineArc,
  playResonancePulse,
  spawnHomingOrbs,
} from './play/outlook/creatureMagic';
import type { CreatureTapHit } from '../systems/SpawnSystem';

export class PlayScene extends Phaser.Scene {
  private ctx = getContext();
  private tab: TabId = 'outlook';
  /** Tab the tutorial had open before Settings, so a second tap returns there. */
  private tutorialReturnTab: TabId = 'scene';
  /** Tutorial line already shown. Leaving Settings must not advance it. */
  private tutorialLine: string | null = null;
  private hud!: HudOverlay;
  private xal!: XalView;
  private outlook!: OutlookView;
  private news!: NewsBanner;
  private barlog!: BarlogView;
  private lastBuff = 0;
  private levelJinglePlayed = false;
  private saveTimer = 0;
  private passiveSpawnTimer = 0;
  private ignoreCastUntil = 0;
  private banterTimer?: Phaser.Time.TimerEvent;
  private persistHidden!: () => void;
  private persistPageHide!: () => void;
  private onFrozenResume!: () => void;
  private onPageShow!: (e: PageTransitionEvent) => void;
  private onResizeBound!: () => void;
  private layoutW = 0;
  private layoutH = 0;
  private pegasus!: PegasusFlyby;
  private lastCastPos: { x: number; y: number } | null = null;

  constructor() {
    super('Play');
  }

  create(): void {
    const { width, height } = this.scale;
    this.layoutW = width;
    this.layoutH = height;
    this.ctx.spawn.clear();
    this.ctx.audio.attach(this);
    this.ctx.spawn.attach(this);
    this.ctx.spawn.setTapHandler((hit) => this.onCreatureTap(hit));
    this.ctx.spawn.setResonanceOrbHandler((rx, ry) => {
      const gained = this.ctx.economy.addResonanceTick(this.ctx.state, 1);
      this.ctx.audio.playSfx('collect', 0.16, 1.18);
      playResonancePulse(this, rx, ry, `+${formatNumber(gained)}`);
      spawnHomingOrbs(
        this,
        rx,
        ry,
        this.hud.crystalCenter(),
        1,
        () => this.hud.pulseInfluence(),
        0x34d399,
      );
      this.checkAchievements();
    });
    this.ctx.spawn.setConvergenceHandler((cx, cy) => {
      const gained = this.ctx.economy.addResonanceTick(this.ctx.state, 10);
      this.ctx.audio.playSfx('reward', 0.38);
      playCastBurst(this, cx, cy, `+${formatNumber(gained)}`, {
        sublabel: 'TRIAD BURST!',
        overcharge: true,
      });
      spawnHomingOrbs(
        this,
        cx,
        cy,
        this.hud.crystalCenter(),
        5,
        () => this.hud.pulseInfluence(),
        0xfbbf24,
      );
      this.hud.pulseInfluence();
      this.checkAchievements();
    });
    this.ctx.spawn.setVariantTrapHandler((_variant, vx, vy, stacks) => {
      const gained = this.ctx.economy.awardVariantTrap(this.ctx.state, stacks);
      this.ctx.audio.playSfx('reward', 0.42);
      playCastBurst(this, vx, vy, `+${formatNumber(gained)}`, {
        sublabel: `WILD FRENZY ×${this.ctx.economy.frenzyMultiplier()}!`,
        overcharge: true,
      });
      spawnHomingOrbs(
        this,
        vx,
        vy,
        this.hud.crystalCenter(),
        6,
        () => this.hud.pulseInfluence(),
        0xfbbf24,
      );
      this.hud.pulseInfluence();
      this.checkAchievements();
    });
    this.ctx.spawn.setSiphonDrainHandler((dt) => {
      this.ctx.economy.drainFrenzy(dt);
    });
    this.ctx.spawn.setFirstEncounterHandler((variant, creatureId) => {
      if (this.hud.isSplashOpen()) return false;
      if (!this.ctx.state.seenVariants.includes(variant)) {
        this.ctx.state.seenVariants.push(variant);
        this.ctx.persist();
      }
      this.hud.showVariantEncounterSplash(variant, creatureId);
      return true;
    });
    this.ctx.spawn.setCleanseHandler((creatureId) => {
      this.ctx.state.cleansedCounts[creatureId] =
        (this.ctx.state.cleansedCounts[creatureId] ?? 0) + 1;
    });
    this.lastBuff = this.ctx.state.buffRemaining;

    this.outlook = new OutlookView(this, this.ctx);
    this.outlook.build();
    this.barlog = new BarlogView(this, (pointer) => this.onBarlogTap(pointer));
    this.barlog.build();
    this.xal = new XalView(this, (pointer) => {
      this.ignoreCastUntil = this.time.now + 50;
      this.onPortraitTap(pointer);
    });
    this.xal.build();

    this.pegasus = new PegasusFlyby(
      this,
      () => this.onPegasusTap(),
      () => this.ctx.audio.playSfx('pegasus-enter', 0.28),
    );
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.blocked() || this.tab !== 'outlook' || this.hud.hitsHud(pointer)) return;
      if (this.pegasus.hits(pointer.x, pointer.y)) return;
      if (!this.outlook.canCast(pointer, this.ignoreCastUntil)) return;
      this.castAt(pointer.x, pointer.y);
    });

    this.hud = new HudOverlay(this.game.canvas.parentElement ?? document.getElementById('game')!, this.ctx, {
      onTab: (tab) => this.setTab(tab),
      onOpenAchievements: () => {
        if (this.barlog.active() || !this.ctx.tutorial.isTabAllowed(this.ctx.state, 'achievements')) {
          return;
        }
        this.setTab('achievements', true);
      },
      onOpenBestiary: () => this.openBestiary(),
      onCloseBestiary: () => this.closeBestiary(),
      onOpenPortal: () => this.openPortal(),
      onClosePortal: () => this.closePortal(),
      onSelectPortalRegion: (region) => this.onPortalTravel(region),
      onLevelTap: () => this.openLevelUpSplash(),
      onNewGame: () => this.onNewGame(),
      onJump: (state) => {
        this.ctx.replace(state);
        this.restartPlay();
      },
      onBuyHelper: (id) => this.buyHelper(id),
      onClaimReward: (info) => {
        this.hud.showAchievementSplash({
          description: info.description,
          iconKey: info.iconKey,
          before: info.before,
          after: info.after,
        });
      },
      onChapter: () => this.onChapterButton(),
      onStoryBack: () => this.onStoryBack(),
      claimReward: (id) => this.claimReward(id),
    });
    this.news = new NewsBanner(() => {
      this.ctx.audio.playSfx('ui-tap', 0.22);
      this.ctx.persist();
    });
    this.news.build(this.hud.topStack);
    this.ctx.tutorial.bootstrap(this.ctx.state, this.ctx.economy);
    this.applyNavLock();

    this.persistHidden = () => {
      if (document.visibilityState === 'hidden') this.ctx.persist();
    };
    this.persistPageHide = () => this.ctx.persist();
    this.onFrozenResume = () => {
      this.ctx.offlineGained = this.ctx.economy.applyOffline(this.ctx.state);
      if (this.ctx.offlineGained > 0) this.ctx.persist();
      this.openOfflineSplash();
    };
    this.onPageShow = (e) => {
      if (e.persisted) this.onFrozenResume();
    };
    document.addEventListener('visibilitychange', this.persistHidden);
    window.addEventListener('pagehide', this.persistPageHide);
    document.addEventListener('freeze', this.persistPageHide);
    document.addEventListener('resume', this.onFrozenResume);
    window.addEventListener('pageshow', this.onPageShow);
    this.onResizeBound = () => this.onResize();
    this.scale.on('resize', this.onResizeBound);
    this.events.once('shutdown', () => {
      document.removeEventListener('visibilitychange', this.persistHidden);
      window.removeEventListener('pagehide', this.persistPageHide);
      document.removeEventListener('freeze', this.persistPageHide);
      document.removeEventListener('resume', this.onFrozenResume);
      window.removeEventListener('pageshow', this.onPageShow);
      this.scale.off('resize', this.onResizeBound);
      this.hud.destroy();
      this.pegasus.destroy();
      this.ctx.audio.attach(null);
      this.ctx.spawn.clear();
    });

    const ch1 = this.ctx.state.chapters.find((c) => c.id === 1);
    const startTab: TabId = ch1 && !ch1.sceneViewed ? 'scene' : 'outlook';
    this.setTab(startTab, true);

    if (this.ctx.story.reading && this.ctx.story.activeChapter?.id !== 6) {
      this.setTab('scene', true);
      this.renderQuote();
    }

    if (!this.openOfflineSplash()) {
      this.maybeOpenWhatsNew();
    }

    this.refreshHud();
    this.refreshTutorialPointers();
  }

  private openOfflineSplash(): boolean {
    const pending = Math.floor(this.ctx.offlineGained);
    if (pending <= 0) return false;
    this.hud.showInfluenceSplash(pending, () => {
      this.ctx.audio.playSfx('collect', 0.4);
      this.ctx.economy.addInfluence(this.ctx.state, pending);
      this.ctx.state.pendingOffline = 0;
      this.ctx.offlineGained = 0;
      this.ctx.persist();
      this.refreshHud();
      this.maybeOpenWhatsNew();
    });
    return true;
  }

  private maybeOpenWhatsNew(): void {
    if (!this.ctx.state.tutorialCompleted) return;
    if (!hasUnseenWhatsNew(this.ctx.state.whatsNewSeen)) return;
    this.hud.showWhatsNewSplash(true, () => {
      markAllWhatsNewSeen(this.ctx.state);
      this.ctx.persist();
    });
  }

  private checkAchievements(extraId?: AchievementId): void {
    const unlocked: AchievementDef[] = [];
    if (extraId) {
      const extra = unlockAchievement(this.ctx.state, extraId);
      if (extra) unlocked.push(extra);
    }
    unlocked.push(
      ...evaluateAchievements(
        this.ctx.state,
        this.ctx.economy.buffSessionClicks,
      ),
    );
    if (unlocked.length > 0) {
      this.ctx.persist();
      this.hud.enqueueAchievements(unlocked);
    }
  }

  update(_t: number, delta: number): void {
    const dt = delta / 1000;
    const blocked = this.blocked();
    this.ctx.economy.tick(this.ctx.state, dt, this.ctx.tutorial, blocked);
    this.ctx.tutorial.tickEarlyPointer(
      dt,
      this.ctx.state,
      this.ctx.story.reading,
      this.tab === 'scene',
    );

    if (
      this.tab === 'outlook' &&
      !blocked &&
      !this.ctx.tutorial.shouldPausePassive(this.ctx.state)
    ) {
      this.ctx.spawn.tick(this.ctx.state, dt, this.outlook.creatureBounds());
      this.passiveSpawnTimer += dt;
      if (this.passiveSpawnTimer >= 1) {
        this.passiveSpawnTimer = 0;
        this.ctx.spawn.onPassiveTick(this.ctx.state);
      }
    }

    const ready = this.ctx.economy.readyToLevelUp(this.ctx.state);
    if (ready && !this.ctx.story.reading && !this.levelJinglePlayed) {
      this.ctx.audio.playSfx('level-ready', 0.2);
      this.levelJinglePlayed = true;
    }
    if (!ready) this.levelJinglePlayed = false;

    const bounds = this.outlook.spawnBounds();
    const pending = this.ctx.state.buffOfferPending;
    this.pegasus.sync({
      pending,
      flying: pending && this.tab === 'outlook' && !this.blocked(),
      showPointer: !this.ctx.state.buffEverCollected,
      bounds,
    });
    this.pegasus.tick(dt, bounds);
    this.maybeStartBarlog();
    if (this.lastBuff > 0 && this.ctx.state.buffRemaining <= 0) {
      this.ctx.audio.playSfx('blessing-off', 0.32);
    }
    this.lastBuff = this.ctx.state.buffRemaining;

    this.saveTimer += dt;
    if (this.saveTimer >= 2) {
      this.saveTimer = 0;
      this.ctx.persist();
    }
    this.news.tick(
      this.ctx.state,
      this.tab === 'outlook',
      this.time.now,
      this.tab === 'outlook' &&
        !this.blocked() &&
        !this.hud.isAchBannerOpen() &&
        this.ctx.tutorial.isTabAllowed(this.ctx.state, 'outlook'),
    );
    this.xal.tickPortal(this.time.now, this.ctx.state.portalUnlocked);
    this.refreshHud();
    this.refreshTutorialPointers();
  }

  private castAt(x: number, y: number): void {
    const gained = this.ctx.economy.tryCast(this.ctx.state);
    const mult = this.ctx.economy.lastCastMultiplier;
    const overcharge = this.ctx.economy.lastOvercharge;
    const vesselSummon = this.ctx.economy.lastVesselSummon;
    const surgeUnlocked =
      this.ctx.state.manaLevel >= 2 || this.ctx.state.buffRemaining > 0;

    if (this.ctx.economy.comboCount > 1 && this.lastCastPos) {
      playLeylineArc(
        this,
        this.lastCastPos.x,
        this.lastCastPos.y,
        x,
        y,
        overcharge ? 0xfbbf24 : 0x38bdf8,
      );
    }
    this.lastCastPos = { x, y };

    this.ctx.audio.playSfx('cast', 0.36, 1 + (mult - 1) * 0.04);
    this.ctx.spawn.onGroundCast(this.ctx.state, x, y, overcharge);

    const sublabel = overcharge
      ? surgeUnlocked
        ? 'ARCANE SURGE!'
        : 'SPELL BURST!'
      : mult > 1
        ? `${mult}× COMBO`
        : undefined;
    playCastBurst(this, x, y, `+${formatNumber(gained)}`, {
      sublabel,
      overcharge,
    });
    if (overcharge) {
      spawnHomingOrbs(
        this,
        x,
        y,
        this.hud.crystalCenter(),
        2,
        () => this.hud.pulseInfluence(),
        0xfbbf24,
      );
    }
    this.hud.pulseInfluence();
    this.ctx.spawn.schedule(this.ctx.state, {
      delay: vesselSummon || !this.ctx.spawn.hasActiveOrPending() ? 0 : undefined,
      forceVessel: vesselSummon,
    });
    this.checkAchievements();
  }

  private onCreatureTap(hit: CreatureTapHit): void {
    if (this.blocked()) return;
    this.ignoreCastUntil = this.time.now + 50;
    const tapX = hit.sprite.x;
    const tapY = hit.sprite.y;

    if (hit.variant === 'volatile') {
      hit.applyTap();
      this.ctx.economy.triggerManaLock(
        this.ctx.state,
        economy.volatileManaLockSeconds,
      );
      this.ctx.audio.playSfx('barrier', 0.45, 0.85);
      playCastBurst(
        this,
        tapX,
        tapY,
        `MANA LOCKED ${economy.volatileManaLockSeconds}s`,
        {
          sublabel: 'UNSTABLE!',
          hazard: true,
        },
      );
      return;
    }

    if (hit.variant === 'phasing' && hit.phasedOut) {
      hit.applyTap();
      this.ctx.economy.triggerManaLock(
        this.ctx.state,
        economy.phasingManaLockSeconds,
      );
      this.ctx.audio.playSfx('barrier', 0.45, 0.95);
      playCastBurst(
        this,
        tapX,
        tapY,
        `MANA LOCKED ${economy.phasingManaLockSeconds}s`,
        {
          sublabel: 'PHANTOM MISS!',
          hazard: true,
        },
      );
      return;
    }

    let gained: number;
    let sfx: Parameters<typeof this.ctx.audio.playSfx>[0];
    let vol = 0.42;
    let rate = 1;
    let sublabel: string | undefined;
    let overcharge = false;
    let purified = false;
    let orbCount: number;
    let orbColor = 0x34d399;

    if (hit.variant === 'phasing') {
      const willClear = hit.shieldPips <= 1;
      gained = willClear
        ? this.ctx.economy.tryVariantClear(this.ctx.state, 1)
        : this.ctx.economy.tryVariantHit(this.ctx.state);
      sfx = willClear ? 'lock-shatter' : 'lock-rattle';
      vol = willClear ? 0.45 : 0.36;
      sublabel = willClear
        ? `WILD FRENZY ×${this.ctx.economy.frenzyMultiplier()}!`
        : `PHANTOM ${hit.shieldPips - 1}/2`;
      overcharge = willClear;
      orbCount = willClear ? 6 : 2;
      orbColor = willClear ? 0xfbbf24 : 0x38bdf8;
    } else if (hit.variant === 'siphon') {
      const willClear = hit.shieldPips <= 1;
      gained = willClear
        ? this.ctx.economy.tryVariantClear(this.ctx.state, 2)
        : this.ctx.economy.tryVariantHit(this.ctx.state);
      sfx = willClear ? 'reward' : 'lock-rattle';
      vol = willClear ? 0.45 : 0.36;
      sublabel = willClear
        ? `WILD FRENZY ×${this.ctx.economy.frenzyMultiplier()}!`
        : `LEECH ${hit.shieldPips - 1}/2`;
      overcharge = willClear;
      orbCount = willClear ? 7 : 2;
      orbColor = willClear ? 0xfbbf24 : 0x14b8a6;
    } else if (hit.variant === 'vessel') {
      const willExtract = hit.shieldPips <= 1;
      gained = this.ctx.economy.tryVesselTap(this.ctx.state, willExtract);
      sfx = willExtract ? 'reward' : 'creature-tap';
      vol = willExtract ? 0.45 : 0.42;
      rate = willExtract ? 1 : 1.14;
      sublabel = willExtract ? 'GOLDEN CAUGHT!' : `GOLDEN ${hit.shieldPips - 1}/3`;
      overcharge = true;
      orbCount = willExtract ? 6 : 3;
      orbColor = 0xfbbf24;
    } else if (hit.variant === 'blighted') {
      const willPurify = hit.shieldPips <= 1;
      gained = this.ctx.economy.tryBlightedTap(this.ctx.state, willPurify);
      sfx = willPurify ? 'lock-shatter' : 'lock-rattle';
      vol = willPurify ? 0.45 : 0.36;
      sublabel = willPurify ? 'CLEANSED!' : `CORRUPTED ${hit.shieldPips - 1}/3`;
      purified = willPurify;
      orbCount = willPurify ? 6 : 1;
      orbColor = willPurify ? 0x34d399 : 0xa855f7;
    } else {
      gained = this.ctx.economy.tryCreatureTap(this.ctx.state, hit.resonating);
      sfx = 'creature-tap';
      rate = hit.resonating ? 1.16 : 1;
      sublabel = hit.resonating ? undefined : 'CLEANSED';
      orbCount = hit.resonating ? 1 : 4;
    }

    hit.applyTap();
    this.ctx.audio.playSfx(sfx, vol, rate);
    playCastBurst(this, tapX, tapY, `+${formatNumber(gained)}`, {
      sublabel,
      overcharge,
      purified,
    });
    spawnHomingOrbs(
      this,
      tapX,
      tapY,
      this.hud.crystalCenter(),
      orbCount,
      () => this.hud.pulseInfluence(),
      orbColor,
    );

    this.lastCastPos = { x: tapX, y: tapY };
    if (this.ctx.economy.lastOvercharge) {
      this.ctx.spawn.triggerArcaneSurge(this.ctx.state, tapX, tapY);
    }
    if (this.ctx.economy.lastVesselSummon) {
      this.ctx.spawn.schedule(this.ctx.state, {
        delay: 0,
        forceVessel: true,
      });
    }
    this.hud.pulseInfluence();
    this.checkAchievements();
  }

  private onPortraitTap(pointer?: Phaser.Input.Pointer): void {
    if (pointer && this.hud.hitsHud(pointer)) return;
    if (this.tab !== 'scene' || this.hud.isBestiaryOpen() || this.hud.isPortalOpen()) return;

    if (this.ctx.story.reading) {
      const finishingCh1 = this.ctx.story.activeChapter?.id === 1;
      const result = this.ctx.story.advance(this.ctx.state);
      if (result.regionChanged) {
        this.outlook.applyRegionVisual();
        this.ctx.spawn.clear();
      }
      if (result.finished) {
        this.xal.hideQuote();
        this.syncStoryBack();
        this.xal.setPortraitExpression('generic');
        this.refreshChapterCard();
        this.checkAchievements();
        const chId = result.finishedChapterId;
        if (chId === 7) {
          this.ctx.audio.playSfx('end-game', 0.4);
          this.hud.showEndGameSplash(() => this.hud.showCreditsSplash());
        } else if (chId != null && chId >= 2 && chId <= 4) {
          this.ctx.audio.playSfx('reward', 0.42);
          const lvl = this.ctx.state.manaLevel;
          const unlockCopy =
            chId === 2
              ? 'Your maximum mana has increased, and Arcane Surge is unlocked! Every 10th combo spell arcs lightning across all creatures in the Wilds.'
              : chId === 3
                ? 'Your maximum mana has increased, the Portal is open in the Tower, and a 25-spell combo now summons a Golden Creature.'
                : 'Your maximum mana has increased, and Total Extraction is unlocked! Arcane Surge strikes twice and instantly cleanses Corrupted creatures.';
          this.hud.showAchievementSplash({
            kicker: 'Chapter Reward',
            title: `Chapter ${chId} Complete`,
            description: unlockCopy,
            iconKey: 'ui-mana-icon',
            before: `${(lvl - 1) * 100}`,
            after: `${lvl * 100}`,
          });
        } else {
          this.ctx.audio.playSfx('page-turn', 0.28);
        }
        if (finishingCh1) {
          this.ctx.tutorial.startAfterChapter1(this.ctx.state);
          const line = this.ctx.tutorial.advanceLine(this.ctx.state, this.ctx.economy);
          if (line) this.showTutorialLine(line);
          this.applyNavLock();
          this.refreshTutorialPointers();
        }
      } else {
        this.ctx.audio.playSfx('page-turn', 0.28);
        this.renderQuote();
      }
      return;
    }

    // Unity TriggerChat: first interaction always starts chapter 1.
    const ch1 = this.ctx.state.chapters.find((c) => c.id === 1);
    if (ch1 && !ch1.sceneViewed) {
      this.onChapterButton();
      return;
    }

    if (this.ctx.tutorial.active) {
      const line = this.ctx.tutorial.advanceLine(this.ctx.state, this.ctx.economy);
      if (line) {
        this.ctx.audio.playSfx('page-turn', 0.28);
        this.clearBanterTimer();
        this.showTutorialLine(line);
      } else if (!this.ctx.tutorial.waitingNature) {
        this.tutorialLine = null;
        this.xal.hideQuote();
      }
      this.applyNavLock();
      this.refreshTutorialPointers();
      return;
    }

    // Banter only after the tutorial tour is done.
    if (!this.ctx.state.tutorialCompleted) return;

    this.clearBanterTimer();
    this.ctx.audio.playSfx('page-turn', 0.28);
    this.xal.setPortraitExpression('angry');
    this.xal.showQuote(this.ctx.story.banterLine());
    this.banterTimer = this.time.delayedCall(5000, () => {
      this.xal.hideQuote();
      this.xal.setPortraitExpression('generic');
    });
  }

  private clearBanterTimer(): void {
    this.banterTimer?.remove(false);
    this.banterTimer = undefined;
  }

  private onChapterButton(): void {
    const next = this.nextChapter();
    if (!next) return;
    if (!this.ctx.story.canStart(this.ctx.state, next.id)) {
      this.showToast(`Requires level ${next.levelRequirement}`);
      return;
    }
    if (!this.ctx.story.start(this.ctx.state, next.id)) return;
    this.ctx.audio.playSfx('chapter-start', 0.44);
    if (next.id >= 2 && next.id <= 4) {
      this.ctx.state.manaLevel += 1;
      this.ctx.state.manaMax = 100 * this.ctx.state.manaLevel;
      this.ctx.state.mana = this.ctx.state.manaMax;
    }
    this.clearBanterTimer();
    this.setTab('scene', true);
    this.renderQuote();
  }

  private nextChapter() {
    return this.ctx.story.chapters.find((ch) => {
      const save = this.ctx.state.chapters.find((c) => c.id === ch.id);
      return save && !save.sceneViewed;
    });
  }

  private blocked(): boolean {
    return this.hud.isSplashOpen() || this.barlog.active();
  }

  private chapterOnXal() {
    const next = this.nextChapter();
    return {
      next,
      visible: !!next && next.id !== 6 && this.tab === 'scene' && !this.ctx.story.reading,
    };
  }

  private showBarlogLine(): void {
    const line = this.ctx.story.currentLine();
    if (line) this.barlog.showQuote(line.text);
    this.syncStoryBack();
  }

  private refreshChapterCard(): void {
    const { next, visible } = this.chapterOnXal();
    this.hud.setChapter(
      next,
      next ? !this.ctx.story.canStart(this.ctx.state, next.id) : false,
      visible,
    );
  }

  private openBestiary(): void {
    if (!this.ctx.tutorial.isBestiaryRevealed(this.ctx.state)) return;
    this.openSceneModal(() => this.hud.showBestiary());
  }

  private closeBestiary(): void {
    this.closeSceneModal(this.hud.isBestiaryOpen());
  }

  private openPortal(): void {
    if (this.barlog.active() || this.ctx.story.reading) return;
    if (!this.ctx.state.portalUnlocked) {
      if (this.ctx.state.tutorialCompleted) {
        this.showToast('Unlocks in Chapter 3 (Level 10)');
      }
      return;
    }
    this.openSceneModal(() => this.hud.showPortal());
  }

  private closePortal(): void {
    this.closeSceneModal(this.hud.isPortalOpen());
  }

  private openSceneModal(show: () => void): void {
    if (this.barlog.active() || this.ctx.story.reading) return;
    if (this.tab !== 'scene') this.setTab('scene', true);
    this.clearBanterTimer();
    this.xal.hideQuote();
    this.ctx.audio.playSfx('ui-tap', 0.22);
    show();
    this.refreshTutorialPointers();
  }

  private closeSceneModal(isOpen: boolean): void {
    if (!isOpen) return;
    this.ctx.audio.playSfx('ui-tap', 0.22);
    this.hud.clearStage();
    if (this.tab === 'scene' && !this.ctx.story.reading) {
      this.refreshChapterCard();
      if (this.tutorialLine && !this.ctx.state.tutorialCompleted) {
        this.xal.showQuote(this.tutorialLine);
        this.xal.setPortraitExpression('generic');
      }
    }
    this.refreshHud();
    this.refreshTutorialPointers();
  }

  private onStoryBack(): void {
    if (!this.ctx.story.retreat()) return;
    this.ctx.audio.playSfx('ui-tap', 0.22);
    if (this.barlog.active()) this.showBarlogLine();
    else this.renderQuote();
  }

  private renderQuote(): void {
    const line = this.ctx.story.currentLine();
    if (!line) return;
    this.clearBanterTimer();
    this.xal.showQuote(line.text);
    this.hud.setChapter(undefined, false, false);
    if (line.speaker !== 'barlog') {
      this.xal.setPortraitExpression(line.expression);
    }
    this.syncStoryBack();
  }

  private syncStoryBack(): void {
    this.hud.setStoryBack(
      this.ctx.story.reading &&
        this.ctx.story.quoteIndex > 0 &&
        (this.barlog.active() || this.tab === 'scene'),
    );
  }

  private showTutorialLine(line: string): void {
    this.tutorialLine = line;
    this.xal.showQuote(line);
    this.xal.setPortraitExpression('generic');
  }

  /** Unity SelectView: re-tapping active tab returns to Outlook. */
  private setTab(tab: TabId, force = false): void {
    if (
      !force &&
      (this.barlog.active() || !this.ctx.tutorial.isTabAllowed(this.ctx.state, tab))
    ) {
      return;
    }

    if (!force && this.tab === tab) {
      if (tab === 'scene' && this.hud.isBestiaryOpen()) {
        this.closeBestiary();
        return;
      }
      if (tab === 'scene' && this.hud.isPortalOpen()) {
        this.closePortal();
        return;
      }
      if (!this.ctx.state.tutorialCompleted) {
        if (tab !== 'settings') return;
        tab = this.tutorialReturnTab === 'settings' ? 'scene' : this.tutorialReturnTab;
      } else {
        tab = 'outlook';
      }
    }

    if (!this.ctx.state.tutorialCompleted && tab === 'settings' && this.tab !== 'settings') {
      this.tutorialReturnTab = this.tab;
    }

    if (this.hud.isSplashOpen()) {
      if (this.ctx.state.tutorialCompleted && hasUnseenWhatsNew(this.ctx.state.whatsNewSeen)) {
        markAllWhatsNewSeen(this.ctx.state);
        this.ctx.persist();
      }
      this.hud.dismissSplash();
    }
    if (tab === 'outlook' && this.ctx.tutorial.outlookTutorial) {
      this.ctx.tutorial.dismissOutlookTutorial(this.ctx.state);
      this.tutorialLine = null;
      this.ctx.persist();
      this.checkAchievements();
    }

    this.clearBanterTimer();
    if (tab !== 'scene') this.xal.hideQuote();

    this.tab = tab;
    this.syncStoryBack();
    this.hud.setActive(tab);
    if (tab !== 'shop' && tab !== 'achievements' && tab !== 'settings') this.hud.clearStage();
    if (!force) this.ctx.audio.playSfx('ui-tap', 0.22);

    this.outlook.setVisible(tab !== 'scene');
    this.xal.setVisible(tab === 'scene');

    if (tab === 'outlook') {
      this.hud.setChapter(undefined, false, false);
      this.maybeStartBarlog();
      if (!this.barlog.active()) {
        this.ctx.audio.playRegion(this.ctx.state.region);
      }
      this.applyNavLock();
      this.refreshTutorialPointers();
      return;
    }

    if (tab === 'scene') {
      this.xal.fitPortrait();
      this.ctx.spawn.clear();
      this.ctx.audio.playBgm('xals-theme');
      if (this.ctx.story.reading) this.renderQuote();
      else {
        this.refreshChapterCard();
        if (this.tutorialLine && !this.ctx.state.tutorialCompleted) {
          this.xal.showQuote(this.tutorialLine);
          this.xal.setPortraitExpression('generic');
        }
      }
      this.applyNavLock();
      this.refreshTutorialPointers();
      return;
    }

    this.hud.setChapter(undefined, false, false);
    this.ctx.spawn.clear();
    if (tab === 'shop') this.hud.showTomes();
    if (tab === 'achievements') this.hud.showRewards();
    if (tab === 'settings') this.hud.showSettings();

    this.applyNavLock();
    this.refreshTutorialPointers();
  }

  private buyHelper(id: string): void {
    if (this.ctx.economy.buyHelper(this.ctx.state, id)) {
      this.ctx.audio.playSfx('tome-buy', 0.4);
      const owned = this.ctx.state.helpers.find((hh) => hh.id === id);
      const wasWaitingNature = this.ctx.tutorial.waitingNature;
      this.ctx.tutorial.onNaturePurchased(this.ctx.state);
      if (wasWaitingNature && !this.ctx.tutorial.waitingNature) {
        this.tutorialLine = null;
      }
      this.checkAchievements();
      if (owned?.amountOwned === 1) {
        const def = this.ctx.economy.def(id);
        const creature = def && this.ctx.spawn.creatures.find((c) => c.id === def.creatureId);
        if (creature) {
          this.hud.showCreatureSplash(creature);
        }
      }
    } else {
      this.showToast('Not enough influence');
    }
  }

  private claimReward(id: RewardId): boolean {
    let ok = false;
    switch (id) {
      case 'helper':
        ok = this.ctx.economy.claimHelper(this.ctx.state);
        break;
      case 'clicker':
        ok = this.ctx.economy.claimClicker(this.ctx.state);
        break;
      case 'meta':
        ok = this.ctx.economy.claimMeta(this.ctx.state);
        break;
      case 'login':
        ok = this.ctx.economy.claimLogin(this.ctx.state);
        break;
      case 'story':
        ok = this.ctx.economy.claimStory(this.ctx.state);
        break;
    }
    if (ok) this.checkAchievements();
    return ok;
  }

  private applyNavLock(): void {
    this.hud.setTabAllowed((tab) =>
      this.barlog.active() ? false : this.ctx.tutorial.isTabAllowed(this.ctx.state, tab),
    );
  }

  private maybeStartBarlog(): void {
    if (this.blocked() || this.tab !== 'outlook') return;
    if (this.ctx.offlineGained > 0) return;
    const already = this.ctx.story.reading && this.ctx.story.activeChapter?.id === 6;
    if (!already) {
      if (this.ctx.story.reading) return;
      const next = this.nextChapter();
      if (next?.id !== 6 || !this.ctx.story.start(this.ctx.state, 6)) return;
    }
    this.ctx.spawn.clear();
    this.ctx.audio.playBgm('barlogs-theme');
    this.hud.setStoryBack(false);
    this.barlog.begin(() => this.showBarlogLine());
    this.applyNavLock();
  }

  private onBarlogTap(pointer?: Phaser.Input.Pointer): void {
    if (pointer && this.hud.hitsHud(pointer)) return;
    if (!this.ctx.story.reading) return;
    const result = this.ctx.story.advance(this.ctx.state);
    this.ctx.audio.playSfx('page-turn', 0.28);
    if (result.regionChanged) {
      this.outlook.applyRegionVisual();
      this.ctx.spawn.clear();
    }
    if (result.finished) {
      this.refreshChapterCard();
      this.checkAchievements();
      this.hud.setStoryBack(false);
      this.barlog.fadeOut(() => {
        this.applyNavLock();
        if (this.tab === 'outlook') this.ctx.audio.playRegion(this.ctx.state.region);
      });
      return;
    }
    this.showBarlogLine();
  }

  private refreshTutorialPointers(): void {
    if (
      this.barlog.active() ||
      this.hud.isSplashOpen() ||
      this.hud.isBestiaryOpen() ||
      this.hud.isPortalOpen()
    ) {
      this.hud.setFinger(false, 0, 0, false);
      return;
    }
    const { visible: chapterVisible } = this.chapterOnXal();
    const onSettings = this.tab === 'settings' && !this.ctx.state.tutorialCompleted;
    let target = this.ctx.tutorial.pointerTarget(
      this.ctx.state,
      onSettings ? this.tutorialReturnTab : this.tab,
      this.ctx.story.reading,
      this.tab === 'shop',
      onSettings ? false : chapterVisible,
    );
    if (onSettings) {
      if (target === 'natureRow') target = 'tomesNav';
      else if (target === 'cast') target = 'outlookNav';
      else if (target === 'xal' || target === 'chapter') target = 'sceneNav';
      else if (target === 'none') {
        target =
          this.tutorialReturnTab === 'shop'
            ? 'tomesNav'
            : this.tutorialReturnTab === 'outlook'
              ? 'outlookNav'
              : 'sceneNav';
      }
    }
    if (target === 'xal' && this.xal.quoteVisible()) {
      this.hud.setFinger(false, 0, 0, false);
      return;
    }

    if (target === 'none') {
      const s = this.ctx.state;
      const firstLevelUp =
        s.playerLevel === 1 &&
        !this.ctx.story.reading &&
        !this.hud.isSplashOpen() &&
        this.ctx.economy.readyToLevelUp(s);
      if (!firstLevelUp) {
        this.hud.setFinger(false, 0, 0, false);
        return;
      }
      const p = this.hud.levelChipCenter();
      this.hud.setFinger(true, p.x, p.y + 36, false);
      return;
    }

    const pointDown =
      target === 'tomesNav' || target === 'outlookNav' || target === 'sceneNav' || target === 'xal';
    let x = 0;
    let y = 0;
    switch (target) {
      case 'chapter': {
        const p = this.hud.chapterCardCenter();
        x = p.x;
        y = p.y + 28;
        break;
      }
      case 'tomesNav':
      case 'sceneNav': {
        const p = this.hud.navButtonCenter(target === 'sceneNav' ? 'scene' : 'shop');
        if (p) {
          x = p.x;
          y = p.y - 56;
        }
        break;
      }
      case 'natureRow': {
        const p = this.hud.natureRowCenter();
        if (!p) {
          this.hud.setFinger(false, 0, 0, false);
          return;
        }
        x = p.x;
        y = p.y + 24;
        break;
      }
      case 'xal': {
        const { width, height } = this.scale;
        x = width / 2;
        y = height / 2 - 56;
        break;
      }
      case 'outlookNav': {
        const p = this.hud.navButtonCenter('outlook');
        if (p) {
          x = p.x;
          y = p.y - 56;
        }
        break;
      }
      case 'cast': {
        const bounds = this.outlook.spawnBounds();
        x = bounds.x + bounds.w / 2;
        y = bounds.y + bounds.h / 2;
        break;
      }
    }
    this.hud.setFinger(true, x, y, pointDown, target === 'natureRow' ? '.scroll-body' : undefined);
  }

  private onPortalTravel(region: RegionId): void {
    if (!this.ctx.state.unlockedRegions.includes(region) || this.ctx.state.region === region) return;
    this.ctx.state.region = region;
    this.ctx.economy.drainMana(this.ctx.state);
    this.ctx.persist();
    this.ctx.spawn.clear();
    this.outlook.applyRegionVisual();
    this.ctx.audio.playSfx('portal', 0.4);
    this.setTab('outlook', true);
    this.checkAchievements('traveler');
  }

  private onPegasusTap(): void {
    if (this.blocked() || !this.ctx.state.buffOfferPending) return;
    this.ignoreCastUntil = this.time.now + 50;
    this.ctx.audio.playSfx('pegasus-tap', 0.36);
    this.openBuffSplash();
  }

  private openBuffSplash(): void {
    this.hud.showBuffSplash(() => {
      if (this.ctx.economy.acceptBuffOffer(this.ctx.state)) {
        this.ctx.audio.playSfx('blessing-on', 0.4);
        this.lastBuff = this.ctx.state.buffRemaining;
      }
      this.ctx.persist();
    });
  }

  private onNewGame(): void {
    this.hud.showNewGameSplash(() => this.confirmNewGame());
  }

  private confirmNewGame(): void {
    this.ctx.reset();
    this.restartPlay();
  }

  private restartPlay(): void {
    this.barlog.hide();
    this.news.hide();
    this.lastBuff = 0;
    this.levelJinglePlayed = false;
    this.hud.dismissSplash();
    this.hud.clearAchBanner();
    this.outlook.applyRegionVisual();
    this.applyNavLock();
    this.setTab('scene', true);
  }

  private openLevelUpSplash(): void {
    if (this.hud.isSplashOpen()) return;
    if (!this.ctx.economy.readyToLevelUp(this.ctx.state) || this.ctx.story.reading) return;
    this.ctx.audio.playSfx('level-up', 0.42);
    const reward = this.ctx.economy.levelReward(this.ctx.state);
    const nextLevel = this.ctx.state.playerLevel + 1;
    const viewed = (id: number) => this.ctx.state.chapters.some((x) => x.id === id && x.sceneViewed);
    const unlocks = [
      ...this.ctx.economy.helpers
        .filter((h) => h.unlockLevel === nextLevel)
        .map((h) => `${h.name} Tome`),
      ...this.ctx.story.chapters
        .filter((c) => c.levelRequirement === nextLevel && c.id !== 6 && !viewed(c.id) && (c.id === 1 || viewed(c.id - 1)))
        .map((c) => `Chapter ${c.id} (Tower)`),
    ];
    this.hud.showLevelUpSplash({ nextLevel, reward, unlocks }, () => {
      this.ctx.audio.playSfx('collect', 0.4);
      if (this.ctx.economy.levelUp(this.ctx.state)) {
        this.refreshChapterCard();
        if (this.ctx.state.playerLevel === 11 && !this.ctx.state.feedbackShown) {
          this.ctx.state.feedbackShown = true;
          this.hud.showFeedbackSplash();
        }
        this.ctx.persist();
      }
    });
  }

  private refreshHud(): void {
    this.hud.refresh(
      this.ctx.economy.readyToLevelUp(this.ctx.state) && !this.ctx.story.reading,
      this.ctx.story.reading,
      this.chapterReady(),
    );
    const showSceneHotspots =
      this.tab === 'scene' &&
      !this.ctx.story.reading &&
      !this.xal.quoteVisible();
    this.hud.setBookcaseVisible(
      showSceneHotspots && this.ctx.tutorial.isBestiaryRevealed(this.ctx.state),
    );
    this.hud.setPortalVisible(
      showSceneHotspots && this.ctx.state.tutorialCompleted,
      this.ctx.state.portalUnlocked,
      this.ctx.state.region,
    );
    const frenzyVariant = this.ctx.spawn.activeFrenzyVariant();
    const vesselActive = this.ctx.spawn.hasVariant('vessel');
    const blightedActive = this.ctx.spawn.hasVariant('blighted');
    const pillMode: 'normal' | CreatureVariant =
      frenzyVariant ??
      (vesselActive ? 'vessel' : blightedActive ? 'blighted' : 'normal');
    const showOutlookPill =
      this.tab === 'outlook' &&
      !this.blocked() &&
      (pillMode !== 'normal' ||
        (this.ctx.state.tutorialCompleted &&
          this.ctx.state.achievements.clickerCount < 25));
    this.hud.setOutlookPill(showOutlookPill, pillMode);
    this.hud.setComboHud({
      visible:
        this.tab === 'outlook' &&
        !this.blocked() &&
        this.ctx.economy.comboCount >= 2,
      multiplier: this.ctx.economy.comboMultiplier,
      steps: this.ctx.economy.surgeSteps(),
      decayRatio: this.ctx.economy.comboDecayRatio(),
      surgeUnlocked:
        this.ctx.state.manaLevel >= 2 || this.ctx.state.buffRemaining > 0,
    });
    const frenzyMult = this.ctx.economy.frenzyMultiplier();
    this.hud.setFrenzyHud({
      visible: this.tab === 'outlook' && !this.blocked() && frenzyMult > 1,
      multiplier: frenzyMult,
      remainingSeconds: this.ctx.economy.frenzyRemaining,
      decayRatio: this.ctx.economy.frenzyDecayRatio(),
    });
  }

  /** Unity SceneManager.ManageExclamationPoint — next unread chapter startable, not ch1. */
  private chapterReady(): boolean {
    if (this.ctx.story.reading) return false;
    if (this.ctx.state.playerLevel === 1) return false;
    if (this.ctx.tutorial.isEarlyMapLock(this.ctx.state)) return false;
    const next = this.nextChapter();
    return !!next && next.id !== 6 && this.ctx.story.canStart(this.ctx.state, next.id);
  }

  private showToast(msg: string): void {
    this.ctx.audio.playSfx('denied', 0.35);
    this.hud.showToast(msg);
  }

  private onResize(): void {
    const { width, height } = this.scale;
    if (width === this.layoutW && height === this.layoutH) return;
    this.layoutW = width;
    this.layoutH = height;
    this.ctx.persist();
    this.scene.restart();
  }
}
