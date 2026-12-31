import { DataService } from './services/dataService.js?v=36';
import {
  FOCUS_SNAP_STEPS,
  DEFAULT_FOCUS_WEIGHTS,
  DEFAULT_FOCUS_ENABLED,
  ALL_EQUIPMENT_TYPES,
  CUSTOM_EQUIPMENT_ITEMS,
  DEFAULT_CUSTOM_EQUIPMENT,
  normalizeCustomEquipment,
  normalizeEquipmentSelection,
  normalizeFocusWeights,
  deriveBodyCategoryFromFocus,
  resetFocusState,
  isDefaultFocusState,
  toggleFocusAreaState,
  computeFocusSliderPositions,
  updateFocusFromHandleDrag,
  pickAutoFillExercises,
  generateWorkout,
  generateWorkoutFromSelectedExercises,
  getTargetExerciseCount,
  filterEligibleExercises,
  filterExercisesByMuscleAndQuery,
  getActiveSlotExercise,
  swapExerciseInSlot,
  reorderRounds,
  reorderExerciseInRound,
  swapExercisesAcrossRounds,
  getValidReplacementCandidates,
  getWorkoutCheckMode,
  getWorkoutTotalTimeInfo,
  getConsolidatedWorkoutSubtitle,
  getRandomEntry,
  getPrimaryMuscle,
  getPrimaryBodyArea,
  createCustomWriteInExercise
} from './engine/workoutEngine.js?v=34';
import {
  analyzeMuscleLoad,
  applyBalancedRecommendation,
  SPECIFIC_MUSCLES
} from './engine/muscleLoadAnalyzer.js?v=34';
import {
  TIMER_COLORS,
  CUSTOM_TIMER_PRESETS,
  TIMER_SOUND_PROFILES,
  isTimedHiitWorkout,
  formatTimerClock,
  computeTimerRemainingAndTotal,
  getTimerBottomLabel,
  getDefaultExerciseTimerConfig,
  buildStockTimerSequence,
  buildCustomPresetTimerSequence,
  buildCalfStretchTimerSequence,
  refreshTimerStepLinks,
  reorderTimerStepsList,
  getTimerChipShortLabel,
  finalizeWithCountdown,
  getStepStartSoundType,
  shouldPlaySteadyTransitionPulse,
  formatExerciseNameForSpeech,
  estimateSpeechDurationMs,
  getTransitionPulseGainScale,
  buildStepSpeechPlan,
  isRemainingMsInDuckWindow,
  applySpeechPresenceGain,
  resolveSpeechPcmSamples,
  computeTimelineTargetScrollLeft
} from './engine/timerEngine.js?v=36';

const dataService = new DataService();

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MUSCLE_FILTER_PILLS = [
  { value: 'All', label: 'All' },
  { value: 'Upper Body', label: 'Upper Body' },
  { value: 'Core', label: 'Core' },
  { value: 'Legs', label: 'Legs' },
  { value: 'Legs and Core', label: 'Legs & Core' },
  { value: 'Upper Body and Core', label: 'Upper & Core' },
  { value: 'Chest', label: 'Chest' },
  { value: 'Back', label: 'Back' },
  { value: 'Shoulders', label: 'Shoulders' },
  { value: 'Biceps', label: 'Biceps' },
  { value: 'Triceps', label: 'Triceps' },
  { value: 'Abs', label: 'Abs' },
  { value: 'Glutes', label: 'Glutes' },
  { value: 'Quads', label: 'Quads' },
  { value: 'Hamstrings', label: 'Hamstrings' }
];

const EQUIPMENT_FILTER_PILLS = [
  { value: 'All', label: 'All Gear' },
  { value: 'Dumbbells', label: 'Dumbbells' },
  { value: 'Barbells', label: 'Barbells' },
  { value: 'Long Bands', label: 'Long Bands' },
  { value: 'Hip Bands', label: 'Hip Bands' },
  { value: 'TRX', label: 'TRX' },
  { value: 'Slam Ball', label: 'Slam Ball' },
  { value: 'Ab Wheel', label: 'Ab Wheel' },
  { value: 'Nothing', label: 'Bodyweight' }
];

// UI State for active modals
let currentSwapContext = null; // { roundIndex, slotIndex }
let currentSwapShowAll = false;
let currentSwapMuscleFilter = 'All';
let currentSwapEquipmentFilter = 'All';

let currentExclusionMuscleFilter = 'All';
let currentExclusionEquipmentFilter = 'All';

let currentSelectShowAll = false;
let currentSelectMuscleFilter = 'All';
let currentSelectEquipmentFilter = 'All';
let selectedCustomExerciseIds = [];
let targetCustomExerciseCount = 9;
let targetCustomWorkout = null;
const customWriteInRegistry = new Map();

let currentBalanceWarningId = null;
let currentAnalysis = null;

// Timer State
const timerState = {
  workoutTypeKey: null,
  mode: 'stock', // 'stock' | 'custom-preset' | 'calf-stretch' | 'saved'
  presetId: CUSTOM_TIMER_PRESETS[0].id,
  savedTimerId: null,
  savedTimerName: '',
  hasCountdown: true,
  saveMode: 'existing', // 'existing' | 'new'
  roundIndex: 0,
  slotIndex: null,
  includeAllRounds: false,
  countdownDuration: 10,
  exerciseConfigs: {}, // { [exerciseId]: { workDuration, workColor, restDuration, restColor, extraIntervals: [] } }
  customStepsOverride: null, // array of steps if manually edited in step editor
  steps: [],
  currentStepIndex: 0,
  remainingSeconds: 10,
  remainingMs: 10000,
  isRunning: false,
  intervalId: null,
  customizerOpen: false,
  soundLog: [],
  speechLog: [],
  speechRateCalibration: 1.0,
  activeStepSpeech: null,
  consecutiveDuckedPulses: 0,
  speechDuckUntilWallMs: 0,
  wakeLockActive: false,
  audioSessionType: null,
  speechPackLoaded: false,
  speechPackClipCount: 0,
  getAudioContextState: () => (sharedAudioCtx ? sharedAudioCtx.state : 'uncreated'),
  isMasterAudioPlaying: () => false,
  getMasterAudioState: () => ({
    playing: false,
    inSync: false,
    inDom: false,
    playsInline: false,
    sourceMode: 'none',
    hasMoreSegments: false,
    lastBuildLatencyMs: 0,
    muted: true,
    volume: 0,
    currentTime: 0,
    segmentDurationSec: 0,
    bakedSpeechCount: 0
  }),
  setPreferDataUriMode: () => {},
  getAudioEngineState: () => ({
    audioSessionType: timerState.audioSessionType,
    navigatorAudioSessionType:
      typeof navigator !== 'undefined' && navigator.audioSession
        ? navigator.audioSession.type
        : null,
    audioContextState: sharedAudioCtx ? sharedAudioCtx.state : 'uncreated',
    audioContextCurrentTime: sharedAudioCtx ? sharedAudioCtx.currentTime : 0,
    masterAudioPlaying: false,
    masterAudioInSync: false,
    cueBridgePlaying: false,
    htmlMediaElementsInDom:
      typeof document !== 'undefined' ? document.querySelectorAll('audio, video').length : 0,
    routeChangeCount: audioDiagnostics.routeChangeCount,
    contextRefreshCount: audioDiagnostics.contextRefreshCount,
    watchdogFallbackCount: audioDiagnostics.watchdogFallbackCount,
    webAudioSpeechCount: audioDiagnostics.webAudioSpeechCount,
    webAudioDingCount: audioDiagnostics.webAudioDingCount,
    fgResumeRetryCount: audioDiagnostics.fgResumeRetryCount,
    autoSuspendCount: audioDiagnostics.autoSuspendCount,
    needsGestureRebuild: Boolean(audioCtxNeedsGestureRebuild),
    activeSpeechPlaying: Boolean(activeSpeechBufferSource),
    activeOscillatorCount: activeOscillatorNodes.size,
    lifecycleEpoch: audioLifecycleEpoch
  }),
  simulateRouteChange: (opts = {}) => handleAudioRouteChange('simulated-route-change', opts),
  simulateDelayedResume: delayMs => {
    simulatedDelayedResumeMs = Math.max(0, Number(delayMs) || 0);
  }
};

let focusState = {
  weights: { ...DEFAULT_FOCUS_WEIGHTS },
  enabled: { ...DEFAULT_FOCUS_ENABLED }
};

let customEquipmentState = [...DEFAULT_CUSTOM_EQUIPMENT];

let isGeneratorSettingsCollapsed = false;

if (typeof window !== 'undefined') {
  window.__workoutTimerState = timerState;
}

// DOM Elements
const els = {
  settingsBtn: document.getElementById('settingsBtn'),
  excludedCountBadge: document.getElementById('excludedCountBadge'),

  inputsCard: document.getElementById('inputsCard'),
  generatorSettingsCollapsible: document.getElementById('generatorSettingsCollapsible'),
  toggleInputsCollapseBtn: document.getElementById('toggleInputsCollapseBtn'),

  workoutCategorySelect: document.getElementById('workoutCategorySelect'),
  equipmentSelect: document.getElementById('equipmentSelect'),
  workoutTypeSelect: document.getElementById('workoutTypeSelect'),

  customEquipmentSection: document.getElementById('customEquipmentSection'),
  customEquipmentGrid: document.getElementById('customEquipmentGrid'),
  customEquipAllBtn: document.getElementById('customEquipAllBtn'),
  customEquipClearBtn: document.getElementById('customEquipClearBtn'),

  focusSliderSection: document.getElementById('focusSliderSection'),
  resetFocusBtn: document.getElementById('resetFocusBtn'),
  focusLabelUpper: document.getElementById('focusLabelUpper'),
  focusLabelCore: document.getElementById('focusLabelCore'),
  focusLabelLower: document.getElementById('focusLabelLower'),
  focusPctUpper: document.getElementById('focusPctUpper'),
  focusPctCore: document.getElementById('focusPctCore'),
  focusPctLower: document.getElementById('focusPctLower'),
  focusBarTrack: document.getElementById('focusBarTrack'),
  focusSegUpper: document.getElementById('focusSegUpper'),
  focusSegCore: document.getElementById('focusSegCore'),
  focusSegLower: document.getElementById('focusSegLower'),
  focusHandlesLayer: document.getElementById('focusHandlesLayer'),

  generateWorkoutBtn: document.getElementById('generateWorkoutBtn'),
  selectExercisesBtn: document.getElementById('selectExercisesBtn'),

  workoutNameText: document.getElementById('workoutNameText'),
  workoutTitleBtn: document.getElementById('workoutTitleBtn'),
  workoutMetaSummary: document.getElementById('workoutMetaSummary'),
  workoutTimerBar: document.getElementById('workoutTimerBar'),
  openWorkoutTimerBtn: document.getElementById('openWorkoutTimerBtn'),
  workoutTimerBtnLabel: document.getElementById('workoutTimerBtnLabel'),
  openCustomTimerBtn: document.getElementById('openCustomTimerBtn'),
  roundsContainer: document.getElementById('roundsContainer'),

  modalBackdrop: document.getElementById('modalBackdrop'),
  exerciseModal: document.getElementById('exerciseModal'),
  workoutTypeModal: document.getElementById('workoutTypeModal'),
  swapModal: document.getElementById('swapModal'),
  balanceModal: document.getElementById('balanceModal'),
  settingsModal: document.getElementById('settingsModal'),
  selectExercisesModal: document.getElementById('selectExercisesModal'),
  timerModal: document.getElementById('timerModal'),
  toast: document.getElementById('toast')
};

async function bootstrap() {
  // Pre-configure OS Ambient audio mixing policy at startup so WebKit flushes AVAudioSessionCategoryAmbient
  // to UIProcess & GPUProcess long before any timer AudioContext is created or resumed (prevents click race).
  configureAmbientAudioSession();
  await dataService.init('./data/sheet-data.json?v=34', './data/enrichments.json?v=34');
  loadAndDecodeSpeechPack();
  populateWorkoutTypeSelect();
  populateCustomTimerPresetsSelect();
  syncUIFromActiveProfile();
  bindEvents();

  // Register offline Service Worker if supported (Safari & iOS Home Screen Shortcut; guarded for CriOS WKWebView)
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    const hadController = !!navigator.serviceWorker.controller;
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || refreshing || timerState.isRunning) return;
      refreshing = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('./sw.js?v=36', { updateViaCache: 'none' }).then(reg => {
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          reg.update().catch(() => {});
        }
      });
    }).catch(() => {});
  }
}

function populateWorkoutTypeSelect() {
  const select = els.workoutTypeSelect;
  select.innerHTML = `<option value="Random">Random</option>`;
  for (const wk of dataService.sheetData.workouts) {
    const opt = document.createElement('option');
    opt.value = wk.name;
    opt.textContent = wk.name;
    select.appendChild(opt);
  }
}

function populateCustomTimerPresetsSelect() {
  const select = document.getElementById('customTimerPresetSelect');
  if (!select) return;
  const savedTimers = dataService.getSavedTimers();
  const builtInOptions = CUSTOM_TIMER_PRESETS.map(
    p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} — ${escapeHtml(p.description)}</option>`
  ).join('');
  if (savedTimers.length > 0) {
    const savedOptions = savedTimers
      .map(t => {
        const totalSec = (t.steps || []).reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
        return `<option value="saved:${escapeHtml(t.id)}">${escapeHtml(t.name)} (${formatTimerClock(totalSec)})</option>`;
      })
      .join('');
    select.innerHTML = `<optgroup label="Saved Timers">${savedOptions}</optgroup><optgroup label="Built-In Presets">${builtInOptions}</optgroup>`;
  } else {
    select.innerHTML = builtInOptions;
  }
}

function formatAreaUiName(area) {
  return area === 'Legs' ? 'Lower Body' : area;
}

function formatFocusPercentLabel(val) {
  return `${Math.round((val || 0) * 100)}%`;
}

function renderFocusSliderUI(activeDragHandleIndex = null) {
  if (!els.focusSliderSection) return;
  const { handles, weights, enabled } = computeFocusSliderPositions(
    focusState.weights,
    focusState.enabled
  );
  focusState = { weights: { ...weights }, enabled: { ...enabled } };

  const labelSpecs = [
    { area: 'Upper Body', btn: els.focusLabelUpper, pct: els.focusPctUpper, seg: els.focusSegUpper },
    { area: 'Core', btn: els.focusLabelCore, pct: els.focusPctCore, seg: els.focusSegCore },
    { area: 'Legs', btn: els.focusLabelLower, pct: els.focusPctLower, seg: els.focusSegLower }
  ];

  labelSpecs.forEach(({ area, btn, pct, seg }) => {
    const isEnabled = !!enabled[area];
    const wPct = isEnabled ? Math.max(0, Math.min(100, (weights[area] || 0) * 100)) : 0;
    if (btn) {
      btn.classList.toggle('is-deselected', !isEnabled);
      btn.setAttribute('aria-pressed', String(isEnabled));
    }
    if (pct) {
      pct.textContent = formatFocusPercentLabel(weights[area]);
    }
    if (seg) {
      seg.hidden = !isEnabled;
      seg.style.width = `${wPct.toFixed(4)}%`;
    }
  });

  if (els.focusHandlesLayer) {
    const existingThumbs = Array.from(
      els.focusHandlesLayer.querySelectorAll('.focus-slider-thumb')
    );
    if (existingThumbs.length !== handles.length) {
      els.focusHandlesLayer.innerHTML = handles
        .map(h => {
          const pctNow = Math.round(h.position * 100);
          const leftLabel = formatAreaUiName(h.leftArea);
          const rightLabel = formatAreaUiName(h.rightArea);
          return `<button
            type="button"
            class="focus-slider-thumb ${activeDragHandleIndex === h.index ? 'is-active' : ''}"
            role="slider"
            data-handle-index="${h.index}"
            aria-label="Adjust focus split between ${leftLabel} and ${rightLabel}"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow="${pctNow}"
            style="left: ${(h.position * 100).toFixed(4)}%;"
          ></button>`;
        })
        .join('');
    } else {
      handles.forEach((h, idx) => {
        const thumb = existingThumbs[idx];
        const pctNow = Math.round(h.position * 100);
        const leftLabel = formatAreaUiName(h.leftArea);
        const rightLabel = formatAreaUiName(h.rightArea);
        thumb.dataset.handleIndex = String(h.index);
        thumb.style.left = `${(h.position * 100).toFixed(4)}%`;
        thumb.setAttribute('aria-valuenow', String(pctNow));
        thumb.setAttribute(
          'aria-label',
          `Adjust focus split between ${leftLabel} and ${rightLabel}`
        );
        thumb.classList.toggle('is-active', activeDragHandleIndex === h.index);
      });
    }
  }
  if (els.resetFocusBtn) {
    const atDefault = isDefaultFocusState(weights, enabled);
    els.resetFocusBtn.classList.toggle('is-default', atDefault);
  }
}

function renderCustomEquipmentUI() {
  if (!els.customEquipmentSection || !els.customEquipmentGrid) return;
  const isCustomMode = els.equipmentSelect?.value === 'Custom';
  els.customEquipmentSection.hidden = !isCustomMode;

  const checkedSet = new Set(customEquipmentState);
  els.customEquipmentGrid.innerHTML = CUSTOM_EQUIPMENT_ITEMS.map(item => {
    const isChecked = checkedSet.has(item.id);
    const titleAttr = item.hint ? ` title="${item.hint}"` : '';
    return `<button
      type="button"
      class="custom-equip-chip ${isChecked ? 'is-checked' : ''}"
      data-custom-equip="${item.id}"
      role="checkbox"
      aria-checked="${isChecked}"${titleAttr}
    ><span class="custom-equip-check" aria-hidden="true">✓</span><span class="custom-equip-label">${item.label}</span></button>`;
  }).join('');
}

function updateExcludedCountBadge() {
  const profile = dataService.getActiveProfile();
  const excludedCount = (profile.excludedExerciseIds || []).length;
  if (excludedCount > 0) {
    els.excludedCountBadge.textContent = `${excludedCount} Excluded`;
    els.excludedCountBadge.hidden = false;
  } else {
    els.excludedCountBadge.hidden = true;
  }
}

function syncUIFromActiveProfile() {
  const profile = dataService.getActiveProfile();
  updateExcludedCountBadge();

  // Inputs
  const inputs = profile.inputs || {};
  const normEquip = normalizeEquipmentSelection(inputs);
  els.workoutCategorySelect.value = inputs.workoutCategory || 'HIIT';
  els.equipmentSelect.value = normEquip.equipment;
  customEquipmentState = [...normEquip.customEquipment];
  els.workoutTypeSelect.value = inputs.workoutType || 'Timed Trios (40/20)';
  renderCustomEquipmentUI();

  const normFocus = normalizeFocusWeights(inputs);
  focusState = {
    weights: { ...normFocus.weights },
    enabled: { ...normFocus.enabled }
  };
  renderFocusSliderUI();

  // Ensure an active workout exists
  if (!profile.activeWorkout) {
    handleGenerateWorkout(false);
  } else {
    rehydrateActiveWorkout(profile.activeWorkout);
    const wkId = profile.activeWorkout.workout?.id || 'timed-trios-40-20';
    if (timerState.workoutTypeKey !== wkId) {
      resetTimerForWorkoutType(wkId);
    } else {
      rebuildTimerSteps(false);
    }
    renderActiveWorkout();
  }
}

function rehydrateActiveWorkout(workoutState) {
  if (!workoutState || !workoutState.rounds) return;
  const exMap = new Map(dataService.sheetData.exercises.map(e => [e.id, e]));
  const wkMap = new Map(dataService.sheetData.workouts.map(w => [w.id, w]));
  if (workoutState.workout?.id && wkMap.has(workoutState.workout.id)) {
    workoutState.workout = wkMap.get(workoutState.workout.id);
  }
  if (workoutState.inputs && !workoutState.inputs.focusWeights) {
    const norm = normalizeFocusWeights(workoutState.inputs);
    workoutState.inputs.focusWeights = { ...norm.weights };
    workoutState.inputs.focusEnabled = { ...norm.enabled };
  }
  if (workoutState.inputs) {
    const normEq = normalizeEquipmentSelection(workoutState.inputs);
    workoutState.inputs.equipment = normEq.equipment;
    workoutState.inputs.customEquipment = [...normEq.customEquipment];
  }
  if (!Array.isArray(workoutState.dismissedWarnings)) {
    workoutState.dismissedWarnings = [];
  }
  const checkMode = getWorkoutCheckMode(workoutState.workout);
  workoutState.rounds.forEach(r => {
    if (typeof r.completed !== 'boolean') r.completed = false;
    r.slots.forEach(s => {
      s.options = s.options.map(o => exMap.get(o.id) || o);
      s.optionChosen = !!s.optionChosen;
      s.selectedOptionIndex = s.selectedOptionIndex || 0;
      if (checkMode.mode === 'exercise-sets') {
        if (!Array.isArray(s.completedSets) || s.completedSets.length !== checkMode.count) {
          s.completedSets = Array.from({ length: checkMode.count }, () => !!s.completed);
        }
      } else {
        s.completedSets = [];
      }
    });
  });
}

function getSelectedInputs() {
  const profile = dataService.getActiveProfile();
  const bodyCategory = deriveBodyCategoryFromFocus(focusState.weights, focusState.enabled);
  const normEquip = normalizeEquipmentSelection({
    equipment: els.equipmentSelect.value,
    customEquipment: customEquipmentState
  });
  return {
    workoutCategory: els.workoutCategorySelect.value,
    bodyCategory,
    focusWeights: { ...focusState.weights },
    focusEnabled: { ...focusState.enabled },
    equipment: normEquip.equipment,
    customEquipment: [...normEquip.customEquipment],
    workoutType: els.workoutTypeSelect.value,
    excludedExerciseIds: profile.excludedExerciseIds || [],
    optionsPerSlot: profile.optionsPerSlot || 1
  };
}

function updateSelectExercisesButtonLabel() {
  if (!els.selectExercisesBtn) return;
  const profile = dataService.getActiveProfile();
  const target = getTargetExerciseCount(
    dataService.sheetData,
    getSelectedInputs(),
    profile.activeWorkout?.workout
  );
  targetCustomWorkout = target.workout;
  targetCustomExerciseCount = target.count;
  els.selectExercisesBtn.textContent = `Select ${target.count} Exercises`;
}

function setGeneratorSettingsCollapsed(collapsed) {
  isGeneratorSettingsCollapsed = !!collapsed;
  if (els.inputsCard) {
    els.inputsCard.classList.toggle('is-collapsed', isGeneratorSettingsCollapsed);
  }
  if (els.generatorSettingsCollapsible) {
    els.generatorSettingsCollapsible.hidden = isGeneratorSettingsCollapsed;
  }
  if (els.toggleInputsCollapseBtn) {
    els.toggleInputsCollapseBtn.setAttribute(
      'aria-expanded',
      String(!isGeneratorSettingsCollapsed)
    );
    const label = isGeneratorSettingsCollapsed
      ? 'Expand workout generator settings'
      : 'Collapse workout generator settings';
    els.toggleInputsCollapseBtn.setAttribute('aria-label', label);
    els.toggleInputsCollapseBtn.title = label;
  }
}

function handleGenerateWorkout(showFeedback = true) {
  const prevWorkoutId = dataService.getActiveProfile().activeWorkout?.workout?.id || null;
  const inputs = getSelectedInputs();
  const workoutState = generateWorkout(dataService.sheetData, inputs);

  // Sync Workout Category select if manual Workout Type updated effective category
  if (inputs.workoutType !== 'Random' && workoutState.inputs.effectiveWorkoutCategory) {
    els.workoutCategorySelect.value = workoutState.inputs.effectiveWorkoutCategory;
    inputs.workoutCategory = workoutState.inputs.effectiveWorkoutCategory;
  }

  dataService.updateActiveProfile({
    inputs: {
      workoutCategory: inputs.workoutCategory,
      bodyCategory: inputs.bodyCategory,
      focusWeights: { ...inputs.focusWeights },
      focusEnabled: { ...inputs.focusEnabled },
      equipment: inputs.equipment,
      customEquipment: [...inputs.customEquipment],
      workoutType: inputs.workoutType
    },
    activeWorkout: workoutState
  });

  const newWorkoutId = workoutState.workout?.id || null;
  if (newWorkoutId !== prevWorkoutId || timerState.workoutTypeKey !== newWorkoutId) {
    resetTimerForWorkoutType(newWorkoutId);
  } else {
    timerState.customStepsOverride = null;
    rebuildTimerSteps(true);
  }

  renderActiveWorkout();
  if (showFeedback) {
    showToast('Workout generated');
  }
}

function formatCompactEquipment(equip) {
  if (!equip || equip === 'Any' || equip === 'All') return '';
  if (equip === 'Nothing') return 'Bodyweight';
  if (equip === 'Band or Weights') return 'Bands/Weights';
  return equip;
}

function renderActiveWorkout() {
  const profile = dataService.getActiveProfile();
  const wkState = profile.activeWorkout;
  if (!wkState) return;

  updateSelectExercisesButtonLabel();

  // Run Muscle Load Analyzer (combines multi-muscle overloads per round into 1 line & respects dismissedWarnings)
  currentAnalysis = analyzeMuscleLoad(
    wkState,
    dataService.sheetData,
    profile.excludedExerciseIds || []
  );

  // 1. Consolidated Workout Header (Hyperlink + Single Consolidated Subtitle)
  const cleanWorkoutTypeName =
    wkState.workout?.name || wkState.workoutName.replace(/^WORKOUT:\s*/i, '');
  els.workoutNameText.textContent = cleanWorkoutTypeName;
  els.workoutMetaSummary.textContent = getConsolidatedWorkoutSubtitle(wkState);

  // Update Workout Timer Bar
  updateWorkoutTimerBarUI(wkState);

  const checkMode = getWorkoutCheckMode(wkState.workout);
  const showTimedHiitControls = isTimedHiitWorkout(wkState.workout);

  // 2. Render Compact Rounds & Exercise Slots
  els.roundsContainer.innerHTML = '';

  wkState.rounds.forEach((round, roundIndex) => {
    const roundCard = document.createElement('div');
    roundCard.className = `round-card ${round.completed ? 'round-completed' : ''}`;
    roundCard.dataset.roundIndex = String(roundIndex);
    if (wkState.rounds.length > 1) {
      roundCard.draggable = true;
    }

    const roundWarnings = currentAnalysis.warnings.filter(w => w.roundIndex === roundIndex);

    // Combined 1-line warning banner per round (with Swap, More, and Dismiss)
    let warningsHtml = '';
    if (roundWarnings.length > 0) {
      warningsHtml = roundWarnings
        .map(
          w => `
        <div class="overload-banner" data-warning-id="${w.id}">
          <span class="overload-banner-text">
            <strong>${w.muscle} overload</strong> (${w.contributingExercises.join(', ')})
          </span>
          <span class="overload-banner-actions">
            <button class="balance-now-btn" data-action="auto-balance" data-warning-id="${w.id}" type="button">
              Swap: ${w.recommendations[0].exercise.name}
            </button>
            <button class="balance-options-btn" data-action="open-balance-modal" data-warning-id="${w.id}" type="button">
              More (${w.recommendations.length})
            </button>
            <button class="dismiss-warning-btn" data-action="dismiss-warning" data-warning-id="${w.id}" type="button" title="Dismiss overload warning" aria-label="Dismiss overload warning">
              Dismiss
            </button>
          </span>
        </div>`
        )
        .join('');
    }

    const slotsHtml = round.slots
      .map((slot, slotIndex) => {
        const activeEx = getActiveSlotExercise(slot);
        if (!activeEx) return '';

        const priMuscles = SPECIFIC_MUSCLES.filter(m => activeEx.muscles?.[m] === 'Pri');
        const equipLabel = formatCompactEquipment(activeEx.equipment);
        const inlineMetaParts = [...priMuscles];
        if (equipLabel) inlineMetaParts.push(equipLabel);
        if (activeEx.isCustomWriteIn && inlineMetaParts.length === 0) {
          inlineMetaParts.push('Write-In');
        }
        const inlineMeta = inlineMetaParts.join(' · ');

        // Multi-option tabs if slot has 2 or 3 options and user hasn't chosen one yet
        let multiTabsHtml = '';
        if (slot.options.length > 1 && !slot.optionChosen) {
          multiTabsHtml = `
            <div class="multi-option-tabs" role="tablist" aria-label="Exercise slot options">
              ${slot.options
                .map(
                  (optEx, optIdx) => `
                <button
                  type="button"
                  class="multi-opt-pill ${optIdx === (slot.selectedOptionIndex || 0) ? 'active' : ''}"
                  data-action="select-slot-option"
                  data-round-index="${roundIndex}"
                  data-slot-index="${slotIndex}"
                  data-option-index="${optIdx}"
                >
                  ${optIdx + 1}. ${optEx.name}
                </button>`
                )
                .join('')}
            </div>
          `;
        }

        // Format-aware per-set checkboxes next to exercise (only when checkMode.mode === 'exercise-sets')
        let checkboxesHtml = '';
        let isSlotAllDone = !!slot.completed;
        if (checkMode.mode === 'exercise-sets') {
          const setsArr = Array.isArray(slot.completedSets) && slot.completedSets.length === checkMode.count
            ? slot.completedSets
            : Array.from({ length: checkMode.count }, () => false);
          isSlotAllDone = setsArr.length > 0 && setsArr.every(Boolean);

          checkboxesHtml = `
            <div class="set-checkboxes" role="group" aria-label="Sets for ${activeEx.name}">
              ${setsArr
                .map(
                  (done, setIdx) => `
                <button
                  type="button"
                  class="set-check-box ${done ? 'checked' : ''}"
                  data-action="toggle-set"
                  data-round-index="${roundIndex}"
                  data-slot-index="${slotIndex}"
                  data-set-index="${setIdx}"
                  title="Set ${setIdx + 1}"
                  aria-label="Mark ${activeEx.name} set ${setIdx + 1} complete"
                >${done ? '✓' : ''}</button>`
                )
                .join('')}
            </div>
          `;
        }

        return `
          <div class="exercise-slot ${isSlotAllDone ? 'completed' : ''}" draggable="true" data-round-index="${roundIndex}" data-slot-index="${slotIndex}">
            ${multiTabsHtml}
            <div class="slot-main-row">
              <div class="slot-left">
                <span
                  class="drag-handle slot-drag-handle"
                  data-drag-handle="slot"
                  data-round-index="${roundIndex}"
                  data-slot-index="${slotIndex}"
                  title="Drag to reorder or swap exercise"
                  aria-label="Drag ${activeEx.name}"
                >⠿</span>
                ${checkboxesHtml}
                <button
                  type="button"
                  class="exercise-name-btn"
                  data-action="open-exercise-modal"
                  data-exercise-id="${activeEx.id}"
                  data-round-index="${roundIndex}"
                  data-slot-index="${slotIndex}"
                >
                  <span class="exercise-title-text">${activeEx.name}</span>
                  <span class="exercise-inline-meta">${inlineMeta}</span>
                </button>
              </div>

              <div class="slot-actions">
                <button
                  type="button"
                  class="swap-trigger-btn"
                  data-action="open-swap-modal"
                  data-round-index="${roundIndex}"
                  data-slot-index="${slotIndex}"
                  title="Swap exercise"
                  aria-label="Swap ${activeEx.name}"
                >⇄</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    // Round header checkbox only when checkMode.mode === 'round' (e.g. 8x8 Duos)
    const roundCheckHtml =
      checkMode.mode === 'round'
        ? `<button
            type="button"
            class="round-check-box ${round.completed ? 'checked' : ''}"
            data-action="toggle-round-complete"
            data-round-index="${roundIndex}"
            aria-label="Mark Round ${round.roundNumber} complete"
          >${round.completed ? '✓' : ''}</button>`
        : '';

    const roundDragHandleHtml =
      wkState.rounds.length > 1
        ? `<span
            class="drag-handle round-drag-handle"
            data-drag-handle="round"
            data-round-index="${roundIndex}"
            title="Drag to reorder Round ${round.roundNumber}"
            aria-label="Drag Round ${round.roundNumber}"
          >⠿</span>`
        : '';

    const roundTimerBtnHtml = showTimedHiitControls
      ? `<button
          type="button"
          class="round-timer-btn"
          data-action="open-round-timer"
          data-round-index="${roundIndex}"
          aria-label="Open Round ${round.roundNumber} timer"
        >⏱ Timer</button>`
      : '';

    const showRoundHeader =
      wkState.rounds.length > 1 || checkMode.mode === 'round' || showTimedHiitControls;

    roundCard.innerHTML = `
      ${
        showRoundHeader
          ? `<div class="round-header">
              <div class="round-header-left">
                ${roundDragHandleHtml}
                ${roundCheckHtml}
                <span class="round-title">Round ${round.roundNumber}</span>
              </div>
              <div class="round-header-right">
                ${roundTimerBtnHtml}
              </div>
            </div>`
          : ''
      }
      ${warningsHtml}
      <div class="slots-list">
        ${slotsHtml}
      </div>
    `;

    els.roundsContainer.appendChild(roundCard);
  });
}

