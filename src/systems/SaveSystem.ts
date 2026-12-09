import type { CreatureVariant, GameSave, HelperDef, RegionId } from '../types';
import helpersData from '../data/helpers.json';
import economy from '../data/economy.json';
import { WHATS_NEW_IDS, evaluateAchievements } from './AchievementSystem';

const SAVE_KEY = 'xals-path-web-save-v1';

function legacySeenVariants(playerLevel: number): CreatureVariant[] {
  const seen: CreatureVariant[] = [];
  if (playerLevel >= 2) seen.push('blighted');
  if (playerLevel >= 11) seen.push('vessel');
  return seen;
}

function defaultHelpers(): GameSave['helpers'] {
  return (helpersData.helpers as HelperDef[]).map((h) => ({
    id: h.id,
    amountOwned: 0,
    dynamicCost: h.cost,
    dynamicIncrement: h.increment,
  }));
}

function createDefaultSave(): GameSave {
  return {
    version: 1,
    influence: 0,
    totalInfluenceEarned: 0,
    playerLevel: 1,
    experienceRequired: economy.levelXpStart,
    clickerIncrement: economy.clickerIncrementStart,
    mana: 100,
    manaMax: 100,
    manaLevel: 1,
    region: 'meadow',
    helpers: defaultHelpers(),
    chapters: [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id, sceneViewed: false })),
    achievements: {
      clickerGoal: economy.clickerAchievementGoalStart,
      clickerCount: 0,
      helperGoal: economy.helperAchievementGoalStart,
      helperCount: 0,
      achievementGoal: economy.achievementGoalStart,
      achievementCount: 0,
      loginGoal: 2,
      loginCount: 0,
      lastLoginDay: '',
      storyGoal: 2,
      storyCount: 0,
    },
    buffedThisLevel: false,
    buffClickProgress: 0,
    buffOfferPending: false,
    buffEverCollected: false,
    buffRemaining: 0,
    portalUnlocked: false,
    unlockedRegions: ['meadow'],
    pendingOffline: 0,
    tutorialCompleted: false,
    feedbackShown: false,
    newsShown: [],
    unlockedAchievements: [],
    whatsNewSeen: [...WHATS_NEW_IDS],
    seenVariants: [],
    bestiarySeenCount: 0,
    cleansedCounts: {},
    savedAt: new Date().toISOString(),
  };
}

/** XP required to leave `level`, matching EconomySystem.levelUp's multiply. */
function xpRequiredAt(level: number): number {
  let xp = economy.levelXpStart;
  for (let i = 1; i < level; i++) xp *= economy.levelXpMultiplier;
  return xp;
}

function chaptersViewed(ids: number[]): GameSave['chapters'] {
  return [1, 2, 3, 4, 5, 6, 7].map((id) => ({
    id,
    sceneViewed: ids.includes(id),
  }));
}

function buyHelpers(save: GameSave, owned: Record<string, number>): void {
  const mult = helpersData.costMultiplier as number;
  for (const [id, times] of Object.entries(owned)) {
    const h = save.helpers.find((x) => x.id === id);
    if (!h) continue;
    for (let i = 0; i < times; i++) {
      h.amountOwned += 1;
      h.dynamicCost = Math.round(h.dynamicCost * mult);
      save.achievements.helperCount += 1;
    }
  }
  const a = save.achievements;
  if (a.helperCount >= a.helperGoal) {
    a.helperCount -= a.helperGoal;
    a.helperGoal *= 2;
    for (const h of save.helpers) h.dynamicIncrement *= economy.helperIncrementMultiplier;
    a.achievementCount += 1;
  }
}

function claimClicker(save: GameSave, times: number, leftover: number): void {
  for (let i = 0; i < times; i++) {
    save.clickerIncrement *= economy.clickerIncrementMultiplier;
    save.achievements.clickerGoal *= 2;
    save.achievements.achievementCount += 1;
  }
  save.achievements.clickerCount = leftover;
  evaluateAchievements(save);
}

function setMana(save: GameSave, level: number): void {
  save.manaLevel = level;
  save.manaMax = 100 * level;
  save.mana = save.manaMax;
}

