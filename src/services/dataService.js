/**
 * DataService Adapter & Per-User Profile Manager
 * Decouples raw sheet data from pre-generated AI enrichments & diagrams (Option A),
 * while providing a drop-in sync adapter for Google Sheets / Apps Script (Options B/C).
 */

import {
  DEFAULT_CUSTOM_EQUIPMENT,
  normalizeEquipmentSelection
} from '../engine/workoutEngine.js';

const STORAGE_KEY_PROFILES = 'joshal_workout_profiles_v1';
const STORAGE_KEY_ACTIVE_PROFILE_ID = 'joshal_workout_active_profile_v1';
const STORAGE_KEY_REMOTE_CACHE = 'joshal_workout_remote_sheet_cache_v1';

function getBrowserStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {}
  if (typeof globalThis !== 'undefined' && globalThis.__testLocalStorage) {
    return globalThis.__testLocalStorage;
  }
  return null;
}

export const DEFAULT_INPUTS = {
  workoutCategory: 'HIIT',
  bodyCategory: 'All',
  focusWeights: {
    'Upper Body': 1 / 3,
    'Core': 1 / 3,
    'Legs': 1 / 3
  },
  focusEnabled: {
    'Upper Body': true,
    'Core': true,
    'Legs': true
  },
  equipment: 'Any',
  customEquipment: [...DEFAULT_CUSTOM_EQUIPMENT],
  workoutType: 'Timed Trios (40/20)'
};

export function createDefaultProfiles() {
  const uniqueId = typeof crypto !== 'undefined' && crypto.randomUUID
    ? `user-${crypto.randomUUID().slice(0, 8)}`
    : `user-${Math.random().toString(36).slice(2, 9)}`;
  return [
    {
      id: uniqueId,
      name: 'User',
      excludedExerciseIds: [],
      optionsPerSlot: 1,
      spokenExerciseNames: true,
      inputs: structuredClone(DEFAULT_INPUTS),
      activeWorkout: null,
      savedTimers: [],
      timerOverrides: {}
    }
  ];
}

export class DataService {
  constructor() {
    this.sheetData = null;
    this.enrichments = null;
    this.profiles = createDefaultProfiles();
    this.activeProfileId = this.profiles[0].id;
  }

  /**
   * Load static JSON files (Option A) and merge enrichments with sheet rows.
   */
  async init(sheetUrl = './data/sheet-data.json?v=34', enrichmentsUrl = './data/enrichments.json?v=34') {
    const [sheetRes, enrichRes] = await Promise.all([
      fetch(sheetUrl, { cache: 'no-cache' }),
      fetch(enrichmentsUrl, { cache: 'no-cache' })
    ]);

    if (!sheetRes.ok) throw new Error(`Failed to load sheet data: ${sheetRes.status}`);
    if (!enrichRes.ok) throw new Error(`Failed to load enrichments: ${enrichRes.status}`);

    const rawSheet = await sheetRes.json();
    const rawEnrich = await enrichRes.json();

    this.setLoadedData(rawSheet, rawEnrich);
    this.loadProfilesFromStorage();
    return this;
  }

  /**
   * Initialize directly from in-memory objects (used in Node unit tests).
   */
  initFromObjects(rawSheet, rawEnrich) {
    this.setLoadedData(rawSheet, rawEnrich);
    return this;
  }

  setLoadedData(rawSheet, rawEnrich) {
    this.enrichments = rawEnrich;

    // Merge enrichments into exercises and workout types by ID
    const exercises = rawSheet.exercises.map(ex => ({
      ...ex,
      enrichment: rawEnrich.exercises?.[ex.id] || null
    }));

    const workouts = rawSheet.workouts.map(wk => ({
      ...wk,
      enrichment: rawEnrich.workoutTypes?.[wk.id] || null
    }));

    this.sheetData = {
      ...rawSheet,
      exercises,
      workouts
    };
  }

  /**
   * Optional Future Migration Hook (Option B / C):
   * Fetch live exercises/workouts from a Google Apps Script Web App JSON endpoint
   * and merge automatically with our pre-generated enrichments and SVG diagrams.
   */
  async syncFromAppsScriptEndpoint(endpointUrl) {
    const response = await fetch(endpointUrl);
    if (!response.ok) {
      throw new Error(`Apps Script sync failed: ${response.status}`);
    }
    const remoteSheetData = await response.json();
    const storage = getBrowserStorage();
    if (storage && typeof storage.setItem === 'function') {
      try {
        storage.setItem(STORAGE_KEY_REMOTE_CACHE, JSON.stringify(remoteSheetData));
      } catch {}
    }
    this.setLoadedData(remoteSheetData, this.enrichments);
    return this.sheetData;
  }