// ============================================================================
// Muscle Filter Pill Bar Helper
// ============================================================================
function renderMuscleFilterPills(containerEl, activeValue, onSelect) {
  if (!containerEl) return;
  containerEl.innerHTML = MUSCLE_FILTER_PILLS.map(
    pill => `
      <button
        type="button"
        class="muscle-filter-pill ${pill.value === activeValue ? 'active' : ''}"
        data-muscle-filter="${pill.value}"
      >${pill.label}</button>`
  ).join('');

  containerEl.onclick = e => {
    const btn = e.target.closest('[data-muscle-filter]');
    if (!btn) return;
    const val = btn.getAttribute('data-muscle-filter');
    onSelect(val);
  };
}

function renderEquipmentFilterPills(containerEl, activeValue, onSelect) {
  if (!containerEl) return;
  containerEl.innerHTML = EQUIPMENT_FILTER_PILLS.map(
    pill => `
      <button
        type="button"
        class="muscle-filter-pill equipment-filter-pill ${pill.value === activeValue ? 'active' : ''}"
        data-equipment-filter="${pill.value}"
      >${pill.label}</button>`
  ).join('');

  containerEl.onclick = e => {
    const btn = e.target.closest('[data-equipment-filter]');
    if (!btn) return;
    const val = btn.getAttribute('data-equipment-filter');
    onSelect(val);
  };
}

// ============================================================================
// HIIT & Custom Timer Controller
// ============================================================================
function stopTimerLoop({ allowCompletionTail = false } = {}) {
  if (!allowCompletionTail) {
    audioLifecycleEpoch += 1;
  }
  clearPendingAudioRecoveryTimers();
  if (timerState.intervalId) {
    clearInterval(timerState.intervalId);
    timerState.intervalId = null;
  }
  timerState.isRunning = false;
  lastTimerLoopTickWallMs = 0;
  lastExpectedRemainingMs = null;
  cancelTimerSpeech();
  if (!allowCompletionTail) {
    cancelActiveWebAudioDings();
  }
  stopTimerSessionKeepAlive({ allowCompletionTail });
}

function resetTimerForWorkoutType(workoutTypeKey, { ignoreSavedOverride = false } = {}) {
  stopTimerLoop();
  timerState.workoutTypeKey = workoutTypeKey;
  timerState.mode = 'stock';
  timerState.presetId = CUSTOM_TIMER_PRESETS[0].id;
  timerState.savedTimerId = null;
  timerState.savedTimerName = '';
  timerState.hasCountdown = true;
  timerState.saveMode = 'existing';
  timerState.roundIndex = 0;
  timerState.slotIndex = null;
  timerState.includeAllRounds = false;
  timerState.countdownDuration = 10;
  timerState.exerciseConfigs = {};
  timerState.customStepsOverride = null;
  timerState.customizerOpen = false;

  if (!ignoreSavedOverride && workoutTypeKey) {
    const override = dataService.getTimerOverride(workoutTypeKey);
    if (override) {
      timerState.countdownDuration = Math.max(1, Number(override.countdownDuration) || 10);
      timerState.hasCountdown = override.hasCountdown !== false;
      timerState.exerciseConfigs =
        override.exerciseConfigs && typeof override.exerciseConfigs === 'object'
          ? structuredClone(override.exerciseConfigs)
          : {};
      timerState.customStepsOverride =
        Array.isArray(override.steps) && override.steps.length > 0
          ? override.steps.map(s => ({ ...s }))
          : null;
    }
  }
  rebuildTimerSteps(true);
}

function rebuildTimerSteps(resetCursor = true) {
  const wkState = dataService.getActiveProfile().activeWorkout;
  const isStandalone = timerState.mode === 'calf-stretch' || timerState.mode === 'saved';
  if (!wkState && !isStandalone) return;

  if (timerState.customStepsOverride && timerState.customStepsOverride.length > 0) {
    if (!timerState.hasCountdown) {
      timerState.steps = refreshTimerStepLinks(timerState.customStepsOverride);
    } else {
      const cdOverride = timerState.customStepsOverride.find(s => s.type === 'countdown');
      timerState.steps = finalizeWithCountdown(
        timerState.customStepsOverride.filter(s => s.type !== 'countdown'),
        timerState.countdownDuration,
        cdOverride?.customLabel || null
      );
    }
  } else if (timerState.mode === 'calf-stretch') {
    const override = dataService.getTimerOverride('calf-stretch-timer');
    if (override && Array.isArray(override.steps) && override.steps.length > 0) {
      timerState.hasCountdown = Boolean(override.hasCountdown);
      timerState.countdownDuration = Math.max(1, Number(override.countdownDuration) || 10);
      timerState.steps = refreshTimerStepLinks(override.steps);
    } else {
      timerState.steps = buildCalfStretchTimerSequence();
    }
  } else if (timerState.mode === 'saved') {
    const saved = dataService.getSavedTimerById(timerState.savedTimerId);
    if (saved && Array.isArray(saved.steps) && saved.steps.length > 0) {
      timerState.hasCountdown = Boolean(saved.hasCountdown);
      timerState.countdownDuration = Math.max(1, Number(saved.countdownDuration) || 10);
      timerState.steps = refreshTimerStepLinks(saved.steps);
    } else {
      timerState.steps = [];
    }
  } else if (timerState.mode === 'custom-preset') {
    timerState.steps = buildCustomPresetTimerSequence(timerState.presetId, wkState, {
      roundIndex: timerState.roundIndex,
      includeAllRounds: timerState.includeAllRounds,
      countdownDuration: timerState.countdownDuration,
      exerciseConfigs: timerState.exerciseConfigs
    });
  } else {
    timerState.steps = buildStockTimerSequence(wkState, {
      roundIndex: timerState.roundIndex,
      slotIndex: timerState.slotIndex,
      includeAllRounds: timerState.includeAllRounds,
      exerciseConfigs: timerState.exerciseConfigs,
      countdownDuration: timerState.countdownDuration
    });
  }

  if (resetCursor || timerState.currentStepIndex >= timerState.steps.length) {
    timerState.currentStepIndex = 0;
    const initDur = timerState.steps[0]?.duration || timerState.countdownDuration || 10;
    timerState.remainingSeconds = initDur;
    timerState.remainingMs = initDur * 1000;
    resetActiveStepSpeechState();
  } else if (!timerState.isRunning) {
    resetActiveStepSpeechState();
  }
}

function updateWorkoutTimerBarUI(wkState) {
  if (!els.workoutTimerBar || !wkState) return;
  const wk = wkState.workout;
  const isHiit = isTimedHiitWorkout(wk);

  // Do not show any timer bar for untimed Strength workouts
  if (!isHiit) {
    els.workoutTimerBar.hidden = true;
    return;
  }

  els.workoutTimerBar.hidden = false;

  const isStandaloneEasterEgg =
    timerState.mode === 'calf-stretch' || timerState.mode === 'saved';

  // Always rebuild steps if empty or out of sync with active exercises (unless in standalone Calf Stretch mode)
  if (!isStandaloneEasterEgg) {
    if (!timerState.steps || timerState.steps.length === 0) {
      rebuildTimerSteps(true);
    } else if (!timerState.isRunning && !timerState.customStepsOverride) {
      rebuildTimerSteps(false);
    }
  }

  // Top workout timer button always reflects the full workout sequence
  const fullWorkoutSteps = isStandaloneEasterEgg
    ? buildStockTimerSequence(wkState, {
        roundIndex: 0,
        slotIndex: null,
        includeAllRounds: true,
        exerciseConfigs: {},
        countdownDuration: 10
      })
    : timerState.customStepsOverride
    ? timerState.steps
    : timerState.mode === 'custom-preset'
    ? buildCustomPresetTimerSequence(timerState.presetId, wkState, {
        roundIndex: 0,
        includeAllRounds: true,
        countdownDuration: timerState.countdownDuration,
        exerciseConfigs: timerState.exerciseConfigs
      })
    : buildStockTimerSequence(wkState, {
        roundIndex: 0,
        slotIndex: null,
        includeAllRounds: true,
        exerciseConfigs: timerState.exerciseConfigs,
        countdownDuration: timerState.countdownDuration
      });

  const workSteps = fullWorkoutSteps.filter(s => s.type === 'work');
  const firstWork = workSteps[0];
  const firstTransition = fullWorkoutSteps.find(s => s.type === 'transition');
  const firstRest = fullWorkoutSteps.find(s => s.type === 'rest');
  const cdSec = fullWorkoutSteps[0]?.duration || 10;

  // Keep top-level workout total time in sync if user customized HIIT intervals or presets
  if (!isStandaloneEasterEgg && els.workoutMetaSummary) {
    const hasCustomTimerConfig =
      Boolean(timerState.customStepsOverride) ||
      timerState.mode === 'custom-preset' ||
      Object.keys(timerState.exerciseConfigs || {}).length > 0;
    if (hasCustomTimerConfig) {
      const customTotalSeconds = fullWorkoutSteps
        .filter(s => s.type !== 'countdown')
        .reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
      els.workoutMetaSummary.textContent = getConsolidatedWorkoutSubtitle(wkState, {
        customTotalSeconds
      });
    } else {
      els.workoutMetaSummary.textContent = getConsolidatedWorkoutSubtitle(wkState);
    }
  }

  els.openWorkoutTimerBtn.hidden = false;
  if (firstWork && firstTransition && firstRest) {
    els.workoutTimerBtnLabel.textContent = `Timer (${cdSec}s Yellow · ${workSteps.length}× ${firstWork.duration}s / ${firstTransition.duration}s trans / ${firstRest.duration}s rest)`;
  } else if (firstWork && firstRest) {
    els.workoutTimerBtnLabel.textContent = `Timer (${cdSec}s Yellow · ${workSteps.length}× ${firstWork.duration}s/${firstRest.duration}s)`;
  } else if (firstWork) {
    els.workoutTimerBtnLabel.textContent = `Timer (${cdSec}s Yellow · ${workSteps.length}× ${firstWork.duration}s)`;
  } else {
    els.workoutTimerBtnLabel.textContent = 'Start HIIT Timer';
  }
}

let lastRenderedTimelineSignature = '';
let lastRenderedTimelineActiveIdx = -1;

function syncTimelineScrollToActiveStep(timeline, activeIdx) {
  if (!timeline) return;
  const chips = timeline.querySelectorAll('.timer-seq-chip');
  const activeChip = chips[activeIdx];
  if (!activeChip) return;

  const applyScroll = () => {
    if (!timeline.isConnected || timeline.clientWidth <= 0) return false;
    const firstChip = chips[0];
    const leadingInset = firstChip ? firstChip.offsetLeft : 0;
    const targetLeft = computeTimelineTargetScrollLeft({
      chipOffsetLeft: activeChip.offsetLeft,
      leadingInset,
      scrollWidth: timeline.scrollWidth,
      clientWidth: timeline.clientWidth
    });
    if (Math.abs(timeline.scrollLeft - targetLeft) >= 0.5) {
      timeline.scrollLeft = targetLeft;
    }
    return true;
  };

  if (!applyScroll() && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      applyScroll();
    });
  }
}

function openTimerModal({
  roundIndex = 0,
  slotIndex = null,
  includeAllRounds = false,
  openCustomizer = false
} = {}) {
  const wkState = dataService.getActiveProfile().activeWorkout;
  if (!wkState) return;

  const wkId = wkState.workout?.id || 'timed-duos-40-20';
  if (timerState.workoutTypeKey !== wkId) {
    resetTimerForWorkoutType(wkId);
  }

  const scopeChanged =
    timerState.roundIndex !== roundIndex ||
    timerState.slotIndex !== slotIndex ||
    timerState.includeAllRounds !== includeAllRounds;

  timerState.roundIndex = roundIndex;
  timerState.slotIndex = slotIndex;
  timerState.includeAllRounds = includeAllRounds;

  if (scopeChanged || timerState.steps.length === 0 || !timerState.isRunning) {
    stopTimerLoop();
    rebuildTimerSteps(true);
  }

  timerState.customizerOpen = !!openCustomizer;
  configureAmbientAudioSession();
  els.timerModal.hidden = false;
  renderTimerModal({ forceTimelineScroll: true });
}

function openCalfStretchTimer() {
  closeAllModals();
  stopTimerLoop();
  timerState.workoutTypeKey = 'calf-stretch-timer';
  timerState.mode = 'calf-stretch';
  timerState.savedTimerId = null;
  timerState.savedTimerName = '';
  timerState.hasCountdown = false;
  timerState.saveMode = 'existing';
  timerState.roundIndex = 0;
  timerState.slotIndex = null;
  timerState.includeAllRounds = true;
  timerState.countdownDuration = 10;
  timerState.exerciseConfigs = {};
  timerState.customStepsOverride = null;
  timerState.customizerOpen = false;
  const override = dataService.getTimerOverride('calf-stretch-timer');
  if (override && Array.isArray(override.steps) && override.steps.length > 0) {
    timerState.hasCountdown = Boolean(override.hasCountdown);
    timerState.countdownDuration = Math.max(1, Number(override.countdownDuration) || 10);
    timerState.customStepsOverride = override.steps.map(s => ({ ...s }));
  }
  rebuildTimerSteps(true);
  configureAmbientAudioSession();
  els.timerModal.hidden = false;
  renderTimerModal({ forceTimelineScroll: true });
}

function openSavedTimer(savedTimerId, { openCustomizer = false } = {}) {
  const saved = dataService.getSavedTimerById(savedTimerId);
  if (!saved) return;
  closeAllModals();
  stopTimerLoop();
  timerState.workoutTypeKey = `saved-timer:${saved.id}`;
  timerState.mode = 'saved';
  timerState.savedTimerId = saved.id;
  timerState.savedTimerName = saved.name;
  timerState.hasCountdown = Boolean(saved.hasCountdown);
  timerState.saveMode = 'existing';
  timerState.roundIndex = 0;
  timerState.slotIndex = null;
  timerState.includeAllRounds = true;
  timerState.countdownDuration = Math.max(1, Number(saved.countdownDuration) || 10);
  timerState.exerciseConfigs = {};
  timerState.customStepsOverride = Array.isArray(saved.steps)
    ? saved.steps.map(s => ({ ...s }))
    : [];
  timerState.customizerOpen = Boolean(openCustomizer);
  rebuildTimerSteps(true);
  configureAmbientAudioSession();
  els.timerModal.hidden = false;
  renderTimerModal({ forceTimelineScroll: true });
}

function closeTimerModal() {
  stopTimerLoop();
  els.timerModal.hidden = true;
}

function renderTimerModal({ forceTimelineScroll = false } = {}) {
  const wkState = dataService.getActiveProfile().activeWorkout;
  const isCalfStretch = timerState.mode === 'calf-stretch';
  const isSavedTimer = timerState.mode === 'saved';
  if (!wkState && !isCalfStretch && !isSavedTimer) return;

  if (isCalfStretch) {
    const totalSec = (timerState.steps || []).reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
    const hasOverride = Boolean(dataService.getTimerOverride('calf-stretch-timer'));
    document.getElementById('timerModalEyebrow').textContent = `EASTER EGG · ${formatTimerClock(totalSec)} MOBILITY${hasOverride ? ' · CUSTOM' : ''}`;
    document.getElementById('timerModalTitle').textContent = 'Calf Stretch Timer';
  } else if (isSavedTimer) {
    const totalSec = (timerState.steps || []).reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
    const saved = dataService.getSavedTimerById(timerState.savedTimerId);
    document.getElementById('timerModalEyebrow').textContent = `SAVED TIMER · ${formatTimerClock(totalSec)}`;
    document.getElementById('timerModalTitle').textContent =
      saved?.name || timerState.savedTimerName || 'Saved Timer';
  } else {
    const wk = wkState.workout || {};
    const scopeTag = timerState.includeAllRounds
      ? 'FULL WORKOUT TIMER'
      : `ROUND ${timerState.roundIndex + 1} TIMER`;
    document.getElementById('timerModalEyebrow').textContent =
      timerState.mode === 'custom-preset' ? `CUSTOM TIMER · ${scopeTag}` : `TUNED HIIT · ${scopeTag}`;
    document.getElementById('timerModalTitle').textContent = wk.name || 'Workout Timer';
  }

  const toggleBtn = document.getElementById('toggleTimerCustomizerBtn');
  toggleBtn.textContent = timerState.customizerOpen ? '← Back to Timer' : 'Customize';

  document.getElementById('timerExecutionView').hidden = timerState.customizerOpen;
  document.getElementById('timerCustomizerView').hidden = !timerState.customizerOpen;

  renderTimerScopePills(wkState);

  if (timerState.customizerOpen) {
    renderTimerCustomizerView(wkState);
  } else {
    renderTimerExecutionView({ forceTimelineScroll });
  }
}