function devSave(
  patch: Pick<GameSave, 'playerLevel' | 'region' | 'unlockedRegions'> &
    Partial<GameSave>,
  viewed: number[],
  owned: Record<string, number>,
): GameSave {
  const save = createDefaultSave();
  const experienceRequired = xpRequiredAt(patch.playerLevel);
  Object.assign(save, patch, {
    tutorialCompleted: true,
    feedbackShown: patch.playerLevel >= 11,
    experienceRequired,
    chapters: chaptersViewed(viewed),
    totalInfluenceEarned: patch.totalInfluenceEarned ?? 0,
    seenVariants: patch.seenVariants ?? legacySeenVariants(patch.playerLevel),
  });
  buyHelpers(save, owned);
  evaluateAchievements(save);
  return save;
}

/** Dev jumps. tutorialCompleted so SaveSystem.save will persist them. */
export function devPresets(): { label: string; save: () => GameSave }[] {
  return [
    {
      label: 'Fresh start',
      save: () => createDefaultSave(),
    },
    {
      label: 'First blessing',
      save: () => {
        const save = devSave(
          {
            playerLevel: 2,
            region: 'meadow',
            unlockedRegions: ['meadow'],
            influence: 80,
            buffEverCollected: false,
            buffOfferPending: true,
            buffedThisLevel: true,
            buffClickProgress: economy.buffClickThreshold,
            newsShown: ['Outlook', 'Spells'],
          },
          [1],
          { nature: 4 },
        );
        claimClicker(save, 1, 40);
        return save;
      },
    },
    {
      label: 'Enter river',
      save: () => {
        const save = devSave(
          {
            playerLevel: 10,
            region: 'meadow',
            unlockedRegions: ['meadow'],
            influence: 280,
            buffEverCollected: true,
            newsShown: [
              'Outlook',
              'Spells',
              'Xal',
              'Tomes',
              'ClickerAchievement',
              'Ch2Power',
            ],
          },
          [1, 2],
          { nature: 8, lightning: 5, earth: 4, water: 1 },
        );
        setMana(save, 2);
        claimClicker(save, 2, 80);
        return save;
      },
    },
    {
      label: 'Enter altar',
      save: () => {
        const save = devSave(
          {
            playerLevel: 20,
            region: 'river',
            unlockedRegions: ['meadow', 'river'],
            portalUnlocked: true,
            influence: 900,
            buffEverCollected: true,
            newsShown: [
              'Outlook',
              'Spells',
              'Xal',
              'Tomes',
              'ClickerAchievement',
              'TomeAchievement',
              'Ch2Power',
            ],
          },
          [1, 2, 3],
          { nature: 10, lightning: 7, earth: 6, water: 6, mystic: 4, air: 3 },
        );
        setMana(save, 3);
        claimClicker(save, 2, 120);
        return save;
      },
    },
    {
      label: 'Into Barlog',
      save: () => {
        const experienceRequired = xpRequiredAt(29);
        const save = devSave(
          {
            playerLevel: 29,
            region: 'altar',
            unlockedRegions: ['meadow', 'river', 'altar'],
            totalInfluenceEarned: experienceRequired,
            influence: 2500,
            portalUnlocked: true,
            buffEverCollected: true,
            newsShown: [
              'Outlook',
              'Spells',
              'Xal',
              'Tomes',
              'ClickerAchievement',
              'TomeAchievement',
              'Ch2Power',
              'Ch4Power',
            ],
          },
          [1, 2, 3, 4],
          {
            nature: 12,
            lightning: 8,
            earth: 7,
            water: 8,
            mystic: 6,
            air: 5,
            fire: 5,
            death: 3,
          },
        );
        setMana(save, 4);
        claimClicker(save, 3, 200);
        return save;
      },
    },
    {
      label: 'End of game',
      save: () => {
        const helpers = helpersData.helpers as HelperDef[];
        const lastUnlock = Math.max(...helpers.map((h) => h.unlockLevel));
        const save = devSave(
          {
            playerLevel: lastUnlock,
            region: 'altar',
            unlockedRegions: ['meadow', 'river', 'altar'],
            portalUnlocked: true,
            influence: 100000,
            buffEverCollected: true,
            newsShown: [
              'Outlook',
              'Spells',
              'Xal',
              'Tomes',
              'ClickerAchievement',
              'LoginAchievement',
              'TomeAchievement',
              'Ch2Power',
              'Ch4Power',
            ],
          },
          [1, 2, 3, 4, 5, 6, 7],
          {
            nature: 15,
            lightning: 12,
            earth: 10,
            water: 10,
            mystic: 8,
            air: 7,
            fire: 6,
            death: 5,
            rebirth: 3,
            void: 1,
          },
        );
        setMana(save, 4);
        claimClicker(save, 3, 200);
        return save;
      },
    },
  ];
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeCleansedCounts(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [id, val] of Object.entries(raw)) {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      out[id] = Math.floor(val);
    }
  }
  return out;
}