  // ==========================================================================
  // Per-User Profile Management (Exclusion List, 1/2/3 Options, Active Workout)
  // ==========================================================================
  loadProfilesFromStorage() {
    const storage = getBrowserStorage();
    if (!storage || typeof storage.getItem !== 'function') return;
    try {
      const savedProfiles = storage.getItem(STORAGE_KEY_PROFILES);
      const savedActiveId = storage.getItem(STORAGE_KEY_ACTIVE_PROFILE_ID);
      if (savedProfiles) {
        const parsed = JSON.parse(savedProfiles);
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.profiles = parsed.map(p => {
            const normInputs = p.inputs ? normalizeEquipmentSelection(p.inputs) : null;
            const migratedInputs = p.inputs
              ? {
                  ...structuredClone(DEFAULT_INPUTS),
                  ...p.inputs,
                  equipment: normInputs.equipment,
                  customEquipment: normInputs.customEquipment
                }
              : structuredClone(DEFAULT_INPUTS);
            let migratedActiveWorkout = p.activeWorkout || null;
            if (migratedActiveWorkout?.inputs) {
              const normWkEquip = normalizeEquipmentSelection(migratedActiveWorkout.inputs);
              migratedActiveWorkout = {
                ...migratedActiveWorkout,
                inputs: {
                  ...migratedActiveWorkout.inputs,
                  equipment: normWkEquip.equipment,
                  customEquipment: normWkEquip.customEquipment
                }
              };
            }
            return {
              ...p,
              spokenExerciseNames:
                typeof p.spokenExerciseNames === 'boolean' ? p.spokenExerciseNames : true,
              inputs: migratedInputs,
              activeWorkout: migratedActiveWorkout,
              savedTimers: Array.isArray(p.savedTimers) ? p.savedTimers : [],
              timerOverrides:
                p.timerOverrides && typeof p.timerOverrides === 'object' && !Array.isArray(p.timerOverrides)
                  ? p.timerOverrides
                  : {}
            };
          });
        }
      }
      if (savedActiveId && this.profiles.some(p => p.id === savedActiveId)) {
        this.activeProfileId = savedActiveId;
      } else {
        this.activeProfileId = this.profiles[0].id;
      }
    } catch (e) {
      console.warn('Could not load profiles from localStorage:', e);
    }
  }

  saveProfilesToStorage() {
    const storage = getBrowserStorage();
    if (!storage || typeof storage.setItem !== 'function') return;
    try {
      storage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(this.profiles));
      storage.setItem(STORAGE_KEY_ACTIVE_PROFILE_ID, this.activeProfileId);
    } catch (e) {
      console.warn('Could not save profiles to localStorage:', e);
    }
  }

  getActiveProfile() {
    return (
      this.profiles.find(p => p.id === this.activeProfileId) ||
      this.profiles[0]
    );
  }

  setActiveProfile(profileId) {
    if (this.profiles.some(p => p.id === profileId)) {
      this.activeProfileId = profileId;
      this.saveProfilesToStorage();
    }
    return this.getActiveProfile();
  }

  addProfile(name) {
    const cleanName = (name || '').trim();
    if (!cleanName) return null;
    const id = `user-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString().slice(-4)}`;
    const newProfile = {
      id,
      name: cleanName,
      excludedExerciseIds: [],
      optionsPerSlot: 1,
      spokenExerciseNames: true,
      inputs: structuredClone(DEFAULT_INPUTS),
      activeWorkout: null,
      savedTimers: [],
      timerOverrides: {}
    };
    this.profiles.push(newProfile);
    this.activeProfileId = id;
    this.saveProfilesToStorage();
    return newProfile;
  }

  deleteProfile(profileId) {
    if (this.profiles.length <= 1) return false;
    this.profiles = this.profiles.filter(p => p.id !== profileId);
    if (!this.profiles.some(p => p.id === this.activeProfileId)) {
      this.activeProfileId = this.profiles[0].id;
    }
    this.saveProfilesToStorage();
    return true;
  }

  updateActiveProfile(patch) {
    const profile = this.getActiveProfile();
    Object.assign(profile, patch);
    this.saveProfilesToStorage();
    return profile;
  }

  toggleExerciseExclusion(exerciseId) {
    const profile = this.getActiveProfile();
    const set = new Set(profile.excludedExerciseIds || []);
    if (set.has(exerciseId)) {
      set.delete(exerciseId);
    } else {
      set.add(exerciseId);
    }
    profile.excludedExerciseIds = Array.from(set);
    this.saveProfilesToStorage();
    return profile.excludedExerciseIds;
  }

  setOptionsPerSlot(count) {
    const num = Math.min(3, Math.max(1, Number(count) || 1));
    const profile = this.getActiveProfile();
    profile.optionsPerSlot = num;
    this.saveProfilesToStorage();
    return num;
  }

  isSpokenExerciseNamesEnabled() {
    const profile = this.getActiveProfile();
    return profile?.spokenExerciseNames !== false;
  }

  setSpokenExerciseNames(enabled) {
    const val = Boolean(enabled);
    const profile = this.getActiveProfile();
    profile.spokenExerciseNames = val;
    this.saveProfilesToStorage();
    return val;
  }

  // ==========================================================================
  // Saved Custom Timers & Built-In Timer Overrides
  // ==========================================================================
  getSavedTimers() {
    const profile = this.getActiveProfile();
    if (!Array.isArray(profile.savedTimers)) {
      profile.savedTimers = [];
    }
    return profile.savedTimers;
  }

  getSavedTimerById(id) {
    if (!id) return null;
    return this.getSavedTimers().find(t => t.id === id) || null;
  }

  addSavedTimer({
    name,
    steps,
    hasCountdown = false,
    countdownDuration = 10,
    showInSettings = true
  }) {
    const cleanName = String(name || '').trim();
    if (!cleanName || !Array.isArray(steps) || steps.length === 0) return null;
    const profile = this.getActiveProfile();
    if (!Array.isArray(profile.savedTimers)) {
      profile.savedTimers = [];
    }
    const slug =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 24) || 'timer';
    const suffix =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().slice(0, 6)
        : Math.random().toString(36).slice(2, 8);
    const now = Date.now();
    const record = {
      id: `saved-${slug}-${now.toString(36)}-${suffix}`,
      name: cleanName,
      steps: steps.map(s => ({ ...s })),
      hasCountdown: Boolean(hasCountdown),
      countdownDuration: Math.max(1, Number(countdownDuration) || 10),
      showInSettings: showInSettings !== false,
      createdAt: now,
      updatedAt: now
    };
    profile.savedTimers.push(record);
    this.saveProfilesToStorage();
    return record;
  }

  updateSavedTimer(id, patch = {}) {
    const timer = this.getSavedTimerById(id);
    if (!timer) return null;
    if (patch.name !== undefined) {
      const cleanName = String(patch.name || '').trim();
      if (cleanName) timer.name = cleanName;
    }
    if (Array.isArray(patch.steps) && patch.steps.length > 0) {
      timer.steps = patch.steps.map(s => ({ ...s }));
    }
    if (patch.hasCountdown !== undefined) {
      timer.hasCountdown = Boolean(patch.hasCountdown);
    }
    if (patch.countdownDuration !== undefined) {
      timer.countdownDuration = Math.max(1, Number(patch.countdownDuration) || 10);
    }
    if (patch.showInSettings !== undefined) {
      timer.showInSettings = Boolean(patch.showInSettings);
    }
    timer.updatedAt = Date.now();
    this.saveProfilesToStorage();
    return timer;
  }

  deleteSavedTimer(id) {
    const profile = this.getActiveProfile();
    if (!Array.isArray(profile.savedTimers)) return false;
    const before = profile.savedTimers.length;
    profile.savedTimers = profile.savedTimers.filter(t => t.id !== id);
    if (profile.savedTimers.length === before) return false;
    this.saveProfilesToStorage();
    return true;
  }

  getTimerOverride(key) {
    if (!key) return null;
    const profile = this.getActiveProfile();
    if (!profile.timerOverrides || typeof profile.timerOverrides !== 'object') {
      return null;
    }
    return profile.timerOverrides[key] || null;
  }

  setTimerOverride(key, override) {
    if (!key || !override || typeof override !== 'object') return null;
    const profile = this.getActiveProfile();
    if (!profile.timerOverrides || typeof profile.timerOverrides !== 'object') {
      profile.timerOverrides = {};
    }
    profile.timerOverrides[key] = {
      ...structuredClone(override),
      updatedAt: Date.now()
    };
    this.saveProfilesToStorage();
    return profile.timerOverrides[key];
  }

  clearTimerOverride(key) {
    if (!key) return false;
    const profile = this.getActiveProfile();
    if (!profile.timerOverrides || !profile.timerOverrides[key]) return false;
    delete profile.timerOverrides[key];
    this.saveProfilesToStorage();
    return true;
  }
}