function renderTimerScopePills(wkState) {
  const container = document.getElementById('timerScopePills');
  if (!container) return;

  if (timerState.mode === 'calf-stretch' || timerState.mode === 'saved' || !wkState) {
    container.innerHTML = '';
    container.hidden = true;
    return;
  }

  const wkId = wkState.workout?.id || '';
  const pills = [];

  if (wkId === '5-constant-5-change-40-20') {
    for (let r = 0; r < 3; r++) {
      const isAct = !timerState.includeAllRounds && timerState.roundIndex === r && timerState.slotIndex === null;
      pills.push(
        `<button type="button" class="timer-scope-pill ${isAct ? 'active' : ''}" data-timer-round="${r}">Round ${r + 1} (10 Pairs)</button>`
      );
    }
    const allAct = timerState.includeAllRounds;
    pills.push(
      `<button type="button" class="timer-scope-pill ${allAct ? 'active' : ''}" data-timer-all-rounds="true">All Rounds</button>`
    );
  } else if (wkId === '8-excercises-40-20') {
    for (let r = 0; r < 3; r++) {
      const isAct = !timerState.includeAllRounds && timerState.roundIndex === r && timerState.slotIndex === null;
      pills.push(
        `<button type="button" class="timer-scope-pill ${isAct ? 'active' : ''}" data-timer-round="${r}">Round ${r + 1} (8 Pairs)</button>`
      );
    }
    const allAct = timerState.includeAllRounds;
    pills.push(
      `<button type="button" class="timer-scope-pill ${allAct ? 'active' : ''}" data-timer-all-rounds="true">All Rounds</button>`
    );
  } else if (wkState.rounds.length > 1) {
    wkState.rounds.forEach((r, idx) => {
      const isAct = !timerState.includeAllRounds && timerState.roundIndex === idx && timerState.slotIndex === null;
      pills.push(
        `<button type="button" class="timer-scope-pill ${isAct ? 'active' : ''}" data-timer-round="${idx}">Round ${r.roundNumber}</button>`
      );
    });
    const allAct = timerState.includeAllRounds;
    pills.push(
      `<button type="button" class="timer-scope-pill ${allAct ? 'active' : ''}" data-timer-all-rounds="true">All Rounds</button>`
    );
  } else if (wkId === '30-20-10-10-20-30') {
    const allAct = timerState.slotIndex === null;
    pills.push(
      `<button type="button" class="timer-scope-pill ${allAct ? 'active' : ''}" data-timer-round="0">All 8 Exercises</button>`
    );
    wkState.rounds[0].slots.forEach((s, sIdx) => {
      const ex = getActiveSlotExercise(s);
      const isAct = timerState.slotIndex === sIdx;
      pills.push(
        `<button type="button" class="timer-scope-pill ${isAct ? 'active' : ''}" data-timer-slot="${sIdx}">Ex ${sIdx + 1}: ${ex?.name || ''}</button>`
      );
    });
  }

  container.innerHTML = pills.join('');
  container.hidden = pills.length === 0;
}

function renderTimerExecutionView({ forceTimelineScroll = false } = {}) {
  const steps = timerState.steps;
  if (!steps || steps.length === 0) return;

  const idx = Math.min(steps.length - 1, Math.max(0, timerState.currentStepIndex));
  const step = steps[idx];
  const colorKey = TIMER_COLORS[step.color] ? step.color : 'green';

  const stageCard = document.getElementById('timerStageCard');
  stageCard.className = `timer-stage-card timer-color-${colorKey}`;

  document.getElementById('timerPhaseBadge').textContent = step.phaseLabel || step.type.toUpperCase();
  document.getElementById('timerStepCounter').textContent = `Step ${idx + 1} of ${steps.length}`;
  const timeProgress = computeTimerRemainingAndTotal(steps, idx, timerState.remainingSeconds);
  const totalRemEl = document.getElementById('timerTotalRemaining');
  if (totalRemEl) {
    totalRemEl.textContent = timeProgress.label;
  }
  document.getElementById('timerActiveExerciseName').textContent = getTimerBottomLabel(step);
  document.getElementById('timerClockDisplay').textContent = formatTimerClock(timerState.remainingSeconds);

  const totalDur = Math.max(1, step.duration || 1);
  const totalMs = totalDur * 1000;
  const effectiveMs =
    typeof timerState.remainingMs === 'number' &&
    Math.ceil(timerState.remainingMs / 1000) === timerState.remainingSeconds
      ? timerState.remainingMs
      : timerState.remainingSeconds * 1000;
  const pct = Math.max(0, Math.min(100, (effectiveMs / totalMs) * 100));

  const stageFill = document.getElementById('timerStageFill');
  if (stageFill) {
    stageFill.style.height = `${pct}%`;
  }

  const nextStep = steps[idx + 1];
  const nextLabel = nextStep ? getTimerBottomLabel(nextStep) : '';
  document.getElementById('timerUpNextText').textContent = nextStep
    ? `Up Next: ${nextLabel} (${nextStep.duration}s ${TIMER_COLORS[nextStep.color]?.label || nextStep.color})`
    : 'Final Interval — Finish Strong!';

  const playBtn = document.getElementById('timerStartPauseBtn');
  playBtn.textContent = timerState.isRunning ? '⏸ Pause' : '▶ Start';

  // Sequence timeline chips: preserve DOM across 1Hz ticks and auto-shift scrollLeft on every step snap
  const timeline = document.getElementById('timerSequenceTimeline');
  const timelineSig = steps
    .map(
      (s, sIdx) =>
        `${sIdx}:${s.type}:${s.color}:${s.duration}:${s.shortLabel || ''}:${s.customLabel || ''}:${s.exerciseName || ''}`
    )
    .join('|');

  let timelineRebuilt = false;
  if (timelineSig !== lastRenderedTimelineSignature || timeline.children.length !== steps.length) {
    timeline.innerHTML = steps
      .map((s, sIdx) => {
        const col = TIMER_COLORS[s.color] ? s.color : 'green';
        const shortName = getTimerChipShortLabel(s);
        const fullLabel = getTimerBottomLabel(s);
        return `
          <button
            type="button"
            class="timer-seq-chip chip-${col} ${sIdx === idx ? 'active' : ''}"
            data-action="jump-timer-step"
            data-step-index="${sIdx}"
            title="${escapeHtml(fullLabel)}"
          >
            <span>${s.duration}s ${TIMER_COLORS[col].label}</span>
            <small>${escapeHtml(shortName)}</small>
          </button>`;
      })
      .join('');
    lastRenderedTimelineSignature = timelineSig;
    timelineRebuilt = true;
  } else {
    const chips = timeline.children;
    for (let sIdx = 0; sIdx < chips.length; sIdx++) {
      chips[sIdx].classList.toggle('active', sIdx === idx);
    }
  }

  if (timelineRebuilt || forceTimelineScroll || idx !== lastRenderedTimelineActiveIdx) {
    lastRenderedTimelineActiveIdx = idx;
    syncTimelineScrollToActiveStep(timeline, idx);
  }
}

function renderTimerCustomizerView(wkState) {
  const isStandalone = timerState.mode === 'calf-stretch' || timerState.mode === 'saved';
  const stockBtn = document.getElementById('timerModeStockBtn');
  const customBtn = document.getElementById('timerModeCustomBtn');
  const presetBox = document.getElementById('customPresetSelectorBox');
  const modeSettingsBlock = stockBtn?.closest('.settings-block');
  if (modeSettingsBlock) {
    modeSettingsBlock.hidden = isStandalone;
  }

  stockBtn.classList.toggle('active', timerState.mode === 'stock');
  customBtn.classList.toggle('active', timerState.mode === 'custom-preset');
  presetBox.hidden = timerState.mode !== 'custom-preset';

  populateCustomTimerPresetsSelect();
  const presetSelect = document.getElementById('customTimerPresetSelect');
  if (presetSelect) {
    presetSelect.value =
      timerState.mode === 'saved' && timerState.savedTimerId
        ? `saved:${timerState.savedTimerId}`
        : timerState.presetId;
  }

  const cdInput = document.getElementById('timerCountdownInput');
  if (cdInput) {
    cdInput.value = timerState.countdownDuration;
  }

  // Per-Exercise Durations & Colors List
  const uniqueExercises = [];
  const seenIds = new Set();
  if (wkState && Array.isArray(wkState.rounds) && !isStandalone) {
    wkState.rounds.forEach(r => {
      r.slots.forEach(s => {
        const ex = getActiveSlotExercise(s);
        if (ex && !seenIds.has(ex.id)) {
          seenIds.add(ex.id);
          uniqueExercises.push(ex);
        }
      });
    });
  }

  const colorOptionsHtml = selectedColor =>
    Object.values(TIMER_COLORS)
      .map(
        c =>
          `<option value="${c.id}" ${c.id === selectedColor ? 'selected' : ''}>${c.label}</option>`
      )
      .join('');

  const defaults = getDefaultExerciseTimerConfig(wkState?.workout);
  const perExContainer = document.getElementById('perExerciseTimerList');
  if (perExContainer?.parentElement) {
    perExContainer.parentElement.hidden = isStandalone;
  }
  perExContainer.innerHTML = uniqueExercises
    .map(ex => {
      const cfg = timerState.exerciseConfigs[ex.id] || {};
      const wDur = cfg.workDuration ?? defaults.workDuration;
      const wCol = cfg.workColor ?? defaults.workColor;
      const rDur = cfg.restDuration ?? defaults.restDuration;
      const rCol = cfg.restColor ?? defaults.restColor;
      const extrasCount = (cfg.extraIntervals || []).length;

      return `
        <div class="per-exercise-timer-row" data-exercise-id="${ex.id}">
          <div class="per-exercise-row-header">
            <span>${ex.name} ${extrasCount > 0 ? `<small>(+${extrasCount} extra)</small>` : ''}</span>
            <button type="button" class="text-link-btn" data-action="add-exercise-extra-time" data-exercise-id="${ex.id}">
              + Add Time
            </button>
          </div>
          <div class="per-exercise-row-controls">
            <label>Work (s):
              <input type="number" min="1" max="3600" value="${wDur}" class="timer-num-input" data-ex-timer-field="workDuration" data-exercise-id="${ex.id}" />
            </label>
            <select class="timer-color-select" data-ex-timer-field="workColor" data-exercise-id="${ex.id}" aria-label="Work color for ${ex.name}">
              ${colorOptionsHtml(wCol)}
            </select>
            <label>Rest (s):
              <input type="number" min="0" max="3600" value="${rDur}" class="timer-num-input" data-ex-timer-field="restDuration" data-exercise-id="${ex.id}" />
            </label>
            <select class="timer-color-select" data-ex-timer-field="restColor" data-exercise-id="${ex.id}" aria-label="Rest color for ${ex.name}">
              ${colorOptionsHtml(rCol)}
            </select>
          </div>
        </div>
      `;
    })
    .join('');

  // Interval Sequence Steps Editor
  const stepsContainer = document.getElementById('customIntervalStepsList');
  const canDeleteStep = timerState.steps.length > 1;
  const pinLeadingCountdown = timerState.hasCountdown && timerState.steps[0]?.type === 'countdown';
  stepsContainer.innerHTML = timerState.steps
    .map((step, idx) => {
      const isPinnedCountdown = pinLeadingCountdown && idx === 0;
      return `
      <div
        class="interval-step-edit-row"
        data-step-index="${idx}"
        draggable="${isPinnedCountdown ? 'false' : 'true'}"
      >
        <span
          class="drag-handle step-drag-handle ${isPinnedCountdown ? 'is-disabled' : ''}"
          data-step-drag-handle="true"
          data-step-index="${idx}"
          aria-hidden="true"
          title="${isPinnedCountdown ? 'Prep countdown stays first' : 'Drag to reorder step'}"
        >⠿</span>
        <span class="step-index-badge">#${idx + 1}</span>
        <input
          type="text"
          class="interval-step-edit-label"
          value="${escapeHtml(step.exerciseName || '')}"
          data-step-field="exerciseName"
          data-step-index="${idx}"
          aria-label="Step ${idx + 1} label"
        />
        <input
          type="number"
          min="1"
          max="3600"
          class="timer-num-input"
          value="${step.duration}"
          data-step-field="duration"
          data-step-index="${idx}"
          aria-label="Step ${idx + 1} duration"
        />
        <select
          class="timer-color-select"
          data-step-field="color"
          data-step-index="${idx}"
          aria-label="Step ${idx + 1} color"
        >
          ${colorOptionsHtml(step.color)}
        </select>
        <button
          type="button"
          class="step-delete-btn"
          data-action="delete-timer-step"
          data-step-index="${idx}"
          aria-label="Delete step ${idx + 1}"
          title="Delete step"
          ${canDeleteStep ? '' : 'disabled'}
        >✕</button>
      </div>`;
    })
    .join('');

  renderTimerSaveBlock(wkState);
}

function renderTimerSaveBlock(wkState) {
  const existingBtn = document.getElementById('timerSaveModeExistingBtn');
  const newBtn = document.getElementById('timerSaveModeNewBtn');
  const existingPanel = document.getElementById('timerSaveExistingPanel');
  const newPanel = document.getElementById('timerSaveNewPanel');
  const statusBadge = document.getElementById('timerSavedStatusBadge');
  const existingDesc = document.getElementById('timerSaveExistingDesc');
  const existingNameRow = document.getElementById('timerSaveExistingNameRow');
  const existingNameInput = document.getElementById('timerExistingNameInput');
  const existingPinRow = document.getElementById('timerExistingPinRow');
  const existingPinCheckbox = document.getElementById('timerExistingPinCheckbox');
  const resetSavedBtn = document.getElementById('resetSavedTimerBtn');
  const resetTopBtn = document.getElementById('resetStockTimerBtn');
  const deleteBtn = document.getElementById('deleteCurrentSavedTimerBtn');
  const newPinLabel = document.getElementById('newSavedTimerPinLabel');
  if (!existingBtn || !newBtn || !existingPanel || !newPanel) return;

  const isNewMode = timerState.saveMode === 'new';
  existingBtn.classList.toggle('active', !isNewMode);
  newBtn.classList.toggle('active', isNewMode);
  existingPanel.hidden = isNewMode;
  newPanel.hidden = !isNewMode;

  const savedTimers = dataService.getSavedTimers();
  const pinnedTimers = savedTimers.filter(t => t.showInSettings !== false);
  const lastPinned = pinnedTimers.length > 0 ? pinnedTimers[pinnedTimers.length - 1] : null;

  if (newPinLabel) {
    newPinLabel.textContent = lastPinned
      ? `Save under "${lastPinned.name}" in Settings`
      : 'Save under Calf Stretch Timer in Settings';
  }

  const isCalf = timerState.mode === 'calf-stretch';
  const isSaved = timerState.mode === 'saved';
  const isPreset = timerState.mode === 'custom-preset';
  const wkId = wkState?.workout?.id || 'timed-duos-40-20';
  const wkName = wkState?.workout?.name || 'this workout';
  const preset = CUSTOM_TIMER_PRESETS.find(p => p.id === timerState.presetId);
  const currentSaved = isSaved ? dataService.getSavedTimerById(timerState.savedTimerId) : null;

  const hasBuiltInOverride = isCalf
    ? Boolean(dataService.getTimerOverride('calf-stretch-timer'))
    : isPreset
    ? Boolean(dataService.getTimerOverride(timerState.presetId))
    : isSaved
    ? false
    : Boolean(dataService.getTimerOverride(wkId));

  if (statusBadge) {
    if (isSaved) {
      statusBadge.textContent = 'Saved Timer';
      statusBadge.hidden = false;
    } else if (hasBuiltInOverride) {
      statusBadge.textContent = 'Customized';
      statusBadge.hidden = false;
    } else {
      statusBadge.hidden = true;
    }
  }

  if (existingDesc) {
    if (isCalf) {
      existingDesc.textContent = hasBuiltInOverride
        ? 'Overwrite your saved Calf Stretch Timer, or reset to the built-in 6:30 sequence.'
        : 'Save changes to Calf Stretch Timer, or reset to the built-in 6:30 sequence.';
    } else if (isSaved) {
      existingDesc.textContent = 'Save changes to this timer, reset unsaved edits, or delete it.';
    } else if (isPreset) {
      existingDesc.textContent = `Save changes to "${preset?.name || 'Custom Preset'}", or reset to its default.`;
    } else {
      existingDesc.textContent = `Save changes as the default for ${wkName}, or reset to stock.`;
    }
  }

  if (existingNameRow) existingNameRow.hidden = !isSaved;
  if (existingPinRow) existingPinRow.hidden = !isSaved;
  if (deleteBtn) {
    deleteBtn.hidden = !isSaved;
    if (!isSaved) {
      deleteBtn.classList.remove('is-confirming');
      delete deleteBtn.dataset.confirmDelete;
      deleteBtn.textContent = 'Delete';
    }
  }

  if (isSaved && currentSaved) {
    if (existingNameInput && document.activeElement !== existingNameInput) {
      existingNameInput.value = currentSaved.name;
    }
    if (existingPinCheckbox) {
      existingPinCheckbox.checked = currentSaved.showInSettings !== false;
    }
  }

  if (resetSavedBtn) {
    resetSavedBtn.textContent = isSaved ? 'Reset to Saved' : 'Reset to Default';
  }
  if (resetTopBtn) {
    resetTopBtn.textContent = isSaved
      ? 'Reset to Saved'
      : isCalf
      ? 'Reset to Default'
      : 'Reset to Default Stock';
  }
}

// ============================================================================
// Timer Audio Engine (Pure Pre-Configured Ambient WebAudio Mixing, Burst-Only
// Cues w/ Auto-Suspend, Zero <audio> Interruption & Earbud Route Recovery)
// ============================================================================
const SPEECH_PACK_SAMPLE_RATE = 24000;
let sharedAudioCtx = null;
let activeWakeLockSentinel = null;
let audioIdleSuspendTimer = null;
let audioActiveUntilWallMs = 0;
let activeSpeechBufferSource = null;
const activeOscillatorNodes = new Set();
const completedForegroundSpeechIdsByStep = new Map();
let audioCtxNeedsGestureRebuild = false;
let routeRecoveryDebounceTimer = null;
let fgResumeRetryTimers = [];
let audioLifecycleEpoch = 0;
let simulatedStalledAudioClock = false;
let simulatedDelayedResumeMs = 0;
let speechPackMeta = null;
const speechPcmMap = new Map();
const speechAudioBufferCache = new WeakMap();
const attachedAudioContexts = new WeakSet();
let speechPackLoadPromise = null;
let lastTimerLoopTickWallMs = 0;
let lastExpectedRemainingMs = null;

const audioDiagnostics = {
  routeChangeCount: 0,
  contextRefreshCount: 0,
  watchdogFallbackCount: 0,
  webAudioSpeechCount: 0,
  webAudioDingCount: 0,
  fgResumeRetryCount: 0,
  autoSuspendCount: 0
};

function clearForegroundResumeRetryTimers() {
  for (const tid of fgResumeRetryTimers) {
    clearTimeout(tid);
  }
  fgResumeRetryTimers = [];
}

function clearPendingAudioRecoveryTimers() {
  if (routeRecoveryDebounceTimer) {
    clearTimeout(routeRecoveryDebounceTimer);
    routeRecoveryDebounceTimer = null;
  }
  clearForegroundResumeRetryTimers();
}

function hasNavigatorAudioSession() {
  return Boolean(typeof navigator !== 'undefined' && navigator.audioSession);
}

function isDocumentHidden() {
  return Boolean(typeof document !== 'undefined' && document.hidden);
}

/**
 * Pre-configure and maintain OS Ambient audio mixing policy (`'ambient'`).
 * - Pre-setting `'ambient'` at startup (`bootstrap`), modal open (`openTimerModal`),
 *   visibility return, and `pointerdown`/`touchstart` ensures WebKit's cross-process
 *   `AVAudioSessionCategoryAmbient` settles in UIProcess & GPUProcess long before
 *   any `AudioContext` renders (eliminating the synchronous click race condition).
 * - NEVER assign `'playback'`, `'transient-solo'`, `'transient'`, or `'auto'`, and
 *   NEVER create or `.play()` HTML5 `<audio>` elements, so external music, podcasts,
 *   and audiobooks (Spotify, Apple Music, Libby, Hoopla, Podcasts) NEVER pause.
 */
function configureAmbientAudioSession() {
  try {
    if (hasNavigatorAudioSession()) {
      if (navigator.audioSession.type !== 'ambient') {
        navigator.audioSession.type = 'ambient';
      }
      timerState.audioSessionType = navigator.audioSession.type || 'ambient';
    } else {
      timerState.audioSessionType = 'ambient-web-audio';
    }
  } catch {
    timerState.audioSessionType = 'ambient-web-audio';
  }
}

function getExactSpeechClipDurationMs(spokenText) {
  if (!spokenText || !speechPackMeta?.clips) return null;
  const formatted = formatExerciseNameForSpeech(spokenText);
  const direct = speechPackMeta.clips[formatted];
  if (direct && typeof direct.durationMs === 'number') {
    return direct.durationMs;
  }
  if (formatted.endsWith(' in')) {
    const base = formatted.slice(0, -3).trim();
    const baseClip = speechPackMeta.clips[base];
    const inClip = speechPackMeta.clips['in'];
    if (baseClip && inClip) {
      return baseClip.durationMs + 45 + inClip.durationMs;
    }
  }
  return null;
}