/** Saves before tutorial flag: skip tour if player already progressed past it. */
function inferTutorialCompleted(save: Partial<GameSave>, fresh: GameSave): boolean {
  if (save.tutorialCompleted) return true;
  const ch1 = save.chapters?.find((c) => c.id === 1);
  if (!ch1?.sceneViewed) return false;
  const nature = save.helpers?.find((h) => h.id === 'nature');
  if ((nature?.amountOwned ?? 0) > 0) return true;
  if (finite(save.playerLevel, 1) > 1) return true;
  return save.tutorialCompleted ?? fresh.tutorialCompleted;
}

export class SaveSystem {
  load(): GameSave {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return createDefaultSave();
      const parsed = JSON.parse(raw) as Partial<GameSave>;
      if (parsed.version !== 1) return createDefaultSave();
      const merged = this.mergeDefaults(parsed);
      if (!merged.tutorialCompleted) {
        const fresh = createDefaultSave();
        if (
          merged.unlockedAchievements.length > 0 ||
          merged.achievements.storyCount > 0 ||
          merged.achievements.storyGoal > 2 ||
          merged.feedbackShown
        ) {
          fresh.feedbackShown = merged.feedbackShown;
          fresh.unlockedAchievements = merged.unlockedAchievements;
          fresh.whatsNewSeen =
            merged.whatsNewSeen.length > 0 ? merged.whatsNewSeen : [...WHATS_NEW_IDS];
          fresh.achievements.storyCount = merged.achievements.storyCount;
          fresh.achievements.storyGoal = merged.achievements.storyGoal;
          this.writeRaw(fresh);
          return fresh;
        }
        this.clear();
        return fresh;
      }
      evaluateAchievements(merged);
      return merged;
    } catch {
      return createDefaultSave();
    }
  }

  save(state: GameSave): void {
    if (!state.tutorialCompleted) return;
    this.writeRaw(state);
  }

  saveMeta(state: GameSave): void {
    this.writeRaw(state);
  }

  private writeRaw(state: GameSave): void {
    state.savedAt = new Date().toISOString();
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('Save failed', err);
    }
  }

  clear(): void {
    localStorage.removeItem(SAVE_KEY);
  }

  private mergeDefaults(save: Partial<GameSave>): GameSave {
    const fresh = createDefaultSave();
    const chapters = fresh.chapters.map((c) => {
      const existing = save.chapters?.find((x) => x.id === c.id);
      return existing ?? c;
    });
    const ch3Done = chapters.find((c) => c.id === 3)?.sceneViewed ?? false;
    const ch4Done = chapters.find((c) => c.id === 4)?.sceneViewed ?? false;
    const unlockedSet = new Set<RegionId>(
      (save.unlockedRegions?.length ? save.unlockedRegions : ['meadow']) as RegionId[],
    );
    if (ch3Done) unlockedSet.add('river');
    if (ch4Done) unlockedSet.add('altar');
    const playerLevel = finite(save.playerLevel, fresh.playerLevel);
    return {
      ...fresh,
      version: 1,
      influence: finite(save.influence, fresh.influence),
      totalInfluenceEarned: finite(
        save.totalInfluenceEarned,
        fresh.totalInfluenceEarned,
      ),
      playerLevel,
      experienceRequired: finite(
        save.experienceRequired,
        fresh.experienceRequired,
      ),
      clickerIncrement: finite(save.clickerIncrement, fresh.clickerIncrement),
      mana: finite(save.mana, fresh.mana),
      manaMax: finite(save.manaMax, fresh.manaMax),
      manaLevel: finite(save.manaLevel, fresh.manaLevel),
      region: save.region ?? fresh.region,
      buffedThisLevel: save.buffedThisLevel ?? fresh.buffedThisLevel,
      buffClickProgress: finite(
        save.buffClickProgress,
        fresh.buffClickProgress,
      ),
      buffOfferPending: save.buffOfferPending ?? fresh.buffOfferPending,
      buffEverCollected: save.buffEverCollected ?? fresh.buffEverCollected,
      buffRemaining: finite(save.buffRemaining, fresh.buffRemaining),
      portalUnlocked: Boolean(save.portalUnlocked || ch3Done || unlockedSet.size > 1),
      helpers: fresh.helpers.map((h) => {
        const existing = save.helpers?.find((x) => x.id === h.id);
        if (!existing) return h;
        return {
          ...h,
          amountOwned: finite(existing.amountOwned, h.amountOwned),
          dynamicCost: finite(existing.dynamicCost, h.dynamicCost),
          dynamicIncrement: finite(
            existing.dynamicIncrement,
            h.dynamicIncrement,
          ),
        };
      }),
      chapters,
      achievements: {
        ...fresh.achievements,
        clickerGoal: Math.max(
          1,
          finite(save.achievements?.clickerGoal, fresh.achievements.clickerGoal),
        ),
        clickerCount: finite(
          save.achievements?.clickerCount,
          fresh.achievements.clickerCount,
        ),
        helperGoal: Math.max(
          1,
          finite(save.achievements?.helperGoal, fresh.achievements.helperGoal),
        ),
        helperCount: finite(
          save.achievements?.helperCount,
          fresh.achievements.helperCount,
        ),
        achievementGoal: Math.max(
          1,
          finite(
            save.achievements?.achievementGoal,
            fresh.achievements.achievementGoal,
          ),
        ),
        achievementCount: finite(
          save.achievements?.achievementCount,
          fresh.achievements.achievementCount,
        ),
        loginGoal: Math.max(
          1,
          finite(save.achievements?.loginGoal, fresh.achievements.loginGoal),
        ),
        loginCount: finite(
          save.achievements?.loginCount,
          fresh.achievements.loginCount,
        ),
        storyGoal: Math.max(
          1,
          finite(save.achievements?.storyGoal, fresh.achievements.storyGoal),
        ),
        storyCount: finite(
          save.achievements?.storyCount,
          fresh.achievements.storyCount,
        ),
        lastLoginDay:
          typeof save.achievements?.lastLoginDay === 'string'
            ? save.achievements.lastLoginDay
            : fresh.achievements.lastLoginDay,
      },
      unlockedRegions: Array.from(unlockedSet),
      pendingOffline: finite(save.pendingOffline, fresh.pendingOffline),
      tutorialCompleted: inferTutorialCompleted(save, fresh),
      feedbackShown: save.feedbackShown ?? fresh.feedbackShown,
      newsShown: Array.isArray(save.newsShown) ? save.newsShown : [],
      unlockedAchievements: Array.isArray(save.unlockedAchievements)
        ? save.unlockedAchievements
        : [],
      whatsNewSeen: Array.isArray(save.whatsNewSeen) ? save.whatsNewSeen : [],
      seenVariants: Array.isArray(save.seenVariants)
        ? save.seenVariants
        : legacySeenVariants(playerLevel),
      bestiarySeenCount: finite(save.bestiarySeenCount, 0),
      cleansedCounts: normalizeCleansedCounts(save.cleansedCounts),
      savedAt: typeof save.savedAt === 'string' ? save.savedAt : fresh.savedAt,
    };
  }
}