function loadAndDecodeSpeechPack() {
  if (speechPackLoadPromise) return speechPackLoadPromise;
  if (typeof fetch !== 'function') return Promise.resolve(false);

  speechPackLoadPromise = (async () => {
    try {
      // Versioned query (?v=35) allows both Safari SW cache AND Chrome iOS (CriOS WKWebView) HTTP disk cache
      // to reuse the neural 24kHz voice pack locally without re-downloading over cellular every visit
      const [metaRes, audioRes] = await Promise.all([
        fetch('./data/speech-pack.json?v=35'),
        fetch('./data/speech-pack.m4a?v=35')
      ]);
      if (!metaRes.ok || !audioRes.ok) return false;

      speechPackMeta = await metaRes.json();
      const m4aBuffer = await audioRes.arrayBuffer();

      const OfflineCtx =
        typeof window !== 'undefined'
          ? window.OfflineAudioContext || window.webkitOfflineAudioContext
          : null;
      if (!OfflineCtx || !speechPackMeta?.clips) return false;

      let offlineCtx;
      try {
        offlineCtx = new OfflineCtx(1, 1, SPEECH_PACK_SAMPLE_RATE);
      } catch {
        offlineCtx = new OfflineCtx(1, 1, 44100);
      }
      const decoded = await offlineCtx.decodeAudioData(m4aBuffer.slice(0));
      const channel = decoded.getChannelData(0);
      const decodedRate = decoded.sampleRate || SPEECH_PACK_SAMPLE_RATE;

      for (const [key, clip] of Object.entries(speechPackMeta.clips)) {
        const startFrame = Math.max(0, Math.round(clip.offsetSec * decodedRate));
        const frameCount = Math.max(1, Math.round(clip.durationSec * decodedRate));
        const endFrame = Math.min(channel.length, startFrame + frameCount);
        if (endFrame <= startFrame) continue;

        if (decodedRate === SPEECH_PACK_SAMPLE_RATE) {
          const sliceLen = endFrame - startFrame;
          const pcm = new Int16Array(sliceLen);
          for (let i = 0; i < sliceLen; i++) {
            const s = Math.max(-1, Math.min(1, channel[startFrame + i]));
            pcm[i] = Math.round(s * 32767);
          }
          speechPcmMap.set(key, pcm);
        } else {
          const outLen = Math.max(1, Math.round(clip.durationSec * SPEECH_PACK_SAMPLE_RATE));
          const pcm = new Int16Array(outLen);
          const ratio = decodedRate / SPEECH_PACK_SAMPLE_RATE;
          for (let i = 0; i < outLen; i++) {
            const srcPos = startFrame + i * ratio;
            const idx0 = Math.min(channel.length - 1, Math.floor(srcPos));
            const idx1 = Math.min(channel.length - 1, idx0 + 1);
            const frac = srcPos - idx0;
            const s = channel[idx0] * (1 - frac) + channel[idx1] * frac;
            pcm[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
          }
          speechPcmMap.set(key, pcm);
        }
      }

      timerState.speechPackLoaded = speechPcmMap.size > 0;
      timerState.speechPackClipCount = speechPcmMap.size;
      return true;
    } catch {
      return false;
    }
  })();

  return speechPackLoadPromise;
}

function clearAudioIdleSuspendTimer() {
  if (audioIdleSuspendTimer) {
    clearTimeout(audioIdleSuspendTimer);
    audioIdleSuspendTimer = null;
  }
}

function suspendAudioContextNow() {
  clearAudioIdleSuspendTimer();
  audioActiveUntilWallMs = 0;
  configureAmbientAudioSession();
  try {
    if (sharedAudioCtx && sharedAudioCtx.state === 'running') {
      audioDiagnostics.autoSuspendCount += 1;
      sharedAudioCtx.suspend().catch(() => {});
    }
  } catch {}
}

/**
 * Automatically suspend `sharedAudioCtx` right after each burst cue finishes so no
 * CoreAudio render stream stays open during silent 20s-60s work/rest stretches.
 * Keeps `sharedAudioCtx` smoothly bridged across consecutive 1s countdown cues.
 */
function scheduleIdleAudioSuspend(delayMs, { replaceHold = false } = {}) {
  const safeDelay = Math.max(60, Math.ceil(Number(delayMs) || 180));
  const targetUntil = Date.now() + safeDelay;
  if (replaceHold || targetUntil > audioActiveUntilWallMs) {
    audioActiveUntilWallMs = targetUntil;
  }
  clearAudioIdleSuspendTimer();
  const epoch = audioLifecycleEpoch;

  const checkAndSuspend = () => {
    audioIdleSuspendTimer = null;
    if (epoch !== audioLifecycleEpoch) return;
    const now = Date.now();
    const cueStillPlaying =
      Boolean(activeSpeechBufferSource) || activeOscillatorNodes.size > 0;
    if (cueStillPlaying || now < audioActiveUntilWallMs - 15) {
      const waitMoreMs = Math.max(45, audioActiveUntilWallMs - now, cueStillPlaying ? 90 : 45);
      audioIdleSuspendTimer = setTimeout(checkAndSuspend, waitMoreMs);
      return;
    }
    suspendAudioContextNow();
  };

  audioIdleSuspendTimer = setTimeout(
    checkAndSuspend,
    Math.max(45, audioActiveUntilWallMs - Date.now())
  );
}

function scheduleForegroundAudioResumeRetries() {
  clearForegroundResumeRetryTimers();
  const epoch = audioLifecycleEpoch;

  const tryResume = () => {
    if (
      epoch !== audioLifecycleEpoch ||
      !timerState.isRunning ||
      isDocumentHidden() ||
      !sharedAudioCtx ||
      sharedAudioCtx.state === 'closed'
    ) {
      return;
    }
    // Only proactively wake if we are inside an active cue window; during silent intervals stay suspended
    if (Date.now() >= audioActiveUntilWallMs && !activeSpeechBufferSource && activeOscillatorNodes.size === 0) {
      return;
    }
    if (sharedAudioCtx.state === 'running') {
      return;
    }
    audioDiagnostics.fgResumeRetryCount += 1;
    configureAmbientAudioSession();
    try {
      sharedAudioCtx.resume().catch(() => {});
    } catch {}
  };

  tryResume();
  for (const delayMs of [60, 200, 500]) {
    fgResumeRetryTimers.push(setTimeout(tryResume, delayMs));
  }
}

function attachAudioContextLifecycleListeners(ctx) {
  if (!ctx || attachedAudioContexts.has(ctx) || typeof ctx.addEventListener !== 'function') return;
  attachedAudioContexts.add(ctx);
  ctx.addEventListener('statechange', () => {
    if (ctx !== sharedAudioCtx) return;
    if (ctx.state === 'interrupted') {
      // Remember OS interruption so next gesture or route recovery rebuilds cleanly if needed
      audioCtxNeedsGestureRebuild = true;
      if (timerState.isRunning && !isDocumentHidden()) {
        scheduleForegroundAudioResumeRetries();
      }
    }
  });
}

function ensureSharedAudioContext({ fromUserGesture = false, autoResume = true } = {}) {
  try {
    configureAmbientAudioSession();
    const AudioCtx =
      typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!AudioCtx) return null;

    if (
      !sharedAudioCtx ||
      sharedAudioCtx.state === 'closed' ||
      (fromUserGesture && (audioCtxNeedsGestureRebuild || sharedAudioCtx.state === 'interrupted'))
    ) {
      const prevCtx = sharedAudioCtx;
      sharedAudioCtx = new AudioCtx();
      audioCtxNeedsGestureRebuild = false;
      simulatedStalledAudioClock = false;
      attachAudioContextLifecycleListeners(sharedAudioCtx);
      if (prevCtx && prevCtx !== sharedAudioCtx && prevCtx.state !== 'closed') {
        setTimeout(() => {
          try {
            prevCtx.close().catch(() => {});
          } catch {}
        }, 120);
      }
    } else {
      attachAudioContextLifecycleListeners(sharedAudioCtx);
    }

    if (autoResume && sharedAudioCtx.state !== 'running' && simulatedDelayedResumeMs <= 0) {
      sharedAudioCtx.resume().catch(() => {});
    }

    if (fromUserGesture) {
      // Classic 1-frame silent buffer unlock for iOS WebKit RemoteIO AudioUnit on the ambient bus
      try {
        const silentBuf = sharedAudioCtx.createBuffer(1, 1, sharedAudioCtx.sampleRate || 24000);
        const src = sharedAudioCtx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(sharedAudioCtx.destination);
        src.start(0);
      } catch {}
    }

    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function scheduleDebouncedRouteRecovery(reason) {
  if (routeRecoveryDebounceTimer) {
    clearTimeout(routeRecoveryDebounceTimer);
  }
  routeRecoveryDebounceTimer = setTimeout(() => {
    routeRecoveryDebounceTimer = null;
    handleAudioRouteChange(reason);
  }, 40);
}

/**
 * Recover WebAudio routing purely on the `'ambient'` mixing bus when earbuds/AirPods
 * connect or disconnect (`devicechange`) or when a hardware output clock stalls,
 * without ever setting `'auto'` or touching an `<audio>` element.
 */
async function handleAudioRouteChange(reason = 'devicechange', { simulateStalledContext = false } = {}) {
  audioDiagnostics.routeChangeCount += 1;
  configureAmbientAudioSession();

  if (simulateStalledContext) {
    simulatedStalledAudioClock = true;
    return true;
  }

  if (!timerState.isRunning) {
    audioCtxNeedsGestureRebuild = true;
    suspendAudioContextNow();
    return true;
  }

  const AudioCtx =
    typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
  if (!AudioCtx) return false;

  // 1) Try spinning up a clean fresh AudioContext at the new hardware speaker sample rate under 'ambient'
  try {
    const candidate = new AudioCtx();
    attachAudioContextLifecycleListeners(candidate);
    if (candidate.state !== 'running') {
      await candidate.resume().catch(() => {});
    }
    const t0 = candidate.currentTime;
    await new Promise(r => setTimeout(r, 35));
    if (candidate.state === 'running' && (candidate.currentTime > t0 || t0 > 0)) {
      const oldCtx = sharedAudioCtx;
      sharedAudioCtx = candidate;
      audioCtxNeedsGestureRebuild = false;
      simulatedStalledAudioClock = false;
      audioDiagnostics.contextRefreshCount += 1;
      if (oldCtx && oldCtx !== candidate && oldCtx.state !== 'closed') {
        setTimeout(() => {
          try {
            oldCtx.close().catch(() => {});
          } catch {}
        }, 200);
      }
      if (!timerState.isRunning) {
        suspendAudioContextNow();
      } else if (
        Date.now() >= audioActiveUntilWallMs &&
        !activeSpeechBufferSource &&
        activeOscillatorNodes.size === 0
      ) {
        scheduleIdleAudioSuspend(160);
      }
      return true;
    }
    try {
      await candidate.close();
    } catch {}
  } catch {}

  // 2) Fallback: rebind existing gesture-blessed AudioContext to the active speaker route
  audioCtxNeedsGestureRebuild = true;
  simulatedStalledAudioClock = false;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
    try {
      const cueActivelyPlaying =
        Boolean(activeSpeechBufferSource) || activeOscillatorNodes.size > 0;
      if (sharedAudioCtx.state === 'running' && !cueActivelyPlaying) {
        await sharedAudioCtx.suspend().catch(() => {});
      }
      if (timerState.isRunning && sharedAudioCtx.state !== 'running') {
        await sharedAudioCtx.resume().catch(() => {});
      }
      audioDiagnostics.contextRefreshCount += 1;
      if (
        timerState.isRunning &&
        Date.now() >= audioActiveUntilWallMs &&
        !activeSpeechBufferSource &&
        activeOscillatorNodes.size === 0
      ) {
        scheduleIdleAudioSuspend(160);
      }
      return sharedAudioCtx.state === 'running';
    } catch {}
  }
  return false;
}

/**
 * Pure-WebAudio hardware clock stall watchdog: only inspects `ctx.currentTime` AFTER
 * `ctx.state === 'running'`. If Bluetooth disconnect froze the output unit, refreshes
 * `sharedAudioCtx` under `'ambient'` and replays on WebAudio (never `<audio>.play()`).
 */
function armWebAudioClockWatchdog(ctx, replayOnWebAudioFn) {
  if (!ctx || typeof replayOnWebAudioFn !== 'function') return;
  const tStart = ctx.currentTime;
  const forceStall = simulatedStalledAudioClock;
  const epoch = audioLifecycleEpoch;
  setTimeout(() => {
    if (epoch !== audioLifecycleEpoch || !timerState.isRunning || isDocumentHidden()) {
      return;
    }
    const clockStalled =
      forceStall ||
      (sharedAudioCtx === ctx &&
        sharedAudioCtx.state === 'running' &&
        sharedAudioCtx.currentTime <= tStart);
    if (clockStalled) {
      simulatedStalledAudioClock = false;
      audioDiagnostics.watchdogFallbackCount += 1;
      handleAudioRouteChange('watchdog-stall')
        .then(recovered => {
          if (recovered && epoch === audioLifecycleEpoch && timerState.isRunning) {
            replayOnWebAudioFn();
          }
        })
        .catch(() => {});
    }
  }, 160);
}

function resumeContextForCue(ctx, onReady, { allowWhenStopped = false } = {}) {
  const epoch = audioLifecycleEpoch;
  const invokeIfValid = () => {
    if (epoch !== audioLifecycleEpoch) return;
    if (!timerState.isRunning && !allowWhenStopped) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') return;
    onReady();
  };

  if (simulatedDelayedResumeMs > 0) {
    const delay = simulatedDelayedResumeMs;
    setTimeout(() => {
      if (epoch !== audioLifecycleEpoch || (!timerState.isRunning && !allowWhenStopped)) return;
      try {
        const p = ctx.resume();
        if (p && typeof p.then === 'function') {
          p.then(invokeIfValid).catch(() => {});
        } else {
          invokeIfValid();
        }
      } catch {}
    }, delay);
    return;
  }

  try {
    const p = ctx.resume();
    if (p && typeof p.then === 'function') {
      p.then(invokeIfValid).catch(() => {});
    } else if (ctx.state === 'running') {
      invokeIfValid();
    }
  } catch {}
}

function hasUnbakedCustomSpeechStep() {
  if (!speechPackMeta?.clips) return false;
  for (const s of timerState.steps || []) {
    if ((s.type === 'work' || s.type === 'rest') && s.exerciseName) {
      const key = formatExerciseNameForSpeech(s.type === 'rest' ? 'Rest' : s.exerciseName);
      if (!speechPackMeta.clips[key]) {
        return true;
      }
    }
  }
  return false;
}

function unlockAudioFromUserGesture() {
  configureAmbientAudioSession();
  ensureSharedAudioContext({ fromUserGesture: true });
  // Only unlock Web Speech API if the user typed a custom write-in label not in the 24kHz WebAudio pack
  if (dataService.isSpokenExerciseNamesEnabled() && hasUnbakedCustomSpeechStep()) {
    unlockSpeechSynthesisFromGesture();
  }
}

async function requestScreenWakeLock() {
  try {
    if (typeof navigator !== 'undefined' && navigator.wakeLock?.request) {
      if (activeWakeLockSentinel) {
        await activeWakeLockSentinel.release().catch(() => {});
      }
      activeWakeLockSentinel = await navigator.wakeLock.request('screen');
      timerState.wakeLockActive = true;
      activeWakeLockSentinel.addEventListener('release', () => {
        timerState.wakeLockActive = false;
      });
    }
  } catch {
    timerState.wakeLockActive = false;
  }
}

function releaseScreenWakeLock() {
  if (activeWakeLockSentinel) {
    activeWakeLockSentinel.release().catch(() => {});
    activeWakeLockSentinel = null;
  }
  timerState.wakeLockActive = false;
}

function cancelActiveWebAudioDings() {
  for (const osc of Array.from(activeOscillatorNodes)) {
    try {
      osc.stop();
      osc.disconnect();
    } catch {}
  }
  activeOscillatorNodes.clear();
}

function trackOscillatorNode(osc) {
  if (!osc) return;
  activeOscillatorNodes.add(osc);
  osc.onended = () => {
    activeOscillatorNodes.delete(osc);
  };
}

function scheduleSoundProfileOnContext(ctx, profile, startAtContextTime, gainScale = 1.0) {
  if (!ctx || !profile) return;
  const safeScale = Math.max(0.05, Math.min(1.5, Number(gainScale) || 1.0));
  for (const note of profile.notes) {
    const t0 = startAtContextTime + note.startSec;
    const tEnd = t0 + note.durationSec;
    const peakGain = Math.min(0.98, Math.max(0.001, note.gain * safeScale));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(note.freq, t0);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0005, tEnd);

    osc.connect(gain);
    gain.connect(ctx.destination);
    trackOscillatorNode(osc);
    osc.start(t0);
    osc.stop(tEnd + 0.01);

    if (note.overtoneFreq) {
      const overOsc = ctx.createOscillator();
      const overGain = ctx.createGain();
      overOsc.type = 'triangle';
      overOsc.frequency.setValueAtTime(note.overtoneFreq, t0);
      overGain.gain.setValueAtTime(0.0001, t0);
      overGain.gain.linearRampToValueAtTime(Math.max(0.0008, peakGain * 0.28), t0 + 0.005);
      overGain.gain.exponentialRampToValueAtTime(0.0005, tEnd);
      overOsc.connect(overGain);
      overGain.connect(ctx.destination);
      trackOscillatorNode(overOsc);
      overOsc.start(t0);
      overOsc.stop(tEnd + 0.01);
    }
  }
}

let speechGestureUnlocked = false;

function resetActiveStepSpeechState() {
  timerState.activeStepSpeech = null;
  timerState.consecutiveDuckedPulses = 0;
  timerState.speechDuckUntilWallMs = 0;
  completedForegroundSpeechIdsByStep.clear();
}

function cancelActiveWebAudioSpeech() {
  if (activeSpeechBufferSource) {
    try {
      activeSpeechBufferSource.stop();
      activeSpeechBufferSource.disconnect();
    } catch {}
    activeSpeechBufferSource = null;
  }
}

function cancelTimerSpeech() {
  timerState.speechDuckUntilWallMs = 0;
  timerState.consecutiveDuckedPulses = 0;
  cancelActiveWebAudioSpeech();
  try {
    if (
      typeof window !== 'undefined' &&
      window.speechSynthesis &&
      (window.speechSynthesis.speaking || window.speechSynthesis.pending)
    ) {
      window.speechSynthesis.cancel();
    }
  } catch {}
}

function unlockSpeechSynthesisFromGesture() {
  if (!dataService.isSpokenExerciseNamesEnabled() || speechGestureUnlocked) return;
  try {
    if (
      typeof window !== 'undefined' &&
      window.speechSynthesis &&
      typeof window.SpeechSynthesisUtterance === 'function'
    ) {
      const warm = new window.SpeechSynthesisUtterance(' ');
      warm.volume = 0;
      warm.rate = 2;
      window.speechSynthesis.speak(warm);
      speechGestureUnlocked = true;
    }
  } catch {}
}

function getOrCreateSpeechAudioBuffer(ctx, spokenText, pcmInt16) {
  if (!ctx || !pcmInt16 || pcmInt16.length === 0) return null;
  const cacheKey = formatExerciseNameForSpeech(spokenText);
  let ctxMap = speechAudioBufferCache.get(ctx);
  if (!ctxMap) {
    ctxMap = new Map();
    speechAudioBufferCache.set(ctx, ctxMap);
  }
  if (ctxMap.has(cacheKey)) {
    return ctxMap.get(cacheKey);
  }

  const audioBuffer = ctx.createBuffer(1, pcmInt16.length, SPEECH_PACK_SAMPLE_RATE);
  const ch = audioBuffer.getChannelData(0);
  for (let i = 0; i < pcmInt16.length; i++) {
    ch[i] = applySpeechPresenceGain(pcmInt16[i] / 32768, 1.45);
  }
  ctxMap.set(cacheKey, audioBuffer);
  return audioBuffer;
}

function playSpeechPcmOnWebAudio(cue, stepIndex = timerState.currentStepIndex) {
  if (speechPcmMap.size === 0) return false;
  const pcmInt16 = resolveSpeechPcmSamples(cue.text, speechPcmMap, SPEECH_PACK_SAMPLE_RATE);
  if (!pcmInt16 || pcmInt16.length === 0) return false;

  configureAmbientAudioSession();
  const ctx = ensureSharedAudioContext({ autoResume: false });
  if (!ctx) return false;

  const clipDurationMs = Math.ceil((pcmInt16.length / SPEECH_PACK_SAMPLE_RATE) * 1000);
  // Bridge 'running' state smoothly across consecutive countdown phrases ("Exercise in" -> "3" -> "2" -> "1" -> Ding),
  // then auto-suspend once the sequence completes so silent intervals keep zero active stream.
  const holdMs =
    cue.kind === 'exercise-name'
      ? Math.max(clipDurationMs + 240, 600)
      : Math.max(clipDurationMs + 380, 1400);

  const emitSpeechBuffer = ({ isReplay = false } = {}) => {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') return;
    const activeCtx = sharedAudioCtx;
    const audioBuffer = getOrCreateSpeechAudioBuffer(activeCtx, cue.text, pcmInt16);
    if (!audioBuffer) return;

    cancelActiveWebAudioSpeech();
    const source = activeCtx.createBufferSource();
    const gainNode = activeCtx.createGain();
    source.buffer = audioBuffer;
    gainNode.gain.value = 1.0;
    source.connect(gainNode);
    gainNode.connect(activeCtx.destination);

    activeSpeechBufferSource = source;
    source.onended = () => {
      if (activeSpeechBufferSource === source) {
        activeSpeechBufferSource = null;
        if (cue.id) {
          let doneSet = completedForegroundSpeechIdsByStep.get(stepIndex);
          if (!doneSet) {
            doneSet = new Set();
            completedForegroundSpeechIdsByStep.set(stepIndex, doneSet);
          }
          doneSet.add(cue.id);
        }
      }
      if (cue.kind === 'exercise-name' && timerState.speechDuckUntilWallMs > Date.now()) {
        timerState.speechDuckUntilWallMs = Date.now();
      }
    };

    source.start(activeCtx.currentTime + 0.008);
    audioDiagnostics.webAudioSpeechCount += 1;
    scheduleIdleAudioSuspend(holdMs);

    if (!isReplay) {
      armWebAudioClockWatchdog(activeCtx, () => emitSpeechBuffer({ isReplay: true }));
    }
  };

  scheduleIdleAudioSuspend(holdMs + simulatedDelayedResumeMs);
  if (ctx.state === 'running' && simulatedDelayedResumeMs <= 0) {
    emitSpeechBuffer();
  } else {
    resumeContextForCue(ctx, () => emitSpeechBuffer());
  }
  return true;
}

function ensureStepSpeechTracker(stepIndex) {
  const enabled = dataService.isSpokenExerciseNamesEnabled();
  if (
    timerState.activeStepSpeech &&
    timerState.activeStepSpeech.stepIndex === stepIndex &&
    timerState.activeStepSpeech.enabled === enabled
  ) {
    return timerState.activeStepSpeech;
  }

  const plan = buildStepSpeechPlan(timerState.steps, stepIndex, {
    spokenExerciseNames: enabled,
    durationLookupFn: getExactSpeechClipDurationMs,
    rate: 1.0,
    calibration: timerState.speechRateCalibration
  });
  timerState.activeStepSpeech = {
    stepIndex,
    enabled,
    plan,
    firedIds: new Set()
  };
  return timerState.activeStepSpeech;
}

let cachedPreferredVoice = null;

function pickPreferredSpeechSynthesisVoice() {
  if (cachedPreferredVoice) return cachedPreferredVoice;
  try {
    if (typeof window === 'undefined' || !window.speechSynthesis?.getVoices) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const enVoices = voices.filter(v => /^en(-|_)/i.test(v.lang || ''));
    if (enVoices.length === 0) return null;

    const scoreVoice = v => {
      const id = `${v.name || ''} ${v.voiceURI || ''}`;
      let score = /^en[-_]US/i.test(v.lang || '') ? 40 : 15;
      if (/siri|natural|neural|premium|enhanced/i.test(id)) score += 60;
      if (/ava|zoe|allison|samantha/i.test(id)) score += 20;
      if (/compact|albert|bad news|bahh|bells|boing|bubbles|cellos|jester|organ|trinoids|whisper|zarvox/i.test(id)) {
        score -= 80;
      }
      if (v.localService) score += 5;
      return score;
    };

    enVoices.sort((a, b) => scoreVoice(b) - scoreVoice(a));
    cachedPreferredVoice = enVoices[0] || null;
    return cachedPreferredVoice;
  } catch {
    return null;
  }
}

function speakTimerCue(cue, stepIndex, { logOnly = false } = {}) {
  timerState.speechLog.push({
    id: cue.id,
    kind: cue.kind,
    text: cue.text,
    stepIndex,
    remainingSeconds: timerState.remainingSeconds,
    remainingMs: Math.round(timerState.remainingMs),
    estimatedDurationMs: cue.estimatedDurationMs,
    timestamp: Date.now()
  });
  if (timerState.speechLog.length > 300) {
    timerState.speechLog.shift();
  }

  if (cue.kind === 'exercise-name') {
    timerState.speechDuckUntilWallMs = Date.now() + cue.estimatedDurationMs + 120;
  }

  if (logOnly) return;

  // Primary path: play 24kHz neural voice clip directly through ambient WebAudio (never pauses music/podcasts)
  if (playSpeechPcmOnWebAudio(cue, stepIndex)) {
    return;
  }

  // Fallback strictly for custom user-entered interval labels not in speechPack
  configureAmbientAudioSession();
  try {
    if (
      typeof window !== 'undefined' &&
      window.speechSynthesis &&
      typeof window.SpeechSynthesisUtterance === 'function'
    ) {
      const utter = new window.SpeechSynthesisUtterance(cue.text);
      const preferredVoice = pickPreferredSpeechSynthesisVoice();
      if (preferredVoice) {
        utter.voice = preferredVoice;
      }
      utter.volume = 1.0;
      utter.rate = cue.kind === 'countdown-digit' ? 1.06 : 1.0;

      const startedRef = { t0: Date.now() };
      utter.onstart = () => {
        startedRef.t0 = Date.now();
      };
      utter.onend = () => {
        const elapsed = Date.now() - startedRef.t0;
        if (
          (cue.kind === 'exercise-name' || cue.kind === 'exercise-intro') &&
          elapsed >= Math.max(300, cue.estimatedDurationMs * 0.45) &&
          elapsed <= 8000
        ) {
          const baseUnscaled = estimateSpeechDurationMs(cue.text, { rate: 1.0, calibration: 1.0 });
          if (baseUnscaled > 0) {
            const observedRatio = Math.max(0.75, Math.min(1.45, elapsed / baseUnscaled));
            timerState.speechRateCalibration =
              0.7 * timerState.speechRateCalibration + 0.3 * observedRatio;
          }
          if (cue.kind === 'exercise-name' && timerState.speechDuckUntilWallMs > Date.now()) {
            timerState.speechDuckUntilWallMs = Date.now();
          }
        }
      };

      window.speechSynthesis.speak(utter);
    }
  } catch {}
}

function evaluateStepSpeechAtCurrentTime({ logOnly = false } = {}) {
  if (!timerState.isRunning || !dataService.isSpokenExerciseNamesEnabled()) return;
  const tracker = ensureStepSpeechTracker(timerState.currentStepIndex);
  if (!tracker.plan.hasSpeech) return;

  for (const cue of tracker.plan.cues) {
    if (
      !tracker.firedIds.has(cue.id) &&
      timerState.remainingMs <= cue.triggerRemainingMs &&
      (logOnly || timerState.remainingMs > cue.minRemainingMs)
    ) {
      tracker.firedIds.add(cue.id);
      speakTimerCue(cue, timerState.currentStepIndex, { logOnly });
    }
  }
}

function computeSteadyPulseGainScale(stepIndex, nextSec) {
  if (!dataService.isSpokenExerciseNamesEnabled()) {
    timerState.consecutiveDuckedPulses = 0;
    return 1.0;
  }
  const tracker = ensureStepSpeechTracker(stepIndex);
  if (!tracker.plan.hasSpeech || tracker.plan.mode !== 'transition-ducked') {
    timerState.consecutiveDuckedPulses = 0;
    return 1.0;
  }

  const inFinalCountdown = nextSec <= 3 && nextSec >= 1;
  const nameWindow = tracker.plan.duckWindowsMs.find(w => w.reason === 'exercise-name');
  const withinNameTimeline = Boolean(
    nameWindow &&
      timerState.remainingMs <= nameWindow.startRemainingMs &&
      timerState.remainingMs >= nameWindow.endRemainingMs
  );
  const inExerciseNameSpeech =
    tracker.firedIds.has('transition-exercise-name') &&
    withinNameTimeline &&
    timerState.speechDuckUntilWallMs > Date.now();

  const isDucked = inFinalCountdown || inExerciseNameSpeech;
  if (isDucked) {
    timerState.consecutiveDuckedPulses += 1;
    return getTransitionPulseGainScale({
      isDucked: true,
      consecutiveDuckedCount: timerState.consecutiveDuckedPulses
    });
  }

  timerState.consecutiveDuckedPulses = 0;
  return 1.0;
}

function startTimerSessionKeepAlive() {
  unlockAudioFromUserGesture();
  configureAmbientAudioSession();
  requestScreenWakeLock();
}

function stopTimerSessionKeepAlive({ allowCompletionTail = false } = {}) {
  if (allowCompletionTail) {
    scheduleIdleAudioSuspend(880);
  } else {
    suspendAudioContextNow();
  }
  releaseScreenWakeLock();
}

/**
 * Play or log one of the distinct timer sound cues as a short ambient WebAudio burst:
 * - 'work-start': bright rising double bell ding when starting an exercise block
 * - 'rest-start': warm descending two-tone chime when starting a rest block
 * - 'transition-pulse': steady light sound during a short transition / 10s countdown block
 * - 'workout-complete': 3-note completion fanfare
 * Automatically suspends `sharedAudioCtx` right after the chime ends so silent intervals
 * have zero active audio stream and background music/podcasts/audiobooks never pause.
 */
function playTimerSoundCue(
  cueType,
  stepIndex = timerState.currentStepIndex,
  { gainScale = 1.0, logOnly = false } = {}
) {
  const profile = TIMER_SOUND_PROFILES[cueType] || TIMER_SOUND_PROFILES['transition-pulse'];
  const step = timerState.steps?.[stepIndex] || null;
  const effectiveGainScale = Number((Number(gainScale) || 1.0).toFixed(3));

  timerState.soundLog.push({
    cueType: profile.id,
    stepIndex,
    stepType: step?.type || null,
    remainingSeconds: timerState.remainingSeconds,
    gainScale: effectiveGainScale,
    ducked: effectiveGainScale < 0.99,
    timestamp: Date.now()
  });
  if (timerState.soundLog.length > 300) {
    timerState.soundLog.shift();
  }

  if (logOnly) {
    return;
  }

  configureAmbientAudioSession();

  let maxNoteEndSec = 0.08;
  for (const note of profile.notes) {
    const endSec = note.startSec + note.durationSec;
    if (endSec > maxNoteEndSec) maxNoteEndSec = endSec;
  }

  // Keep context open across consecutive 1s transition ticks, but auto-suspend (~200ms)
  // right after standalone work-start, rest-start, or workout-complete chimes finish.
  const idlePadSec =
    profile.id === 'transition-pulse' && timerState.isRunning && timerState.remainingSeconds > 1
      ? 1.18
      : 0.20;
  const holdMs = Math.ceil((maxNoteEndSec + idlePadSec) * 1000);
  const allowWhenStopped = profile.id === 'workout-complete';

  try {
    const ctx = ensureSharedAudioContext({ autoResume: false });
    if (!ctx) return;

    const emitNotes = ({ isReplay = false } = {}) => {
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') return;
      const activeCtx = sharedAudioCtx;
      scheduleSoundProfileOnContext(
        activeCtx,
        profile,
        activeCtx.currentTime + 0.008,
        effectiveGainScale
      );
      audioDiagnostics.webAudioDingCount += 1;
      scheduleIdleAudioSuspend(holdMs, {
        replaceHold: profile.id !== 'transition-pulse' && !activeSpeechBufferSource
      });
      if (!isReplay && !allowWhenStopped) {
        armWebAudioClockWatchdog(activeCtx, () => emitNotes({ isReplay: true }));
      }
    };

    scheduleIdleAudioSuspend(holdMs + simulatedDelayedResumeMs, {
      replaceHold: profile.id !== 'transition-pulse' && !activeSpeechBufferSource
    });
    if (ctx.state === 'running' && simulatedDelayedResumeMs <= 0) {
      emitNotes();
    } else {
      resumeContextForCue(ctx, () => emitNotes(), { allowWhenStopped });
    }
  } catch {}
}

function advanceTimerToNow() {
  if (!timerState.isRunning) return;

  const now = Date.now();
  if (!lastTimerLoopTickWallMs) {
    lastTimerLoopTickWallMs = now;
  }

  let deltaMs = Math.max(0, now - lastTimerLoopTickWallMs);
  lastTimerLoopTickWallMs = now;
  if (deltaMs === 0) return;

  let stepChangedOrSecondTicked = false;

  // Advance across one or more steps using wall-clock elapsed time so switching to another app
  // never pauses or slows the workout timer
  while (deltaMs > 0 && timerState.isRunning) {
    const currentStep = timerState.steps[timerState.currentStepIndex];
    if (!currentStep) {
      stopTimerLoop();
      break;
    }

    if (deltaMs < timerState.remainingMs) {
      const prevSec = timerState.remainingSeconds;
      timerState.remainingMs = Math.max(0, timerState.remainingMs - deltaMs);
      deltaMs = 0;
      const nextSec = Math.ceil(timerState.remainingMs / 1000);
      if (nextSec !== prevSec) {
        timerState.remainingSeconds = nextSec;
        stepChangedOrSecondTicked = true;
      }
      evaluateStepSpeechAtCurrentTime();
      if (nextSec !== prevSec && shouldPlaySteadyTransitionPulse(currentStep) && nextSec >= 1) {
        const pulseGainScale = computeSteadyPulseGainScale(timerState.currentStepIndex, nextSec);
        playTimerSoundCue('transition-pulse', timerState.currentStepIndex, {
          gainScale: pulseGainScale
        });
      }
    } else {
      // Flush any unfired speech logs on the finishing step before advancing
      deltaMs -= timerState.remainingMs;
      timerState.remainingMs = 0;
      evaluateStepSpeechAtCurrentTime({ logOnly: true });

      if (timerState.currentStepIndex < timerState.steps.length - 1) {
        cancelActiveWebAudioSpeech();
        timerState.currentStepIndex += 1;
        resetActiveStepSpeechState();
        const nextStep = timerState.steps[timerState.currentStepIndex];
        const nextDur = nextStep.duration;
        timerState.remainingSeconds = nextDur;
        timerState.remainingMs = nextDur * 1000;
        stepChangedOrSecondTicked = true;

        const isHistoricalCatchup = deltaMs > 1200;
        playTimerSoundCue(getStepStartSoundType(nextStep), timerState.currentStepIndex, {
          gainScale: 1.0,
          logOnly: isHistoricalCatchup
        });
        evaluateStepSpeechAtCurrentTime({ logOnly: isHistoricalCatchup });
      } else {
        // Timer finished -> full grey (0% fill)
        timerState.remainingSeconds = 0;
        timerState.remainingMs = 0;
        deltaMs = 0;
        stepChangedOrSecondTicked = true;
        playTimerSoundCue('workout-complete', timerState.currentStepIndex, {
          gainScale: 1.0
        });
        stopTimerLoop({ allowCompletionTail: true });
        showToast('Timer complete!');
      }
    }
  }

  lastExpectedRemainingMs = timerState.isRunning ? timerState.remainingMs : null;

  if (stepChangedOrSecondTicked) {
    renderTimerExecutionView();
  } else if (timerState.isRunning) {
    const currentStep = timerState.steps[timerState.currentStepIndex];
    const totalMs = Math.max(1000, (currentStep?.duration || 1) * 1000);
    const pct = Math.max(0, Math.min(100, (timerState.remainingMs / totalMs) * 100));
    const stageFill = document.getElementById('timerStageFill');
    if (stageFill) {
      stageFill.style.height = `${pct}%`;
    }
  }
}

function handleAppLifecycleSync() {
  if (!isDocumentHidden()) {
    configureAmbientAudioSession();
  }
  if (!timerState.isRunning) return;

  // Never pause when switching to another app; immediately catch up wall-clock time
  advanceTimerToNow();
  if (!timerState.isRunning) return;

  if (!isDocumentHidden()) {
    configureAmbientAudioSession();
    if (
      sharedAudioCtx &&
      sharedAudioCtx.state !== 'running' &&
      (Date.now() < audioActiveUntilWallMs ||
        Boolean(activeSpeechBufferSource) ||
        activeOscillatorNodes.size > 0)
    ) {
      scheduleForegroundAudioResumeRetries();
    }
    requestScreenWakeLock();
  }
}

function handleGestureAudioRecovery(e) {
  if (
    e?.target?.closest?.(
      '#timerStartPauseBtn, #timerPrevStepBtn, #timerNextStepBtn, #timerResetBtn, #closeTimerModalBtn'
    )
  ) {
    return;
  }
  if (!timerState.isRunning) return;
  if (audioCtxNeedsGestureRebuild || simulatedStalledAudioClock) {
    ensureSharedAudioContext({ fromUserGesture: true });
    if (
      Date.now() >= audioActiveUntilWallMs &&
      !activeSpeechBufferSource &&
      activeOscillatorNodes.size === 0
    ) {
      scheduleIdleAudioSuspend(120);
    }
  }
}

function handleStartButtonPreGesture() {
  configureAmbientAudioSession();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', handleAppLifecycleSync);
  document.addEventListener('pointerdown', handleGestureAudioRecovery, { passive: true });
  document.addEventListener('touchstart', handleGestureAudioRecovery, { passive: true });
}
if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', handleAppLifecycleSync);
  window.addEventListener('focus', handleAppLifecycleSync);
}
if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', () => {
    scheduleDebouncedRouteRecovery('devicechange');
  });
}

function toggleTimerPlayPause() {
  if (timerState.isRunning) {
    stopTimerLoop();
    renderTimerExecutionView();
    return;
  }

  audioLifecycleEpoch += 1;
  clearPendingAudioRecoveryTimers();

  // If the entire workout timer had finished at 00:00 on the final step, restart cleanly from Step 0
  if (
    timerState.steps.length > 0 &&
    timerState.currentStepIndex >= timerState.steps.length - 1 &&
    timerState.remainingSeconds <= 0 &&
    timerState.remainingMs <= 0
  ) {
    timerState.currentStepIndex = 0;
    const step0Dur = timerState.steps[0]?.duration || timerState.countdownDuration || 10;
    timerState.remainingSeconds = step0Dur;
    timerState.remainingMs = step0Dur * 1000;
    resetActiveStepSpeechState();
  }

  timerState.isRunning = true;
  if (
    typeof timerState.remainingMs !== 'number' ||
    timerState.remainingMs <= 0 ||
    Math.ceil(timerState.remainingMs / 1000) !== timerState.remainingSeconds
  ) {
    const startDur =
      timerState.remainingSeconds > 0
        ? timerState.remainingSeconds
        : timerState.steps[timerState.currentStepIndex]?.duration || 10;
    timerState.remainingSeconds = startDur;
    timerState.remainingMs = startDur * 1000;
  }

  startTimerSessionKeepAlive();

  const initialStep = timerState.steps[timerState.currentStepIndex];
  let playedInitialCue = false;
  if (
    initialStep &&
    Math.abs(timerState.remainingMs - (initialStep.duration || 10) * 1000) < 80
  ) {
    resetActiveStepSpeechState();
    playTimerSoundCue(getStepStartSoundType(initialStep), timerState.currentStepIndex, {
      gainScale: 1.0
    });
    playedInitialCue = true;
  }
  evaluateStepSpeechAtCurrentTime();

  if (
    !playedInitialCue &&
    Date.now() >= audioActiveUntilWallMs &&
    !activeSpeechBufferSource &&
    activeOscillatorNodes.size === 0
  ) {
    scheduleIdleAudioSuspend(120);
  }

  lastTimerLoopTickWallMs = Date.now();
  lastExpectedRemainingMs = timerState.remainingMs;
  renderTimerExecutionView({ forceTimelineScroll: true });

  timerState.intervalId = setInterval(advanceTimerToNow, 50);
}

// ============================================================================
// Modal Controllers
// ============================================================================
function openModal(modalEl) {
  els.modalBackdrop.hidden = false;
  modalEl.hidden = false;
}

function closeAllModals() {
  els.modalBackdrop.hidden = true;
  els.exerciseModal.hidden = true;
  els.workoutTypeModal.hidden = true;
  els.swapModal.hidden = true;
  els.balanceModal.hidden = true;
  els.settingsModal.hidden = true;
  if (els.selectExercisesModal) els.selectExercisesModal.hidden = true;
}

function findExerciseById(exerciseId, roundIndex = null, slotIndex = null) {
  const fromCatalog = dataService.sheetData.exercises.find(e => e.id === exerciseId);
  if (fromCatalog) return fromCatalog;
  if (customWriteInRegistry.has(exerciseId)) {
    return customWriteInRegistry.get(exerciseId);
  }
  const wkState = dataService.getActiveProfile()?.activeWorkout;
  if (wkState && Array.isArray(wkState.rounds)) {
    if (roundIndex !== null && slotIndex !== null) {
      const slot = wkState.rounds[roundIndex]?.slots?.[slotIndex];
      const activeEx = getActiveSlotExercise(slot);
      if (activeEx && activeEx.id === exerciseId) {
        if (activeEx.isCustomWriteIn) customWriteInRegistry.set(activeEx.id, activeEx);
        return activeEx;
      }
    }
    for (const r of wkState.rounds) {
      for (const s of r.slots || []) {
        for (const opt of s.options || []) {
          if (opt && opt.id === exerciseId) {
            if (opt.isCustomWriteIn) customWriteInRegistry.set(opt.id, opt);
            return opt;
          }
        }
      }
    }
  }
  return null;
}

function openExerciseModal(exerciseId, roundIndex = null, slotIndex = null) {
  const ex = findExerciseById(exerciseId, roundIndex, slotIndex);
  if (!ex) return;

  currentSwapContext =
    roundIndex !== null && slotIndex !== null ? { roundIndex, slotIndex } : null;

  const enrich = ex.enrichment || {};
  const areaLabels = Object.entries(ex.bodyCategories || {})
    .filter(([, v]) => v === 'Pri')
    .map(([k]) => formatAreaUiName(k))
    .join(' · ');
  document.getElementById('exerciseModalCategory').textContent = ex.isCustomWriteIn
    ? 'CUSTOM WRITE-IN'
    : `${areaLabels ? `${areaLabels} · ` : ''}${ex.workoutCategory}`;
  document.getElementById('exerciseModalTitle').textContent = ex.name;

  const diagramImg = document.getElementById('exerciseModalDiagram');
  diagramImg.src = enrich.diagram || `./diagrams/${ex.id}.svg`;
  diagramImg.alt = `${ex.name} multi-frame movement diagram`;

  const priMuscles = SPECIFIC_MUSCLES.filter(m => ex.muscles?.[m] === 'Pri');
  const secMuscles = SPECIFIC_MUSCLES.filter(m => ex.muscles?.[m] === 'Sec');

  document.getElementById('exerciseModalBadges').innerHTML = ex.isCustomWriteIn
    ? [
        `<span class="mini-tag pri-muscle">Custom Write-In</span>`,
        `<span class="mini-tag">Equipment: ${ex.equipment}</span>`
      ].join('')
    : [
        ...priMuscles.map(m => `<span class="mini-tag pri-muscle">Primary: ${m}</span>`),
        ...secMuscles.map(m => `<span class="mini-tag sec-muscle">Secondary: ${m}</span>`),
        `<span class="mini-tag">Equipment: ${ex.equipment}</span>`
      ].join('');

  document.getElementById('exerciseModalSummary').textContent = enrich.summary || '';

  const stepsEl = document.getElementById('exerciseModalSteps');
  stepsEl.innerHTML = (enrich.steps || []).map(s => `<li>${s}</li>`).join('');

  document.getElementById('exerciseModalTip').textContent = enrich.formTip || '';

  document.getElementById('exerciseModalFooterActions').hidden = !currentSwapContext;
  openModal(els.exerciseModal);
}

function openWorkoutTypeModal(workoutNameOrId) {
  const wkState = dataService.getActiveProfile().activeWorkout;
  let wk = dataService.sheetData.workouts.find(
    w => w.name === workoutNameOrId || w.id === workoutNameOrId
  );
  if (!wk && wkState?.workout) {
    wk = wkState.workout;
  }
  if (!wk) {
    wk = dataService.sheetData.workouts[0];
  }

  const enrich = wk.enrichment || {};
  document.getElementById('workoutTypeModalCategory').textContent =
    `${wk.workoutCategory.toUpperCase()} FORMAT`;
  document.getElementById('workoutTypeModalTitle').textContent = wk.name;

  document.getElementById('workoutTypeModalPills').textContent =
    getConsolidatedWorkoutSubtitle({ workout: wk });

  document.getElementById('workoutTypeModalSummary').textContent = enrich.summary || '';

  document.getElementById('workoutTypeModalSteps').innerHTML = (enrich.howItWorks || [])
    .map(step => `<li>${step}</li>`)
    .join('');

  document.getElementById('workoutTypeModalTimer').textContent = enrich.timerStructure || '';
  document.getElementById('workoutTypeModalPacing').textContent = enrich.pacingTip || '';

  openModal(els.workoutTypeModal);
}

function openSwapModal(roundIndex, slotIndex) {
  currentSwapContext = { roundIndex, slotIndex };
  currentSwapShowAll = false;
  currentSwapMuscleFilter = 'All';
  currentSwapEquipmentFilter = 'All';

  const wkState = dataService.getActiveProfile().activeWorkout;
  const slot = wkState?.rounds?.[roundIndex]?.slots?.[slotIndex];
  const currentEx = getActiveSlotExercise(slot);

  document.getElementById('swapModalSlotLabel').textContent =
    `ROUND ${roundIndex + 1} · EXERCISE ${slotIndex + 1}`;
  document.getElementById('swapModalTitle').textContent =
    currentEx ? currentEx.name : 'Swap Exercise';

  const slotOptionsContainer = document.getElementById('swapSlotOptionsContainer');
  if (slot && slot.options && slot.options.length > 1) {
    slotOptionsContainer.hidden = false;
    slotOptionsContainer.innerHTML = `
      <div class="swap-slot-options-header">
        <span class="swap-slot-options-title">Slot Alternatives (${slot.options.length})</span>
        <button type="button" class="text-link-btn" id="restoreSlotPillsBtn">Show on Card</button>
      </div>
      <div class="swap-slot-options-pills">
        ${slot.options
          .map(
            (optEx, idx) => `
          <button
            type="button"
            class="swap-slot-pill ${idx === (slot.selectedOptionIndex || 0) ? 'active' : ''}"
            data-action="pick-original-option"
            data-option-index="${idx}"
          >
            ${idx + 1}. ${optEx.name}
          </button>`
          )
          .join('')}
      </div>
    `;
  } else if (slotOptionsContainer) {
    slotOptionsContainer.hidden = true;
    slotOptionsContainer.innerHTML = '';
  }

  document.getElementById('swapSearchInput').value = '';
  const swapWriteInInput = document.getElementById('swapWriteInInput');
  if (swapWriteInInput) swapWriteInInput.value = '';
  document.getElementById('swapFilterMatchingBtn').classList.add('active');
  document.getElementById('swapFilterAllBtn').classList.remove('active');

  renderSwapMuscleFilterBar();
  renderSwapExerciseList();
  openModal(els.swapModal);
}

function handleApplySwapWriteIn() {
  if (!currentSwapContext) return;
  const inputEl = document.getElementById('swapWriteInInput');
  const customEx = createCustomWriteInExercise(inputEl?.value || '');
  if (!customEx) {
    showToast('Type an exercise name first');
    return;
  }
  customWriteInRegistry.set(customEx.id, customEx);
  if (inputEl) inputEl.value = '';
  performSlotSwap(currentSwapContext.roundIndex, currentSwapContext.slotIndex, customEx, true);
  closeAllModals();
}

function renderSwapMuscleFilterBar() {
  renderMuscleFilterPills(
    document.getElementById('swapMuscleFilterBar'),
    currentSwapMuscleFilter,
    val => {
      currentSwapMuscleFilter = val;
      renderSwapMuscleFilterBar();
      renderSwapExerciseList();
    }
  );
  renderEquipmentFilterPills(
    document.getElementById('swapEquipmentFilterBar'),
    currentSwapEquipmentFilter,
    val => {
      currentSwapEquipmentFilter = val;
      renderSwapMuscleFilterBar();
      renderSwapExerciseList();
    }
  );
}

function renderSwapExerciseList() {
  if (!currentSwapContext) return;
  const profile = dataService.getActiveProfile();
  const wkState = profile.activeWorkout;
  const query = (document.getElementById('swapSearchInput').value || '').trim();

  const validBalancedCandidates = getValidReplacementCandidates({
    workoutState: wkState,
    roundIndex: currentSwapContext.roundIndex,
    slotIndex: currentSwapContext.slotIndex,
    sheetData: dataService.sheetData,
    excludedExerciseIds: profile.excludedExerciseIds || [],
    analyzeMuscleLoadFn: analyzeMuscleLoad
  });
  const balancedIds = new Set(validBalancedCandidates.map(e => e.id));
  const balancedRankMap = new Map(validBalancedCandidates.map((e, idx) => [e.id, idx]));

  let pool = [];
  if (currentSwapShowAll) {
    pool = [...dataService.sheetData.exercises];
  } else {
    // If user explicitly clicked a muscle or equipment filter pill in the Swap modal,
    // honor that explicit filter rather than locking to the active workout's Focus/Equipment
    const hasExplicitChip = currentSwapMuscleFilter !== 'All';
    const hasExplicitEquipChip = currentSwapEquipmentFilter !== 'All';
    const activeFocus = normalizeFocusWeights(wkState.inputs || {});
    const normWkEquip = normalizeEquipmentSelection(wkState.inputs || {});
    pool = filterEligibleExercises(dataService.sheetData.exercises, {
      workoutCategory: wkState.inputs.effectiveWorkoutCategory,
      bodyCategory: hasExplicitChip
        ? currentSwapMuscleFilter
        : deriveBodyCategoryFromFocus(activeFocus.weights, activeFocus.enabled),
      muscleGroup: hasExplicitChip ? currentSwapMuscleFilter : null,
      focusWeights: hasExplicitChip ? null : activeFocus.weights,
      focusEnabled: hasExplicitChip ? null : activeFocus.enabled,
      equipment: hasExplicitEquipChip ? 'Any' : normWkEquip.equipment,
      customEquipment: hasExplicitEquipChip ? null : normWkEquip.customEquipment,
      excludedExerciseIds: profile.excludedExerciseIds || []
    });
  }

  pool = filterExercisesByMuscleAndQuery(pool, {
    muscleFilter: currentSwapMuscleFilter,
    equipmentFilter: currentSwapEquipmentFilter,
    query
  });

  pool.sort((a, b) => {
    const aBal = balancedIds.has(a.id) ? 1 : 0;
    const bBal = balancedIds.has(b.id) ? 1 : 0;
    if (aBal !== bBal) return bBal - aBal;
    if (SPECIFIC_MUSCLES.includes(currentSwapMuscleFilter)) {
      const aPri = a.muscles?.[currentSwapMuscleFilter] === 'Pri' ? 1 : 0;
      const bPri = b.muscles?.[currentSwapMuscleFilter] === 'Pri' ? 1 : 0;
      if (aPri !== bPri) return bPri - aPri;
    }
    if (aBal && bBal) {
      return (balancedRankMap.get(a.id) ?? 999) - (balancedRankMap.get(b.id) ?? 999);
    }
    return 0;
  });

  const listEl = document.getElementById('swapExerciseList');
  if (pool.length === 0) {
    listEl.innerHTML = `<p class="settings-help">No matching exercises found. Tap "All Exercises" to browse all ${dataService.sheetData.exercises.length} movements.</p>`;
    return;
  }

  listEl.innerHTML = pool
    .map(ex => {
      const pri = SPECIFIC_MUSCLES.filter(m => ex.muscles?.[m] === 'Pri').join(', ');
      const isBalanced = balancedIds.has(ex.id);
      return `
      <button type="button" class="swap-option-item" data-action="confirm-swap" data-exercise-id="${ex.id}">
        <div>
          <div class="swap-option-title">${ex.name}</div>
          <div class="swap-option-meta">${pri} · ${ex.equipment}</div>
        </div>
        <span class="swap-badge ${isBalanced ? 'balanced' : ''}">${isBalanced ? 'Balanced' : 'Select'}</span>
      </button>`;
    })
    .join('');
}

function openBalanceModal(warningId) {
  if (!currentAnalysis) return;
  const warning = currentAnalysis.warnings.find(w => w.id === warningId);
  if (!warning) return;

  currentBalanceWarningId = warningId;

  document.getElementById('balanceModalTitle').textContent =
    `Balance Round ${warning.roundNumber} (${warning.muscle})`;
  document.getElementById('balanceModalDescription').textContent =
    `${warning.message} Select an alternative to replace "${warning.targetExercise.name}":`;

  const listEl = document.getElementById('balanceRecommendationsList');
  listEl.innerHTML = warning.recommendations
    .map(
      rec => `
      <button
        type="button"
        class="swap-option-item"
        data-action="apply-balance-choice"
        data-warning-id="${warning.id}"
        data-exercise-id="${rec.exercise.id}"
      >
        <div>
          <div class="swap-option-title">${rec.exercise.name}</div>
          <div class="swap-option-meta">${rec.reason} · ${rec.exercise.equipment}</div>
        </div>
        <span class="swap-badge balanced">Swap</span>
      </button>`
    )
    .join('');

  openModal(els.balanceModal);
}

function dismissWarning(warningId) {
  const profile = dataService.getActiveProfile();
  const wkState = profile.activeWorkout;
  if (!wkState || !warningId) return;

  if (!Array.isArray(wkState.dismissedWarnings)) {
    wkState.dismissedWarnings = [];
  }
  if (!wkState.dismissedWarnings.includes(warningId)) {
    wkState.dismissedWarnings.push(warningId);
  }
  dataService.saveProfilesToStorage();
  renderActiveWorkout();
  showToast('Overload warning dismissed');
}

// ============================================================================
// Select X Exercises (Custom Exercise Picker & Auto-Slotter) Modal
// ============================================================================
function openSelectExercisesModal() {
  const profile = dataService.getActiveProfile();
  const inputs = getSelectedInputs();
  const target = getTargetExerciseCount(
    dataService.sheetData,
    inputs,
    profile.activeWorkout?.workout
  );

  targetCustomWorkout = target.workout;
  targetCustomExerciseCount = target.count;
  selectedCustomExerciseIds = [];
  currentSelectShowAll = false;
  currentSelectMuscleFilter = 'All';
  currentSelectEquipmentFilter = 'All';

  document.getElementById('selectExercisesEyebrow').textContent =
    `CUSTOM WORKOUT · ${target.workout.name.toUpperCase()}`;
  document.getElementById('selectExercisesSearchInput').value = '';
  const selectWriteInInput = document.getElementById('selectWriteInInput');
  if (selectWriteInInput) selectWriteInInput.value = '';
  document.getElementById('selectFilterMatchingBtn').classList.add('active');
  document.getElementById('selectFilterAllBtn').classList.remove('active');

  renderSelectExercisesMuscleFilterBar();
  renderSelectExercisesModalContent();
  openModal(els.selectExercisesModal);
}

function handleAddSelectWriteIn() {
  const inputEl = document.getElementById('selectWriteInInput');
  const customEx = createCustomWriteInExercise(inputEl?.value || '');
  if (!customEx) {
    showToast('Type an exercise name first');
    return;
  }
  customWriteInRegistry.set(customEx.id, customEx);
  if (!selectedCustomExerciseIds.includes(customEx.id)) {
    if (selectedCustomExerciseIds.length >= targetCustomExerciseCount) {
      showToast(`Already selected ${targetCustomExerciseCount} exercises`);
      return;
    }
    selectedCustomExerciseIds.push(customEx.id);
  }
  if (inputEl) inputEl.value = '';
  renderSelectExercisesModalContent();
  showToast(`Added ${customEx.name}`);
}

function renderSelectExercisesMuscleFilterBar() {
  renderMuscleFilterPills(
    document.getElementById('selectExercisesMuscleFilterBar'),
    currentSelectMuscleFilter,
    val => {
      currentSelectMuscleFilter = val;
      renderSelectExercisesMuscleFilterBar();
      renderSelectExercisesModalContent();
    }
  );
  renderEquipmentFilterPills(
    document.getElementById('selectExercisesEquipmentFilterBar'),
    currentSelectEquipmentFilter,
    val => {
      currentSelectEquipmentFilter = val;
      renderSelectExercisesMuscleFilterBar();
      renderSelectExercisesModalContent();
    }
  );
}

function renderSelectExercisesModalContent() {
  const profile = dataService.getActiveProfile();
  const inputs = getSelectedInputs();
  const count = selectedCustomExerciseIds.length;
  const needed = targetCustomExerciseCount;

  document.getElementById('selectExercisesModalTitle').textContent =
    `Select ${needed} Exercises (${count}/${needed})`;

  const confirmBtn = document.getElementById('confirmSelectExercisesBtn');
  confirmBtn.textContent =
    count === needed
      ? `Auto-Slot ${needed} Exercises`
      : count > 0
      ? `Auto-Fill & Slot (${count}/${needed} Picked)`
      : `Select ${needed} Exercises (0/${needed})`;

  // Summarize distribution of selected exercises so far
  const exMap = new Map(dataService.sheetData.exercises.map(e => [e.id, e]));
  customWriteInRegistry.forEach((val, key) => {
    exMap.set(key, val);
  });
  const selectedObjs = selectedCustomExerciseIds.map(id => exMap.get(id)).filter(Boolean);
  const distEl = document.getElementById('selectExercisesDistributionText');
  if (selectedObjs.length === 0) {
    distEl.textContent = `Pick ${needed} exercises; the app will auto-slot them across rounds to balance muscle groups.`;
  } else {
    const muscleCounts = {};
    selectedObjs.forEach(e => {
      const pm = e.isCustomWriteIn ? 'Write-In' : getPrimaryMuscle(e) || getPrimaryBodyArea(e);
      muscleCounts[pm] = (muscleCounts[pm] || 0) + 1;
    });
    const summaryStr = Object.entries(muscleCounts)
      .map(([m, c]) => `${m}: ${c}`)
      .join(' · ');
    distEl.textContent = `Selected (${count}/${needed}): ${summaryStr}`;
  }

  const query = (document.getElementById('selectExercisesSearchInput').value || '').trim();
  let pool = [];
  if (currentSelectShowAll) {
    pool = [...dataService.sheetData.exercises];
  } else {
    const hasExplicitChip = currentSelectMuscleFilter !== 'All';
    const hasExplicitEquipChip = currentSelectEquipmentFilter !== 'All';
    pool = filterEligibleExercises(dataService.sheetData.exercises, {
      workoutCategory: inputs.workoutCategory,
      bodyCategory: hasExplicitChip ? currentSelectMuscleFilter : inputs.bodyCategory,
      muscleGroup: hasExplicitChip ? currentSelectMuscleFilter : null,
      focusWeights: hasExplicitChip ? null : inputs.focusWeights,
      focusEnabled: hasExplicitChip ? null : inputs.focusEnabled,
      equipment: hasExplicitEquipChip ? 'Any' : inputs.equipment,
      customEquipment: hasExplicitEquipChip ? null : inputs.customEquipment,
      excludedExerciseIds: profile.excludedExerciseIds || []
    });
  }

  pool = filterExercisesByMuscleAndQuery(pool, {
    muscleFilter: currentSelectMuscleFilter,
    equipmentFilter: currentSelectEquipmentFilter,
    query
  });

  const selectedSet = new Set(selectedCustomExerciseIds);
  const customWriteIns = Array.from(customWriteInRegistry.values())
    .filter(
      ex =>
        selectedSet.has(ex.id) ||
        (query.length > 0 && ex.name.toLowerCase().includes(query.toLowerCase()))
    )
    .sort((a, b) => {
      const aSel = selectedSet.has(a.id) ? 0 : 1;
      const bSel = selectedSet.has(b.id) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return selectedCustomExerciseIds.indexOf(a.id) - selectedCustomExerciseIds.indexOf(b.id);
    });
  if (customWriteIns.length > 0) {
    const existingPoolIds = new Set(pool.map(e => e.id));
    pool = [...customWriteIns.filter(e => !existingPoolIds.has(e.id)), ...pool];
  }

  const listEl = document.getElementById('selectExercisesList');
  if (pool.length === 0) {
    listEl.innerHTML = `<p class="settings-help">No matching exercises found. Tap "All Exercises" to browse all ${dataService.sheetData.exercises.length} movements.</p>`;
    return;
  }

  listEl.innerHTML = pool
    .map(ex => {
      const isSelected = selectedSet.has(ex.id);
      const orderNum = isSelected ? selectedCustomExerciseIds.indexOf(ex.id) + 1 : null;
      const pri = SPECIFIC_MUSCLES.filter(m => ex.muscles?.[m] === 'Pri').join(', ');
      const area = getPrimaryBodyArea(ex);
      const metaText = ex.isCustomWriteIn
        ? `Custom Write-In · ${ex.equipment}`
        : `${area} (${pri}) · ${ex.equipment}`;
      return `
        <button
          type="button"
          class="swap-option-item ${isSelected ? 'selected-exercise-item' : ''}"
          data-action="toggle-custom-select-exercise"
          data-exercise-id="${ex.id}"
        >
          <div>
            <div class="swap-option-title">${ex.name}</div>
            <div class="swap-option-meta">${metaText}</div>
          </div>
          <span class="swap-badge ${isSelected ? 'selected-badge' : ''}">
            ${isSelected ? `✓ #${orderNum}` : 'Select'}
          </span>
        </button>
      `;
    })
    .join('');
}

function openSettingsModal() {
  currentExclusionMuscleFilter = 'All';
  currentExclusionEquipmentFilter = 'All';
  renderSettingsModalContent();
  openModal(els.settingsModal);
}

function renderSettingsModalContent() {
  const profile = dataService.getActiveProfile();
  const spokenEnabled = dataService.isSpokenExerciseNamesEnabled();
  const spokenToggle = document.getElementById('spokenExerciseNamesToggle');
  if (spokenToggle) {
    spokenToggle.classList.toggle('is-on', spokenEnabled);
    spokenToggle.setAttribute('aria-checked', String(spokenEnabled));
  }

  document.querySelectorAll('[data-options-count]').forEach(btn => {
    const count = Number(btn.getAttribute('data-options-count'));
    btn.classList.toggle('active', count === (profile.optionsPerSlot || 1));
  });

  renderMuscleFilterPills(
    document.getElementById('exclusionMuscleFilterBar'),
    currentExclusionMuscleFilter,
    val => {
      currentExclusionMuscleFilter = val;
      renderSettingsModalContent();
    }
  );
  renderEquipmentFilterPills(
    document.getElementById('exclusionEquipmentFilterBar'),
    currentExclusionEquipmentFilter,
    val => {
      currentExclusionEquipmentFilter = val;
      renderSettingsModalContent();
    }
  );

  renderExclusionChecklist();
  renderSavedTimersInSettings();
}

function renderSavedTimersInSettings() {
  const container = document.getElementById('savedTimersSettingsList');
  if (!container) return;
  const pinnedTimers = dataService
    .getSavedTimers()
    .filter(t => t.showInSettings !== false);

  if (pinnedTimers.length === 0) {
    container.innerHTML = '';
    container.hidden = true;
    return;
  }

  container.hidden = false;
  container.innerHTML = pinnedTimers
    .map(
      t => `
      <div class="saved-timer-settings-item" data-saved-timer-id="${escapeHtml(t.id)}">
        <button
          type="button"
          class="easter-egg-btn saved-timer-open-btn"
          data-action="open-saved-timer"
          data-saved-timer-id="${escapeHtml(t.id)}"
        >
          ${escapeHtml(t.name)}
        </button>
        <button
          type="button"
          class="saved-timer-delete-icon-btn"
          data-action="delete-saved-timer"
          data-saved-timer-id="${escapeHtml(t.id)}"
          aria-label="Delete ${escapeHtml(t.name)}"
          title="Delete saved timer"
        >✕</button>
      </div>`
    )
    .join('');
}

function renderExclusionChecklist() {
  const profile = dataService.getActiveProfile();
  const excludedSet = new Set(profile.excludedExerciseIds || []);
  const query = (document.getElementById('exclusionSearchInput').value || '').trim();

  const exercises = filterExercisesByMuscleAndQuery(dataService.sheetData.exercises, {
    muscleFilter: currentExclusionMuscleFilter,
    equipmentFilter: currentExclusionEquipmentFilter,
    query
  });

  const container = document.getElementById('exclusionChecklist');
  container.innerHTML = exercises
    .map(ex => {
      const isExcluded = excludedSet.has(ex.id);
      const pri = getPrimaryMuscle(ex);
      return `
        <label class="exclusion-row ${isExcluded ? 'is-excluded' : ''}">
          <span>${ex.name} <small style="color:var(--text-muted)">(${pri ? `${pri} · ` : ''}${ex.equipment})</small></span>
          <input
            type="checkbox"
            data-action="toggle-exclusion"
            data-exercise-id="${ex.id}"
            ${!isExcluded ? 'checked' : ''}
          />
        </label>
      `;
    })
    .join('');
}

function weightsDiffer(a, b) {
  return (
    Math.abs((a?.['Upper Body'] || 0) - (b?.['Upper Body'] || 0)) > 1e-4 ||
    Math.abs((a?.['Core'] || 0) - (b?.['Core'] || 0)) > 1e-4 ||
    Math.abs((a?.['Legs'] || 0) - (b?.['Legs'] || 0)) > 1e-4
  );
}

function bindFocusSliderEvents() {
  if (!els.focusSliderSection || !els.focusBarTrack) return;

  // 0. Reset Focus button (1/3 Upper Body, 1/3 Core, 1/3 Lower Body — staged until Generate Workout or Select X Exercises)
  if (els.resetFocusBtn) {
    els.resetFocusBtn.addEventListener('click', () => {
      focusState = resetFocusState();
      renderFocusSliderUI();
    });
  }

  // Double-clicking a slider handle also resets Focus to 1/3 each
  els.focusBarTrack.addEventListener('dblclick', e => {
    if (!e.target.closest('[data-handle-index]')) return;
    focusState = resetFocusState();
    renderFocusSliderUI();
  });

  // 1. Tapping Upper Body, Core, or Lower Body label toggles deselection/reselection
  //    (updates Focus UI only; workout does not change until user taps Generate Workout or Select X Exercises)
  els.focusSliderSection.addEventListener('click', e => {
    const labelBtn = e.target.closest('[data-focus-area]');
    if (!labelBtn) return;
    const area = labelBtn.getAttribute('data-focus-area');
    const result = toggleFocusAreaState(focusState.weights, focusState.enabled, area);
    if (result.blockedLastActive) {
      showToast('Keep at least one body area active');
      return;
    }
    if (result.changed) {
      focusState = { weights: result.weights, enabled: result.enabled };
      renderFocusSliderUI();
    }
  });

  // 2. Dragging slider handles or tapping on the 3-color bar track
  let dragSession = null;

  function getTrackFraction(clientX) {
    const rect = els.focusBarTrack.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }

  els.focusBarTrack.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button !== 0) return;
    const { handles } = computeFocusSliderPositions(focusState.weights, focusState.enabled);
    if (handles.length === 0) return;

    e.preventDefault();
    const rawFrac = getTrackFraction(e.clientX);
    const thumbEl = e.target.closest('[data-handle-index]');

    let handleIndex = null;
    let isOverlappingAmbiguous = false;
    let overlapPos = 0;

    if (handles.length === 1) {
      handleIndex = 0;
    } else if (Math.abs(handles[0].position - handles[1].position) < 0.005) {
      overlapPos = handles[0].position;
      if (!thumbEl && Math.abs(rawFrac - overlapPos) > 0.015) {
        handleIndex = rawFrac < overlapPos ? 0 : 1;
      } else {
        isOverlappingAmbiguous = true;
        handleIndex = 0;
      }
    } else if (thumbEl) {
      handleIndex = Number(thumbEl.getAttribute('data-handle-index')) || 0;
    } else {
      const d0 = Math.abs(rawFrac - handles[0].position);
      const d1 = Math.abs(rawFrac - handles[1].position);
      handleIndex = d0 <= d1 ? 0 : 1;
    }

    dragSession = {
      pointerId: e.pointerId,
      initialWeights: { ...focusState.weights },
      startWeights: { ...focusState.weights },
      handleIndex,
      isOverlappingAmbiguous,
      overlapPos
    };

    els.focusBarTrack.classList.add('is-dragging');
    try {
      els.focusBarTrack.setPointerCapture(e.pointerId);
    } catch {}

    // If user tapped directly on the track away from an ambiguous overlap, snap immediately
    if (!thumbEl && !isOverlappingAmbiguous) {
      const updated = updateFocusFromHandleDrag(
        dragSession.startWeights,
        focusState.enabled,
        dragSession.handleIndex,
        rawFrac
      );
      focusState.weights = updated.weights;
    }
    renderFocusSliderUI(dragSession.handleIndex);
  });

  els.focusBarTrack.addEventListener('pointermove', e => {
    if (!dragSession || e.pointerId !== dragSession.pointerId) return;
    const rawFrac = getTrackFraction(e.clientX);

    if (dragSession.isOverlappingAmbiguous) {
      if (Math.abs(rawFrac - dragSession.overlapPos) < 0.012) return;
      dragSession.handleIndex = rawFrac < dragSession.overlapPos ? 0 : 1;
      dragSession.isOverlappingAmbiguous = false;
    }

    const updated = updateFocusFromHandleDrag(
      dragSession.startWeights,
      focusState.enabled,
      dragSession.handleIndex,
      rawFrac
    );
    focusState.weights = updated.weights;
    renderFocusSliderUI(dragSession.handleIndex);
  });

  function finishFocusDrag(e) {
    if (!dragSession || (e && e.pointerId !== dragSession.pointerId)) return;
    dragSession = null;
    els.focusBarTrack.classList.remove('is-dragging');
    try {
      if (e && els.focusBarTrack.hasPointerCapture?.(e.pointerId)) {
        els.focusBarTrack.releasePointerCapture(e.pointerId);
      }
    } catch {}
    renderFocusSliderUI(null);
  }

  els.focusBarTrack.addEventListener('pointerup', finishFocusDrag);
  els.focusBarTrack.addEventListener('pointercancel', finishFocusDrag);

  // 3. Keyboard arrow accessibility along FOCUS_SNAP_STEPS
  //    (updates Focus UI only; workout does not change until user taps Generate Workout)
  els.focusBarTrack.addEventListener('keydown', e => {
    const thumb = e.target.closest('[data-handle-index]');
    if (!thumb) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      return;
    }
    e.preventDefault();
    const handleIndex = Number(thumb.getAttribute('data-handle-index')) || 0;
    const { handles } = computeFocusSliderPositions(focusState.weights, focusState.enabled);
    const h = handles[handleIndex];
    if (!h) return;

    let currentStepIdx = 0;
    let bestDiff = Infinity;
    FOCUS_SNAP_STEPS.forEach((stepVal, idx) => {
      const diff = Math.abs(stepVal - h.position);
      if (diff < bestDiff) {
        bestDiff = diff;
        currentStepIdx = idx;
      }
    });

    let nextIdx = currentStepIdx;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      nextIdx = Math.max(0, currentStepIdx - 1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      nextIdx = Math.min(FOCUS_SNAP_STEPS.length - 1, currentStepIdx + 1);
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = FOCUS_SNAP_STEPS.length - 1;
    }

    const updated = updateFocusFromHandleDrag(
      focusState.weights,
      focusState.enabled,
      handleIndex,
      FOCUS_SNAP_STEPS[nextIdx]
    );
    focusState.weights = updated.weights;
    renderFocusSliderUI(null);
  });
}

// ============================================================================
// Event Listeners
// ============================================================================
function bindEvents() {
  els.generateWorkoutBtn.addEventListener('click', () => {
    handleGenerateWorkout(true);
    setGeneratorSettingsCollapsed(true);
  });

  if (els.toggleInputsCollapseBtn) {
    els.toggleInputsCollapseBtn.addEventListener('click', () => {
      setGeneratorSettingsCollapsed(!isGeneratorSettingsCollapsed);
    });
  }

  bindFocusSliderEvents();

  // Stage top menu dropdown selections without updating the active workout until
  // the user hits Generate Workout or Select X Exercises
  els.workoutCategorySelect.addEventListener('change', () => {
    const cat = els.workoutCategorySelect.value;
    const curType = els.workoutTypeSelect.value;
    if (cat !== 'Either' && curType !== 'Random') {
      const wk = dataService.sheetData.workouts.find(w => w.name === curType);
      if (wk && wk.workoutCategory !== cat) {
        els.workoutTypeSelect.value = 'Random';
      }
    }
    updateSelectExercisesButtonLabel();
  });

  els.equipmentSelect.addEventListener('change', () => {
    renderCustomEquipmentUI();
    updateSelectExercisesButtonLabel();
  });

  if (els.customEquipmentGrid) {
    els.customEquipmentGrid.addEventListener('click', e => {
      const chip = e.target.closest('[data-custom-equip]');
      if (!chip) return;
      const equipId = chip.getAttribute('data-custom-equip');
      const checkedSet = new Set(customEquipmentState);
      if (checkedSet.has(equipId)) {
        if (checkedSet.size <= 1) {
          showToast('Keep at least one item checked (or select Nothing)');
          return;
        }
        checkedSet.delete(equipId);
      } else {
        checkedSet.add(equipId);
      }
      customEquipmentState = ALL_EQUIPMENT_TYPES.filter(t => checkedSet.has(t));
      renderCustomEquipmentUI();
      updateSelectExercisesButtonLabel();
    });
  }

  if (els.customEquipAllBtn) {
    els.customEquipAllBtn.addEventListener('click', () => {
      customEquipmentState = [...ALL_EQUIPMENT_TYPES];
      renderCustomEquipmentUI();
      updateSelectExercisesButtonLabel();
    });
  }

  if (els.customEquipClearBtn) {
    els.customEquipClearBtn.addEventListener('click', () => {
      customEquipmentState = ['Nothing'];
      renderCustomEquipmentUI();
      updateSelectExercisesButtonLabel();
    });
  }

  els.workoutTypeSelect.addEventListener('change', () => {
    const val = els.workoutTypeSelect.value;
    if (val !== 'Random') {
      const wk = dataService.sheetData.workouts.find(w => w.name === val);
      if (wk) {
        els.workoutCategorySelect.value = wk.workoutCategory;
      }
    }
    updateSelectExercisesButtonLabel();
  });

  // Select X Exercises Modal
  els.selectExercisesBtn.addEventListener('click', () => {
    openSelectExercisesModal();
    setGeneratorSettingsCollapsed(true);
  });

  document.getElementById('selectExercisesSearchInput').addEventListener('input', () => {
    renderSelectExercisesModalContent();
  });

  document.getElementById('selectFilterMatchingBtn').addEventListener('click', () => {
    currentSelectShowAll = false;
    document.getElementById('selectFilterMatchingBtn').classList.add('active');
    document.getElementById('selectFilterAllBtn').classList.remove('active');
    renderSelectExercisesModalContent();
  });

  document.getElementById('selectFilterAllBtn').addEventListener('click', () => {
    currentSelectShowAll = true;
    document.getElementById('selectFilterAllBtn').classList.add('active');
    document.getElementById('selectFilterMatchingBtn').classList.remove('active');
    renderSelectExercisesModalContent();
  });

  document.getElementById('clearSelectedExercisesBtn').addEventListener('click', () => {
    selectedCustomExerciseIds = [];
    renderSelectExercisesModalContent();
  });

  document.getElementById('autoFillRemainingBtn').addEventListener('click', () => {
    const inputs = getSelectedInputs();
    const resolvedSelected = selectedCustomExerciseIds.map(
      id => customWriteInRegistry.get(id) || id
    );
    const filled = pickAutoFillExercises(
      dataService.sheetData,
      inputs,
      resolvedSelected,
      targetCustomExerciseCount
    );
    filled.forEach(ex => {
      if (ex?.isCustomWriteIn) customWriteInRegistry.set(ex.id, ex);
    });
    selectedCustomExerciseIds = filled.map(ex => ex.id);
    renderSelectExercisesModalContent();
  });

  const selectWriteInBtn = document.getElementById('selectWriteInBtn');
  if (selectWriteInBtn) {
    selectWriteInBtn.addEventListener('click', handleAddSelectWriteIn);
  }
  const selectWriteInInput = document.getElementById('selectWriteInInput');
  if (selectWriteInInput) {
    selectWriteInInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAddSelectWriteIn();
      }
    });
  }

  document.getElementById('selectExercisesList').addEventListener('click', e => {
    const btn = e.target.closest('[data-action="toggle-custom-select-exercise"]');
    if (!btn) return;
    const exId = btn.getAttribute('data-exercise-id');
    const existingIdx = selectedCustomExerciseIds.indexOf(exId);
    if (existingIdx !== -1) {
      selectedCustomExerciseIds.splice(existingIdx, 1);
    } else {
      if (selectedCustomExerciseIds.length >= targetCustomExerciseCount) {
        showToast(`Already selected ${targetCustomExerciseCount} exercises`);
        return;
      }
      selectedCustomExerciseIds.push(exId);
    }
    renderSelectExercisesModalContent();
  });

  document.getElementById('confirmSelectExercisesBtn').addEventListener('click', () => {
    const inputs = getSelectedInputs();
    const effectiveWorkoutType =
      inputs.workoutType === 'Random' && targetCustomWorkout
        ? targetCustomWorkout.name
        : inputs.workoutType;
    const resolvedSelected = selectedCustomExerciseIds.map(
      id => customWriteInRegistry.get(id) || id
    );
    const workoutState = generateWorkoutFromSelectedExercises(
      dataService.sheetData,
      { ...inputs, workoutType: effectiveWorkoutType },
      resolvedSelected
    );
    dataService.updateActiveProfile({
      inputs: {
        workoutCategory: workoutState.inputs.effectiveWorkoutCategory,
        bodyCategory: inputs.bodyCategory,
        focusWeights: { ...inputs.focusWeights },
        focusEnabled: { ...inputs.focusEnabled },
        equipment: inputs.equipment,
        customEquipment: [...inputs.customEquipment],
        workoutType: workoutState.workout.name
      },
      activeWorkout: workoutState
    });
    els.workoutCategorySelect.value = workoutState.inputs.effectiveWorkoutCategory;
    els.workoutTypeSelect.value = workoutState.workout.name;
    resetTimerForWorkoutType(workoutState.workout.id);
    setGeneratorSettingsCollapsed(true);
    closeAllModals();
    renderActiveWorkout();
    showToast(`Auto-slotted ${targetCustomExerciseCount} exercises`);
  });

  // Workout Timer Bar buttons (Top Timer defaults to Full Workout)
  els.openWorkoutTimerBtn.addEventListener('click', () => {
    openTimerModal({
      roundIndex: 0,
      slotIndex: null,
      includeAllRounds: true,
      openCustomizer: false
    });
  });

  els.openCustomTimerBtn.addEventListener('click', () => {
    openTimerModal({
      roundIndex: 0,
      slotIndex: null,
      includeAllRounds: true,
      openCustomizer: true
    });
  });

  // Timer Modal internal controls
  document.getElementById('closeTimerModalBtn').addEventListener('click', closeTimerModal);

  document.getElementById('toggleTimerCustomizerBtn').addEventListener('click', () => {
    stopTimerLoop();
    timerState.customizerOpen = !timerState.customizerOpen;
    renderTimerModal({ forceTimelineScroll: true });
  });

  document.getElementById('applyTimerCustomizationBtn').addEventListener('click', () => {
    timerState.customizerOpen = false;
    renderTimerModal({ forceTimelineScroll: true });
    showToast('Timer updated');
  });

  const startPauseBtn = document.getElementById('timerStartPauseBtn');
  startPauseBtn.addEventListener('pointerdown', handleStartButtonPreGesture, { passive: true });
  startPauseBtn.addEventListener('touchstart', handleStartButtonPreGesture, { passive: true });
  startPauseBtn.addEventListener('click', toggleTimerPlayPause);

  document.getElementById('timerPrevStepBtn').addEventListener('click', () => {
    stopTimerLoop();
    if (timerState.currentStepIndex > 0) {
      timerState.currentStepIndex -= 1;
    }
    const dur = timerState.steps[timerState.currentStepIndex]?.duration || 10;
    timerState.remainingSeconds = dur;
    timerState.remainingMs = dur * 1000;
    resetActiveStepSpeechState();
    renderTimerExecutionView({ forceTimelineScroll: true });
  });

  document.getElementById('timerNextStepBtn').addEventListener('click', () => {
    stopTimerLoop();
    if (timerState.currentStepIndex < timerState.steps.length - 1) {
      timerState.currentStepIndex += 1;
    }
    const dur = timerState.steps[timerState.currentStepIndex]?.duration || 10;
    timerState.remainingSeconds = dur;
    timerState.remainingMs = dur * 1000;
    resetActiveStepSpeechState();
    renderTimerExecutionView({ forceTimelineScroll: true });
  });

  document.getElementById('timerResetBtn').addEventListener('click', () => {
    stopTimerLoop();
    timerState.currentStepIndex = 0;
    const dur = timerState.steps[0]?.duration || timerState.countdownDuration || 10;
    timerState.remainingSeconds = dur;
    timerState.remainingMs = dur * 1000;
    resetActiveStepSpeechState();
    renderTimerExecutionView({ forceTimelineScroll: true });
  });

  document.getElementById('timerSequenceTimeline').addEventListener('click', e => {
    const chip = e.target.closest('[data-action="jump-timer-step"]');
    if (!chip) return;
    stopTimerLoop();
    const idx = Number(chip.getAttribute('data-step-index'));
    if (!Number.isNaN(idx) && timerState.steps[idx]) {
      timerState.currentStepIndex = idx;
      const dur = timerState.steps[idx].duration;
      timerState.remainingSeconds = dur;
      timerState.remainingMs = dur * 1000;
      resetActiveStepSpeechState();
      renderTimerExecutionView({ forceTimelineScroll: true });
    }
  });

  document.getElementById('timerScopePills').addEventListener('click', e => {
    const rBtn = e.target.closest('[data-timer-round]');
    const sBtn = e.target.closest('[data-timer-slot]');
    const allBtn = e.target.closest('[data-timer-all-rounds]');
    if (!rBtn && !sBtn && !allBtn) return;

    stopTimerLoop();
    timerState.customStepsOverride = null;
    if (allBtn) {
      timerState.includeAllRounds = true;
      timerState.slotIndex = null;
    } else if (sBtn) {
      timerState.includeAllRounds = false;
      timerState.slotIndex = Number(sBtn.getAttribute('data-timer-slot'));
    } else if (rBtn) {
      timerState.includeAllRounds = false;
      timerState.slotIndex = null;
      timerState.roundIndex = Number(rBtn.getAttribute('data-timer-round'));
    }
    rebuildTimerSteps(true);
    renderTimerModal({ forceTimelineScroll: true });
  });

  window.addEventListener('resize', () => {
    if (!els.timerModal.hidden && !timerState.customizerOpen) {
      syncTimelineScrollToActiveStep(
        document.getElementById('timerSequenceTimeline'),
        timerState.currentStepIndex
      );
    }
  });

  // Timer Customizer Mode & Inputs
  document.getElementById('timerModeStockBtn').addEventListener('click', () => {
    const wkId = dataService.getActiveProfile().activeWorkout?.workout?.id || 'timed-duos-40-20';
    timerState.mode = 'stock';
    timerState.savedTimerId = null;
    timerState.hasCountdown = true;
    timerState.customStepsOverride = null;
    const override = dataService.getTimerOverride(wkId);
    if (override) {
      timerState.countdownDuration = Math.max(1, Number(override.countdownDuration) || 10);
      timerState.hasCountdown = override.hasCountdown !== false;
      timerState.exerciseConfigs =
        override.exerciseConfigs && typeof override.exerciseConfigs === 'object'
          ? structuredClone(override.exerciseConfigs)
          : {};
      timerState.customStepsOverride =
        Array.isArray(override.steps) && override.steps.length > 0
          ? override.steps.map(s => ({ ...s }))
          : null;
    }
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
  });

  document.getElementById('timerModeCustomBtn').addEventListener('click', () => {
    timerState.mode = 'custom-preset';
    timerState.savedTimerId = null;
    timerState.hasCountdown = true;
    timerState.customStepsOverride = null;
    const override = dataService.getTimerOverride(timerState.presetId);
    if (override && Array.isArray(override.steps) && override.steps.length > 0) {
      timerState.countdownDuration = Math.max(1, Number(override.countdownDuration) || 10);
      timerState.hasCountdown = override.hasCountdown !== false;
      timerState.customStepsOverride = override.steps.map(s => ({ ...s }));
    }
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
  });

  document.getElementById('customTimerPresetSelect').addEventListener('change', e => {
    const val = e.target.value || '';
    if (val.startsWith('saved:')) {
      openSavedTimer(val.slice(6), { openCustomizer: true });
      return;
    }
    timerState.presetId = val;
    timerState.mode = 'custom-preset';
    timerState.savedTimerId = null;
    timerState.hasCountdown = true;
    timerState.customStepsOverride = null;
    const override = dataService.getTimerOverride(val);
    if (override && Array.isArray(override.steps) && override.steps.length > 0) {
      timerState.countdownDuration = Math.max(1, Number(override.countdownDuration) || 10);
      timerState.hasCountdown = override.hasCountdown !== false;
      timerState.customStepsOverride = override.steps.map(s => ({ ...s }));
    }
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
  });

  document.getElementById('timerCountdownInput').addEventListener('change', e => {
    const val = Math.max(1, Number(e.target.value) || 10);
    timerState.countdownDuration = val;
    timerState.hasCountdown = true;
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
  });

  document.getElementById('perExerciseTimerList').addEventListener('change', e => {
    const input = e.target.closest('[data-ex-timer-field]');
    if (!input) return;
    const exId = input.getAttribute('data-exercise-id');
    const field = input.getAttribute('data-ex-timer-field');
    if (!exId || !field) return;

    const wk = dataService.getActiveProfile().activeWorkout?.workout;
    const defaults = getDefaultExerciseTimerConfig(wk);
    if (!timerState.exerciseConfigs[exId]) {
      timerState.exerciseConfigs[exId] = { ...defaults, extraIntervals: [] };
    }
    if (field === 'workDuration' || field === 'restDuration') {
      timerState.exerciseConfigs[exId][field] = Math.max(0, Number(input.value) || 0);
    } else {
      timerState.exerciseConfigs[exId][field] = input.value;
    }
    timerState.customStepsOverride = null;
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
  });

  document.getElementById('perExerciseTimerList').addEventListener('click', e => {
    const addBtn = e.target.closest('[data-action="add-exercise-extra-time"]');
    if (!addBtn) return;
    const exId = addBtn.getAttribute('data-exercise-id');
    const wk = dataService.getActiveProfile().activeWorkout?.workout;
    const defaults = getDefaultExerciseTimerConfig(wk);
    if (!timerState.exerciseConfigs[exId]) {
      timerState.exerciseConfigs[exId] = { ...defaults, extraIntervals: [] };
    }
    if (!Array.isArray(timerState.exerciseConfigs[exId].extraIntervals)) {
      timerState.exerciseConfigs[exId].extraIntervals = [];
    }
    timerState.exerciseConfigs[exId].extraIntervals.push({
      duration: 20,
      color: 'orange',
      type: 'work'
    });
    timerState.customStepsOverride = null;
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
    showToast('Added extra time interval for exercise');
  });

  document.getElementById('addCustomIntervalBtn').addEventListener('click', () => {
    const labelInput = document.getElementById('newIntervalLabelInput');
    const durInput = document.getElementById('newIntervalDurationInput');
    const colSelect = document.getElementById('newIntervalColorSelect');

    const label = (labelInput.value || '').trim() || 'Custom Interval';
    const dur = Math.max(1, Number(durInput.value) || 30);
    const col = colSelect.value || 'green';

    const currentSteps = timerState.steps.map(s => ({ ...s }));
    currentSteps.push({
      id: `step-custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: col === 'blue' ? 'rest' : 'work',
      phaseLabel: `Custom (${dur}s)`,
      exerciseId: null,
      exerciseName: label,
      roundNumber: 1,
      duration: dur,
      color: col
    });
    timerState.customStepsOverride = currentSteps;
    labelInput.value = '';
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
    showToast(`Added ${dur}s ${col} interval`);
  });

  const stepsListEl = document.getElementById('customIntervalStepsList');

  // Keep in-memory step state synced as the user types so clicking Save without blurring keeps edits
  stepsListEl.addEventListener('input', e => {
    const fieldEl = e.target.closest('[data-step-field]');
    if (!fieldEl) return;
    const idx = Number(fieldEl.getAttribute('data-step-index'));
    const field = fieldEl.getAttribute('data-step-field');
    if (Number.isNaN(idx) || !timerState.steps[idx]) return;

    if (!timerState.customStepsOverride) {
      timerState.customStepsOverride = timerState.steps.map(s => ({ ...s }));
    }
    if (field === 'exerciseName') {
      timerState.steps[idx].exerciseName = fieldEl.value;
      timerState.steps[idx].customLabel = fieldEl.value;
      delete timerState.steps[idx].shortLabel;
      if (timerState.customStepsOverride[idx]) {
        timerState.customStepsOverride[idx].exerciseName = fieldEl.value;
        timerState.customStepsOverride[idx].customLabel = fieldEl.value;
        delete timerState.customStepsOverride[idx].shortLabel;
      }
      lastRenderedTimelineSignature = '';
    } else if (field === 'duration') {
      const parsed = Number(fieldEl.value);
      if (parsed >= 1) {
        const d = Math.floor(parsed);
        timerState.steps[idx].duration = d;
        if (timerState.customStepsOverride[idx]) {
          timerState.customStepsOverride[idx].duration = d;
        }
        if (idx === 0 && timerState.steps[0].type === 'countdown') {
          timerState.countdownDuration = d;
        }
        lastRenderedTimelineSignature = '';
      }
    }
  });

  stepsListEl.addEventListener('change', e => {
    const fieldEl = e.target.closest('[data-step-field]');
    if (!fieldEl) return;
    const idx = Number(fieldEl.getAttribute('data-step-index'));
    const field = fieldEl.getAttribute('data-step-field');
    if (Number.isNaN(idx) || !timerState.steps[idx]) return;

    const cloned = timerState.steps.map(s => ({ ...s }));
    if (field === 'duration') {
      const d = Math.max(1, Number(fieldEl.value) || 10);
      cloned[idx].duration = d;
      if (idx === 0 && cloned[0].type === 'countdown') {
        timerState.countdownDuration = d;
      }
    } else if (field === 'color') {
      cloned[idx].color = fieldEl.value;
    } else if (field === 'exerciseName') {
      cloned[idx].exerciseName = fieldEl.value;
      cloned[idx].customLabel = fieldEl.value;
      delete cloned[idx].shortLabel;
    }
    timerState.customStepsOverride = cloned;
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
  });

  stepsListEl.addEventListener('click', e => {
    const delBtn = e.target.closest('[data-action="delete-timer-step"]');
    if (!delBtn) return;
    const idx = Number(delBtn.getAttribute('data-step-index'));
    if (Number.isNaN(idx) || idx < 0 || timerState.steps.length <= 1) return;
    if (timerState.steps[idx]?.type === 'countdown') {
      timerState.hasCountdown = false;
    }
    const cloned = timerState.steps.filter((_, i) => i !== idx).map(s => ({ ...s }));
    timerState.customStepsOverride = cloned;
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
  });

  // Drag-and-drop reordering for interval sequence steps (desktop HTML5 + mobile touch pointer)
  let activeStepDragIndex = null;
  let pointerStepDrag = null;

  const clearStepDragHighlights = () => {
    stepsListEl
      .querySelectorAll('.is-dragging, .drag-over-step')
      .forEach(el => el.classList.remove('is-dragging', 'drag-over-step'));
  };

  const commitStepReorder = (fromIndex, toIndex) => {
    const pinLeadingCountdown =
      timerState.hasCountdown && timerState.steps[0]?.type === 'countdown';
    const minIdx = pinLeadingCountdown ? 1 : 0;
    const clampedTo = Math.min(timerState.steps.length - 1, Math.max(minIdx, toIndex));
    if (fromIndex < minIdx || fromIndex === clampedTo) return;
    const reordered = reorderTimerStepsList(timerState.steps, fromIndex, clampedTo, {
      pinLeadingCountdown
    });
    timerState.customStepsOverride = reordered;
    rebuildTimerSteps(true);
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
  };

  stepsListEl.addEventListener('dragstart', e => {
    if (e.target && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) {
      e.preventDefault();
      return;
    }
    const row = e.target.closest('.interval-step-edit-row');
    if (!row || row.getAttribute('draggable') === 'false') {
      e.preventDefault();
      return;
    }
    const fromIdx = Number(row.dataset.stepIndex);
    if (Number.isNaN(fromIdx)) return;
    activeStepDragIndex = fromIdx;
    row.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', String(fromIdx));
      } catch {}
    }
  });

  stepsListEl.addEventListener('dragover', e => {
    if (activeStepDragIndex === null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const targetRow = e.target.closest('.interval-step-edit-row');
    stepsListEl.querySelectorAll('.drag-over-step').forEach(el => el.classList.remove('drag-over-step'));
    if (targetRow && targetRow.getAttribute('draggable') !== 'false') {
      const toIdx = Number(targetRow.dataset.stepIndex);
      if (!Number.isNaN(toIdx) && toIdx !== activeStepDragIndex) {
        targetRow.classList.add('drag-over-step');
      }
    }
  });

  stepsListEl.addEventListener('drop', e => {
    let fromIdx = activeStepDragIndex;
    if (fromIdx === null && e.dataTransfer) {
      const parsed = Number(e.dataTransfer.getData('text/plain'));
      if (!Number.isNaN(parsed)) fromIdx = parsed;
    }
    if (fromIdx === null) return;
    e.preventDefault();
    const targetRow = e.target.closest('.interval-step-edit-row');
    clearStepDragHighlights();
    activeStepDragIndex = null;
    if (!targetRow) return;
    const toIdx = Number(targetRow.dataset.stepIndex);
    if (!Number.isNaN(toIdx) && toIdx !== fromIdx) {
      commitStepReorder(fromIdx, toIdx);
    }
  });

  stepsListEl.addEventListener('dragend', () => {
    clearStepDragHighlights();
    activeStepDragIndex = null;
  });

  stepsListEl.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;
    const handle = e.target.closest('[data-step-drag-handle]');
    if (!handle || handle.classList.contains('is-disabled')) return;
    const row = handle.closest('.interval-step-edit-row');
    if (!row) return;
    const fromIndex = Number(row.dataset.stepIndex);
    if (Number.isNaN(fromIndex)) return;
    pointerStepDrag = { fromIndex, pointerId: e.pointerId };
    row.classList.add('is-dragging');
    e.preventDefault();
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {}
  });

  stepsListEl.addEventListener('pointermove', e => {
    if (!pointerStepDrag || e.pointerId !== pointerStepDrag.pointerId) return;
    e.preventDefault();
    const rect = stepsListEl.getBoundingClientRect();
    const edgeZone = 32;
    if (e.clientY < rect.top + edgeZone) {
      stepsListEl.scrollTop -= 8;
    } else if (e.clientY > rect.bottom - edgeZone) {
      stepsListEl.scrollTop += 8;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const targetRow = el ? el.closest('.interval-step-edit-row') : null;
    stepsListEl.querySelectorAll('.drag-over-step').forEach(node => node.classList.remove('drag-over-step'));
    if (targetRow && targetRow.getAttribute('draggable') !== 'false') {
      const toIdx = Number(targetRow.dataset.stepIndex);
      if (!Number.isNaN(toIdx) && toIdx !== pointerStepDrag.fromIndex) {
        targetRow.classList.add('drag-over-step');
      }
    }
  });

  const finishPointerStepDrag = (e, shouldCommit) => {
    if (!pointerStepDrag || e.pointerId !== pointerStepDrag.pointerId) return;
    const { fromIndex } = pointerStepDrag;
    pointerStepDrag = null;
    const el = shouldCommit ? document.elementFromPoint(e.clientX, e.clientY) : null;
    const targetRow = el ? el.closest('.interval-step-edit-row') : null;
    clearStepDragHighlights();
    if (shouldCommit && targetRow) {
      const toIdx = Number(targetRow.dataset.stepIndex);
      if (!Number.isNaN(toIdx) && toIdx !== fromIndex) {
        commitStepReorder(fromIndex, toIdx);
      }
    }
  };

  stepsListEl.addEventListener('pointerup', e => finishPointerStepDrag(e, true));
  stepsListEl.addEventListener('pointercancel', e => finishPointerStepDrag(e, false));

  // Save Timer Mode (Save to Existing vs Save as New), Reset, & Delete
  const handleResetCurrentTimer = () => {
    if (timerState.mode === 'calf-stretch' || timerState.workoutTypeKey === 'calf-stretch-timer') {
      dataService.clearTimerOverride('calf-stretch-timer');
      stopTimerLoop();
      timerState.mode = 'calf-stretch';
      timerState.hasCountdown = false;
      timerState.countdownDuration = 10;
      timerState.customStepsOverride = null;
      rebuildTimerSteps(true);
      timerState.customizerOpen = true;
      renderTimerModal();
      showToast('Reset to default Calf Stretch timer');
      return;
    }
    if (timerState.mode === 'saved' && timerState.savedTimerId) {
      const saved = dataService.getSavedTimerById(timerState.savedTimerId);
      if (!saved) return;
      stopTimerLoop();
      timerState.hasCountdown = Boolean(saved.hasCountdown);
      timerState.countdownDuration = Math.max(1, Number(saved.countdownDuration) || 10);
      timerState.customStepsOverride = saved.steps.map(s => ({ ...s }));
      rebuildTimerSteps(true);
      timerState.customizerOpen = true;
      renderTimerModal();
      showToast(`Reset to saved "${saved.name}"`);
      return;
    }
    if (timerState.mode === 'custom-preset') {
      dataService.clearTimerOverride(timerState.presetId);
      stopTimerLoop();
      timerState.hasCountdown = true;
      timerState.countdownDuration = 10;
      timerState.exerciseConfigs = {};
      timerState.customStepsOverride = null;
      rebuildTimerSteps(true);
      timerState.customizerOpen = true;
      renderTimerModal();
      updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
      showToast('Reset preset to default');
      return;
    }
    const wkId = dataService.getActiveProfile().activeWorkout?.workout?.id || 'timed-duos-40-20';
    dataService.clearTimerOverride(wkId);
    resetTimerForWorkoutType(wkId, { ignoreSavedOverride: true });
    timerState.customizerOpen = true;
    renderTimerModal();
    updateWorkoutTimerBarUI(dataService.getActiveProfile().activeWorkout);
    showToast('Reset to stock timer');
  };

  document.getElementById('resetStockTimerBtn').addEventListener('click', handleResetCurrentTimer);
  document.getElementById('resetSavedTimerBtn').addEventListener('click', handleResetCurrentTimer);

  document.getElementById('timerSaveModeExistingBtn').addEventListener('click', () => {
    timerState.saveMode = 'existing';
    renderTimerSaveBlock(dataService.getActiveProfile().activeWorkout);
  });

  document.getElementById('timerSaveModeNewBtn').addEventListener('click', () => {
    timerState.saveMode = 'new';
    renderTimerSaveBlock(dataService.getActiveProfile().activeWorkout);
    document.getElementById('newSavedTimerNameInput')?.focus();
  });

  document.getElementById('saveExistingTimerBtn').addEventListener('click', () => {
    const stepsSnapshot = (timerState.steps || []).map(s => ({ ...s }));
    if (stepsSnapshot.length === 0) return;

    if (timerState.mode === 'calf-stretch') {
      dataService.setTimerOverride('calf-stretch-timer', {
        steps: stepsSnapshot,
        hasCountdown: timerState.hasCountdown,
        countdownDuration: timerState.countdownDuration
      });
      renderTimerModal();
      showToast('Saved to Calf Stretch Timer');
      return;
    }

    if (timerState.mode === 'saved' && timerState.savedTimerId) {
      const nameInput = document.getElementById('timerExistingNameInput');
      const pinCheckbox = document.getElementById('timerExistingPinCheckbox');
      const newName = (nameInput?.value || '').trim();
      if (!newName) {
        nameInput?.focus();
        showToast('Enter a timer name');
        return;
      }
      const updated = dataService.updateSavedTimer(timerState.savedTimerId, {
        name: newName,
        steps: stepsSnapshot,
        hasCountdown: timerState.hasCountdown,
        countdownDuration: timerState.countdownDuration,
        showInSettings: pinCheckbox ? pinCheckbox.checked : true
      });
      if (updated) {
        timerState.savedTimerName = updated.name;
        timerState.customStepsOverride = updated.steps.map(s => ({ ...s }));
        populateCustomTimerPresetsSelect();
        renderSavedTimersInSettings();
        renderTimerModal();
        showToast(`Saved "${updated.name}"`);
      }
      return;
    }

    if (timerState.mode === 'custom-preset') {
      dataService.setTimerOverride(timerState.presetId, {
        steps: stepsSnapshot,
        hasCountdown: timerState.hasCountdown,
        countdownDuration: timerState.countdownDuration,
        exerciseConfigs: structuredClone(timerState.exerciseConfigs || {})
      });
      renderTimerModal();
      showToast('Saved preset changes');
      return;
    }

    const wkState = dataService.getActiveProfile().activeWorkout;
    const wkId = wkState?.workout?.id || 'timed-duos-40-20';
    const wkName = wkState?.workout?.name || 'workout timer';
    dataService.setTimerOverride(wkId, {
      steps: timerState.customStepsOverride ? stepsSnapshot : null,
      hasCountdown: timerState.hasCountdown,
      countdownDuration: timerState.countdownDuration,
      exerciseConfigs: structuredClone(timerState.exerciseConfigs || {})
    });
    renderTimerModal();
    showToast(`Saved to ${wkName}`);
  });

  const handleSaveNewTimer = () => {
    const nameInput = document.getElementById('newSavedTimerNameInput');
    const pinCheckbox = document.getElementById('newSavedTimerPinCheckbox');
    const name = (nameInput?.value || '').trim();
    if (!name) {
      nameInput?.focus();
      showToast('Enter a name for the new timer');
      return;
    }
    const stepsSnapshot = (timerState.steps || []).map(s => ({ ...s }));
    if (stepsSnapshot.length === 0) return;

    const created = dataService.addSavedTimer({
      name,
      steps: stepsSnapshot,
      hasCountdown: timerState.hasCountdown,
      countdownDuration: timerState.countdownDuration,
      showInSettings: pinCheckbox ? pinCheckbox.checked : true
    });
    if (!created) return;

    timerState.workoutTypeKey = `saved-timer:${created.id}`;
    timerState.mode = 'saved';
    timerState.savedTimerId = created.id;
    timerState.savedTimerName = created.name;
    timerState.saveMode = 'existing';
    timerState.customStepsOverride = created.steps.map(s => ({ ...s }));
    if (nameInput) nameInput.value = '';
    populateCustomTimerPresetsSelect();
    renderSavedTimersInSettings();
    rebuildTimerSteps(true);
    renderTimerModal();
    showToast(`Saved "${created.name}"`);
  };

  document.getElementById('saveNewTimerBtn').addEventListener('click', handleSaveNewTimer);
  document.getElementById('newSavedTimerNameInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveNewTimer();
    }
  });

  let deleteCurrentConfirmTimer = null;
  document.getElementById('deleteCurrentSavedTimerBtn').addEventListener('click', e => {
    const btn = e.currentTarget;
    if (timerState.mode !== 'saved' || !timerState.savedTimerId) return;
    if (btn.dataset.confirmDelete !== 'true') {
      btn.dataset.confirmDelete = 'true';
      btn.classList.add('is-confirming');
      btn.textContent = 'Confirm Delete';
      clearTimeout(deleteCurrentConfirmTimer);
      deleteCurrentConfirmTimer = setTimeout(() => {
        delete btn.dataset.confirmDelete;
        btn.classList.remove('is-confirming');
        btn.textContent = 'Delete';
      }, 4000);
      return;
    }
    clearTimeout(deleteCurrentConfirmTimer);
    const saved = dataService.getSavedTimerById(timerState.savedTimerId);
    const deletedName = saved?.name || timerState.savedTimerName || 'timer';
    dataService.deleteSavedTimer(timerState.savedTimerId);
    timerState.workoutTypeKey = null;
    timerState.savedTimerId = null;
    timerState.savedTimerName = '';
    timerState.mode = 'stock';
    timerState.customStepsOverride = null;
    populateCustomTimerPresetsSelect();
    renderSavedTimersInSettings();
    closeTimerModal();
    showToast(`Deleted "${deletedName}"`);
  });

  const savedTimersSettingsList = document.getElementById('savedTimersSettingsList');
  if (savedTimersSettingsList) {
    savedTimersSettingsList.addEventListener('click', e => {
      const openBtn = e.target.closest('[data-action="open-saved-timer"]');
      if (openBtn) {
        const id = openBtn.getAttribute('data-saved-timer-id');
        if (id) openSavedTimer(id);
        return;
      }
      const delBtn = e.target.closest('[data-action="delete-saved-timer"]');
      if (delBtn) {
        const id = delBtn.getAttribute('data-saved-timer-id');
        if (!id) return;
        if (delBtn.dataset.confirmDelete !== 'true') {
          delBtn.dataset.confirmDelete = 'true';
          delBtn.classList.add('is-confirming');
          delBtn.textContent = 'Delete?';
          setTimeout(() => {
            if (delBtn.isConnected) {
              delete delBtn.dataset.confirmDelete;
              delBtn.classList.remove('is-confirming');
              delBtn.textContent = '✕';
            }
          }, 4000);
          return;
        }
        const saved = dataService.getSavedTimerById(id);
        const deletedName = saved?.name || 'timer';
        dataService.deleteSavedTimer(id);
        if (timerState.mode === 'saved' && timerState.savedTimerId === id) {
          timerState.workoutTypeKey = null;
          timerState.savedTimerId = null;
          timerState.mode = 'stock';
        }
        populateCustomTimerPresetsSelect();
        renderSavedTimersInSettings();
        showToast(`Deleted "${deletedName}"`);
      }
    });
  }

  // Hyperlink click on Workout Type opens Workout Format guide
  els.workoutTitleBtn.addEventListener('click', e => {
    e.preventDefault();
    const wk = dataService.getActiveProfile().activeWorkout?.workout;
    if (wk) openWorkoutTypeModal(wk.id);
  });

  els.settingsBtn.addEventListener('click', openSettingsModal);

  const calfStretchBtn = document.getElementById('openCalfStretchTimerBtn');
  if (calfStretchBtn) {
    calfStretchBtn.addEventListener('click', openCalfStretchTimer);
  }

  els.modalBackdrop.addEventListener('click', closeAllModals);
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', closeAllModals);
  });

  // Dismiss warning button inside Balance Modal
  document.getElementById('dismissWarningModalBtn').addEventListener('click', () => {
    if (currentBalanceWarningId) {
      dismissWarning(currentBalanceWarningId);
      closeAllModals();
    }
  });

  // Transition from Exercise Guide Modal -> Swap Modal
  document.getElementById('openSwapFromExerciseModalBtn').addEventListener('click', () => {
    if (!currentSwapContext) return;
    const { roundIndex, slotIndex } = currentSwapContext;
    closeAllModals();
    openSwapModal(roundIndex, slotIndex);
  });

  // Swap Modal Controls
  document.getElementById('swapSearchInput').addEventListener('input', renderSwapExerciseList);
  const swapWriteInBtn = document.getElementById('swapWriteInBtn');
  if (swapWriteInBtn) {
    swapWriteInBtn.addEventListener('click', handleApplySwapWriteIn);
  }
  const swapWriteInInput = document.getElementById('swapWriteInInput');
  if (swapWriteInInput) {
    swapWriteInInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleApplySwapWriteIn();
      }
    });
  }
  document.getElementById('swapFilterMatchingBtn').addEventListener('click', () => {
    currentSwapShowAll = false;
    document.getElementById('swapFilterMatchingBtn').classList.add('active');
    document.getElementById('swapFilterAllBtn').classList.remove('active');
    renderSwapExerciseList();
  });
  document.getElementById('swapFilterAllBtn').addEventListener('click', () => {
    currentSwapShowAll = true;
    document.getElementById('swapFilterAllBtn').classList.add('active');
    document.getElementById('swapFilterMatchingBtn').classList.remove('active');
    renderSwapExerciseList();
  });

  document.getElementById('randomSwapBtn').addEventListener('click', () => {
    if (!currentSwapContext) return;
    const profile = dataService.getActiveProfile();
    const wkState = profile.activeWorkout;

    const validCandidates = getValidReplacementCandidates({
      workoutState: wkState,
      roundIndex: currentSwapContext.roundIndex,
      slotIndex: currentSwapContext.slotIndex,
      sheetData: dataService.sheetData,
      excludedExerciseIds: profile.excludedExerciseIds || [],
      analyzeMuscleLoadFn: analyzeMuscleLoad
    });

    const chosen = getRandomEntry(
      validCandidates.length > 0 ? validCandidates : dataService.sheetData.exercises
    );
    if (chosen) {
      performSlotSwap(currentSwapContext.roundIndex, currentSwapContext.slotIndex, chosen, false);
      closeAllModals();
    }
  });

  // Delegated clicks inside roundsContainer
  els.roundsContainer.addEventListener('click', e => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    const roundIndex = Number(btn.getAttribute('data-round-index'));
    const slotIndex = Number(btn.getAttribute('data-slot-index'));

    const profile = dataService.getActiveProfile();
    const wkState = profile.activeWorkout;

    if (action === 'toggle-set') {
      const setIndex = Number(btn.getAttribute('data-set-index'));
      const slot = wkState.rounds[roundIndex]?.slots[slotIndex];
      const checkMode = getWorkoutCheckMode(wkState.workout);
      if (slot && checkMode.mode === 'exercise-sets') {
        if (!Array.isArray(slot.completedSets) || slot.completedSets.length !== checkMode.count) {
          slot.completedSets = Array.from({ length: checkMode.count }, () => false);
        }
        slot.completedSets[setIndex] = !slot.completedSets[setIndex];
        slot.completed = slot.completedSets.every(Boolean);
        slot.optionChosen = true;
        dataService.saveProfilesToStorage();
        renderActiveWorkout();
      }
    } else if (action === 'toggle-round-complete') {
      const round = wkState.rounds[roundIndex];
      if (round) {
        round.completed = !round.completed;
        dataService.saveProfilesToStorage();
        renderActiveWorkout();
      }
    } else if (action === 'select-slot-option') {
      const optionIndex = Number(btn.getAttribute('data-option-index'));
      const slot = wkState.rounds[roundIndex]?.slots[slotIndex];
      if (slot) {
        slot.selectedOptionIndex = optionIndex;
        slot.optionChosen = true;
        dataService.saveProfilesToStorage();
        rebuildTimerSteps(false);
        renderActiveWorkout();
        const chosenEx = getActiveSlotExercise(slot);
        if (chosenEx) {
          showToast(`Selected: ${chosenEx.name}`);
        }
      }
    } else if (action === 'open-exercise-modal') {
      const exId = btn.getAttribute('data-exercise-id');
      openExerciseModal(exId, roundIndex, slotIndex);
    } else if (action === 'open-swap-modal') {
      openSwapModal(roundIndex, slotIndex);
    } else if (action === 'open-round-timer') {
      openTimerModal({
        roundIndex,
        slotIndex: null,
        includeAllRounds: false,
        openCustomizer: false
      });
    } else if (action === 'auto-balance') {
      const warningId = btn.getAttribute('data-warning-id');
      const warning = currentAnalysis?.warnings.find(w => w.id === warningId);
      if (warning) {
        profile.activeWorkout = applyBalancedRecommendation(wkState, warning);
        dataService.saveProfilesToStorage();
        rebuildTimerSteps(false);
        renderActiveWorkout();
        showToast(`Balanced Round ${warning.roundNumber}`);
      }
    } else if (action === 'open-balance-modal') {
      const warningId = btn.getAttribute('data-warning-id');
      openBalanceModal(warningId);
    } else if (action === 'dismiss-warning') {
      const warningId = btn.getAttribute('data-warning-id');
      dismissWarning(warningId);
    }
  });

  // Delegated clicks in Swap Modal list
  document.getElementById('swapExerciseList').addEventListener('click', e => {
    const btn = e.target.closest('[data-action="confirm-swap"]');
    if (!btn || !currentSwapContext) return;
    const exId = btn.getAttribute('data-exercise-id');
    const ex = dataService.sheetData.exercises.find(item => item.id === exId);
    if (ex) {
      performSlotSwap(currentSwapContext.roundIndex, currentSwapContext.slotIndex, ex);
      closeAllModals();
    }
  });

  // Delegated clicks in Balance Recommendations Modal
  document.getElementById('balanceRecommendationsList').addEventListener('click', e => {
    const btn = e.target.closest('[data-action="apply-balance-choice"]');
    if (!btn) return;
    const warningId = btn.getAttribute('data-warning-id');
    const exId = btn.getAttribute('data-exercise-id');
    const warning = currentAnalysis?.warnings.find(w => w.id === warningId);
    const chosenEx = dataService.sheetData.exercises.find(item => item.id === exId);
    if (warning && chosenEx) {
      const profile = dataService.getActiveProfile();
      profile.activeWorkout = applyBalancedRecommendation(profile.activeWorkout, warning, chosenEx);
      dataService.saveProfilesToStorage();
      rebuildTimerSteps(false);
      closeAllModals();
      renderActiveWorkout();
      showToast(`Swapped to ${chosenEx.name}`);
    }
  });

  // Swap Modal original slot options selection & restore
  const slotOptionsBox = document.getElementById('swapSlotOptionsContainer');
  if (slotOptionsBox) {
    slotOptionsBox.addEventListener('click', e => {
      const optBtn = e.target.closest('[data-action="pick-original-option"]');
      if (optBtn && currentSwapContext) {
        const optIdx = Number(optBtn.getAttribute('data-option-index'));
        const profile = dataService.getActiveProfile();
        const slot = profile.activeWorkout?.rounds?.[currentSwapContext.roundIndex]?.slots?.[currentSwapContext.slotIndex];
        if (slot && slot.options[optIdx]) {
          slot.selectedOptionIndex = optIdx;
          slot.optionChosen = true;
          dataService.saveProfilesToStorage();
          rebuildTimerSteps(false);
          closeAllModals();
          renderActiveWorkout();
          showToast(`Selected: ${slot.options[optIdx].name}`);
        }
        return;
      }

      const restoreBtn = e.target.closest('#restoreSlotPillsBtn');
      if (restoreBtn && currentSwapContext) {
        const profile = dataService.getActiveProfile();
        const slot = profile.activeWorkout?.rounds?.[currentSwapContext.roundIndex]?.slots?.[currentSwapContext.slotIndex];
        if (slot) {
          slot.optionChosen = false;
          dataService.saveProfilesToStorage();
          closeAllModals();
          renderActiveWorkout();
          showToast('Options restored to card');
        }
      }
    });
  }

  // Settings Modal interactions
  const spokenToggleBtn = document.getElementById('spokenExerciseNamesToggle');
  if (spokenToggleBtn) {
    spokenToggleBtn.addEventListener('click', () => {
      const nextVal = !dataService.isSpokenExerciseNamesEnabled();
      dataService.setSpokenExerciseNames(nextVal);
      resetActiveStepSpeechState();
      if (!nextVal) {
        cancelTimerSpeech();
      }
      renderSettingsModalContent();
      showToast(nextVal ? 'Spoken exercise names on' : 'Spoken exercise names off');
    });
  }

  document.querySelectorAll('[data-options-count]').forEach(btn => {
    btn.addEventListener('click', () => {
      const count = Number(btn.getAttribute('data-options-count'));
      dataService.setOptionsPerSlot(count);
      renderSettingsModalContent();
      showToast(`${count} option${count > 1 ? 's' : ''} per slot`);
    });
  });

  document.getElementById('exclusionSearchInput').addEventListener('input', renderExclusionChecklist);

  document.getElementById('exclusionChecklist').addEventListener('change', e => {
    const input = e.target.closest('[data-action="toggle-exclusion"]');
    if (!input) return;
    const exId = input.getAttribute('data-exercise-id');
    dataService.toggleExerciseExclusion(exId);
    updateExcludedCountBadge();
    renderActiveWorkout();
    renderExclusionChecklist();
  });

  document.getElementById('clearExclusionsBtn').addEventListener('click', () => {
    dataService.updateActiveProfile({ excludedExerciseIds: [] });
    updateExcludedCountBadge();
    renderActiveWorkout();
    renderExclusionChecklist();
    showToast(`All ${dataService.sheetData.exercises.length} exercises included`);
  });

  bindDragAndDropEvents();
}

// ============================================================================
// Drag and Drop (Rounds & Exercise Slots — HTML5 DnD + Touch/Pointer Handle)
// ============================================================================
let activeDragState = null;

function clearDragHighlights() {
  els.roundsContainer
    .querySelectorAll(
      '.is-dragging, .drag-over-round, .drag-over-slot-reorder, .drag-over-slot-swap'
    )
    .forEach(el => {
      el.classList.remove(
        'is-dragging',
        'drag-over-round',
        'drag-over-slot-reorder',
        'drag-over-slot-swap'
      );
    });
}

function updateDropTargetHighlight(dragState, targetEl) {
  els.roundsContainer
    .querySelectorAll('.drag-over-round, .drag-over-slot-reorder, .drag-over-slot-swap')
    .forEach(el => {
      el.classList.remove('drag-over-round', 'drag-over-slot-reorder', 'drag-over-slot-swap');
    });
  if (!dragState || !targetEl) return;

  if (dragState.type === 'round') {
    const roundCard = targetEl.closest('.round-card');
    if (roundCard && Number(roundCard.dataset.roundIndex) !== dragState.fromRoundIndex) {
      roundCard.classList.add('drag-over-round');
    }
  } else if (dragState.type === 'slot') {
    const slotEl = targetEl.closest('.exercise-slot');
    if (!slotEl) return;
    const toRoundIndex = Number(slotEl.dataset.roundIndex);
    const toSlotIndex = Number(slotEl.dataset.slotIndex);
    if (toRoundIndex === dragState.fromRoundIndex && toSlotIndex !== dragState.fromSlotIndex) {
      slotEl.classList.add('drag-over-slot-reorder');
    } else if (toRoundIndex !== dragState.fromRoundIndex) {
      slotEl.classList.add('drag-over-slot-swap');
    }
  }
}

function applyRoundReorder(fromRoundIndex, toRoundIndex) {
  const profile = dataService.getActiveProfile();
  if (!profile.activeWorkout) return;
  if (fromRoundIndex === toRoundIndex) return;

  profile.activeWorkout = reorderRounds(profile.activeWorkout, fromRoundIndex, toRoundIndex);
  dataService.saveProfilesToStorage();
  rebuildTimerSteps(false);
  renderActiveWorkout();
  showToast(`Moved Round ${fromRoundIndex + 1} → Round ${toRoundIndex + 1}`);
}

function applyIntraRoundReorder(roundIndex, fromSlotIndex, toSlotIndex) {
  const profile = dataService.getActiveProfile();
  if (!profile.activeWorkout) return;
  if (fromSlotIndex === toSlotIndex) return;

  profile.activeWorkout = reorderExerciseInRound(
    profile.activeWorkout,
    roundIndex,
    fromSlotIndex,
    toSlotIndex
  );
  dataService.saveProfilesToStorage();
  rebuildTimerSteps(false);
  renderActiveWorkout();
  showToast(`Reordered Round ${roundIndex + 1} exercises`);
}

function applyCrossRoundSwap(fromRoundIndex, fromSlotIndex, toRoundIndex, toSlotIndex) {
  const profile = dataService.getActiveProfile();
  if (!profile.activeWorkout) return;

  const fromSlot = profile.activeWorkout.rounds?.[fromRoundIndex]?.slots?.[fromSlotIndex];
  const toSlot = profile.activeWorkout.rounds?.[toRoundIndex]?.slots?.[toSlotIndex];
  const exA = getActiveSlotExercise(fromSlot)?.name || 'Exercise';
  const exB = getActiveSlotExercise(toSlot)?.name || 'Exercise';

  profile.activeWorkout = swapExercisesAcrossRounds(
    profile.activeWorkout,
    fromRoundIndex,
    fromSlotIndex,
    toRoundIndex,
    toSlotIndex
  );
  dataService.saveProfilesToStorage();
  rebuildTimerSteps(false);
  renderActiveWorkout();
  showToast(`Swapped ${exA} ⇄ ${exB}`);
}

function executeDropAction(dragState, targetEl) {
  if (!dragState || !targetEl) return;

  if (dragState.type === 'round') {
    const roundCard = targetEl.closest('.round-card');
    if (!roundCard) return;
    const toRoundIndex = Number(roundCard.dataset.roundIndex);
    if (!Number.isNaN(toRoundIndex) && toRoundIndex !== dragState.fromRoundIndex) {
      applyRoundReorder(dragState.fromRoundIndex, toRoundIndex);
    }
  } else if (dragState.type === 'slot') {
    const slotEl = targetEl.closest('.exercise-slot');
    if (!slotEl) return;
    const toRoundIndex = Number(slotEl.dataset.roundIndex);
    const toSlotIndex = Number(slotEl.dataset.slotIndex);
    if (Number.isNaN(toRoundIndex) || Number.isNaN(toSlotIndex)) return;

    if (toRoundIndex === dragState.fromRoundIndex) {
      if (toSlotIndex !== dragState.fromSlotIndex) {
        applyIntraRoundReorder(toRoundIndex, dragState.fromSlotIndex, toSlotIndex);
      }
    } else {
      applyCrossRoundSwap(
        dragState.fromRoundIndex,
        dragState.fromSlotIndex,
        toRoundIndex,
        toSlotIndex
      );
    }
  }
}

function bindDragAndDropEvents() {
  // 1. HTML5 Drag-and-Drop (Desktop Mouse & Keyboard/Assistive Drag)
  els.roundsContainer.addEventListener('dragstart', e => {
    const slotEl = e.target.closest('.exercise-slot');
    if (slotEl) {
      const fromRoundIndex = Number(slotEl.dataset.roundIndex);
      const fromSlotIndex = Number(slotEl.dataset.slotIndex);
      activeDragState = {
        type: 'slot',
        fromRoundIndex,
        fromSlotIndex
      };
      slotEl.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', JSON.stringify(activeDragState));
        } catch {}
      }
      return;
    }

    const roundCard = e.target.closest('.round-card');
    if (roundCard && roundCard.draggable) {
      const fromRoundIndex = Number(roundCard.dataset.roundIndex);
      activeDragState = {
        type: 'round',
        fromRoundIndex
      };
      roundCard.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', JSON.stringify(activeDragState));
        } catch {}
      }
    }
  });

  els.roundsContainer.addEventListener('dragover', e => {
    if (!activeDragState) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
    updateDropTargetHighlight(activeDragState, e.target);
  });

  els.roundsContainer.addEventListener('drop', e => {
    let state = activeDragState;
    if (!state && e.dataTransfer) {
      try {
        state = JSON.parse(e.dataTransfer.getData('text/plain'));
      } catch {}
    }
    if (!state) return;
    e.preventDefault();
    clearDragHighlights();
    activeDragState = null;
    executeDropAction(state, e.target);
  });

  els.roundsContainer.addEventListener('dragend', () => {
    clearDragHighlights();
    activeDragState = null;
  });

  // 2. Touch / Pointer Drag on .drag-handle (for mobile touch devices where HTML5 DnD isn't used)
  let pointerDragState = null;

  els.roundsContainer.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return; // Mouse uses native HTML5 dragstart/drop
    const handle = e.target.closest('[data-drag-handle]');
    if (!handle) return;

    const dragKind = handle.getAttribute('data-drag-handle');
    const fromRoundIndex = Number(handle.getAttribute('data-round-index'));
    if (dragKind === 'round') {
      const roundCard = handle.closest('.round-card');
      if (!roundCard) return;
      pointerDragState = {
        type: 'round',
        fromRoundIndex,
        pointerId: e.pointerId
      };
      roundCard.classList.add('is-dragging');
    } else if (dragKind === 'slot') {
      const slotEl = handle.closest('.exercise-slot');
      if (!slotEl) return;
      const fromSlotIndex = Number(handle.getAttribute('data-slot-index'));
      pointerDragState = {
        type: 'slot',
        fromRoundIndex,
        fromSlotIndex,
        pointerId: e.pointerId
      };
      slotEl.classList.add('is-dragging');
    }

    if (pointerDragState) {
      e.preventDefault();
      try {
        handle.setPointerCapture(e.pointerId);
      } catch {}
    }
  });

  els.roundsContainer.addEventListener('pointermove', e => {
    if (!pointerDragState || e.pointerId !== pointerDragState.pointerId) return;
    e.preventDefault();
    const targetEl = document.elementFromPoint(e.clientX, e.clientY);
    updateDropTargetHighlight(pointerDragState, targetEl);
  });

  const finishPointerDrag = (e, shouldCommit) => {
    if (!pointerDragState || e.pointerId !== pointerDragState.pointerId) return;
    const state = pointerDragState;
    pointerDragState = null;
    const targetEl = shouldCommit ? document.elementFromPoint(e.clientX, e.clientY) : null;
    clearDragHighlights();
    if (shouldCommit && targetEl) {
      executeDropAction(state, targetEl);
    }
  };

  els.roundsContainer.addEventListener('pointerup', e => finishPointerDrag(e, true));
  els.roundsContainer.addEventListener('pointercancel', e => finishPointerDrag(e, false));
}

function performSlotSwap(roundIndex, slotIndex, newExercise, isManual = true) {
  const profile = dataService.getActiveProfile();
  profile.activeWorkout = swapExerciseInSlot(
    profile.activeWorkout,
    roundIndex,
    slotIndex,
    newExercise,
    null,
    isManual
  );
  // Clear any dismissed warnings for that round so new state is evaluated fresh
  if (Array.isArray(profile.activeWorkout.dismissedWarnings)) {
    const prefix = `warn-r${roundIndex + 1}-`;
    profile.activeWorkout.dismissedWarnings = profile.activeWorkout.dismissedWarnings.filter(
      id => !id.startsWith(prefix) && id !== `round-${roundIndex}`
    );
  }
  dataService.saveProfilesToStorage();
  rebuildTimerSteps(false);
  renderActiveWorkout();
  showToast(`Swapped to ${newExercise.name}`);
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2000);
}

bootstrap();
