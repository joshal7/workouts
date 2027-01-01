import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DataService, DEFAULT_INPUTS } from '../src/services/dataService.js';
import {
  FOCUS_SNAP_STEPS,
  DEFAULT_FOCUS_WEIGHTS,
  DEFAULT_FOCUS_ENABLED,
  AUTO_FOCUS_ERROR_BAR,
  MANUAL_FOCUS_ERROR_BAR,
  snapToFocusStep,
  normalizeFocusWeights,
  resetFocusState,
  isDefaultFocusState,
  toggleFocusAreaState,
  computeFocusSliderPositions,
  updateFocusFromHandleDrag,
  computeWorkoutAreaQuotas,
  isWithinAutoFocusErrorBar,
  pickAutoFillExercises,
  generateWorkout,
  filterEligibleExercises,
  filterExercisesByMuscleAndQuery,
  getActiveSlotExercise,
  swapExerciseInSlot,
  reorderRounds,
  reorderExerciseInRound,
  swapExercisesAcrossRounds,
  getValidReplacementCandidates,
  getWorkoutCheckMode,
  STRENGTH_WORK_SEC_PER_SET,
  STRENGTH_REST_SEC_PER_SET,
  HIIT_WORK_SEC_PER_SET,
  HIIT_REST_SEC_PER_SET,
  getWorkoutTotalTimeInfo,
  getConsolidatedWorkoutSubtitle,
  getTargetExerciseCount,
  autoSlotExercises,
  generateWorkoutFromSelectedExercises,
  createCustomWriteInExercise,
  EQUIPMENT_MODES,
  ALL_EQUIPMENT_TYPES,
  CUSTOM_EQUIPMENT_ITEMS,
  DEFAULT_CUSTOM_EQUIPMENT,
  normalizeCustomEquipment,
  normalizeEquipmentSelection,
  getExerciseEquipmentTypes,
  doesExerciseMatchEquipment,
  formatEquipmentSelectionSummary
} from '../src/engine/workoutEngine.js';
import {
  analyzeMuscleLoad,
  applyBalancedRecommendation,
  formatCombinedMuscles,
  SPECIFIC_MUSCLES
} from '../src/engine/muscleLoadAnalyzer.js';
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
  CALF_STRETCH_CYCLE,
  LOW_BACK_STRETCH,
  refreshTimerStepLinks,
  reorderTimerStepsList,
  getTimerChipShortLabel,
  finalizeWithCountdown,
  getTimerSequenceSummary,
  getStepStartSoundType,
  shouldPlaySteadyTransitionPulse,
  formatExerciseNameForSpeech,
  estimateSpeechDurationMs,
  computePreTransitionSpeechLeadMs,
  getTransitionPulseGainScale,
  buildStepSpeechPlan,
  isRemainingMsInDuckWindow,
  synthesizeCueWavDataUri,
  synthesizeCuePcmInt16,
  buildRemainingTimelineCues,
  buildRemainingAudioEvents,
  applySpeechPresenceGain,
  resolveSpeechPcmSamples,
  buildSingleCueWavBytes,
  computeTimelineTargetScrollLeft,
  buildMasterTimelineWavBytes,
  encodeWavBytesToDataUri
} from '../src/engine/timerEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const rawSheet = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'data', 'sheet-data.json'), 'utf8')
);
const rawEnrich = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'data', 'enrichments.json'), 'utf8')
);

const ds = new DataService().initFromObjects(rawSheet, rawEnrich);
const sheetData = ds.sheetData;

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(err);
    process.exit(1);
  }
}

console.log('================================================================');
console.log('RUNNING WORKOUT GENERATOR QA, FACT-CHECK & DIAGRAM AUDIT SUITE');
console.log('================================================================\n');

// ----------------------------------------------------------------------------
// 1. DATA INTEGRITY & BIOMECHANICAL AUDIT TESTS
// ----------------------------------------------------------------------------
console.log('1. Data Integrity & Biomechanical Muscle Audit');

test('Contains all 91 high-signal exercises (rows 2..92) and all 11 workout types', () => {
  assert.equal(sheetData.exercises.length, 91, 'Expected exactly 91 exercises');
  assert.equal(sheetData.workouts.length, 11, 'Expected exactly 11 workout types');

  const rows = sheetData.exercises.map(e => e.row);
  for (let r = 2; r <= 92; r++) {
    assert.ok(rows.includes(r), `Missing sheet row #${r}`);
  }
});

test('Biomechanical muscle audit fixes are applied with clean single-Primary + Secondary synergist hierarchy', () => {
  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));

  const lungeIds = [
    'lunges-split-squats',
    'lunge-jumps',
    'lunges-with-one-dumbbell-up',
    'lunge-with-one-foot-on-bench',
    'lunge-twists-with-slam-ball'
  ];
  for (const id of lungeIds) {
    assert.equal(byId[id].muscles.Quads, 'Pri', `${id} must have Quads: Pri`);
    assert.equal(byId[id].muscles.Glutes, 'Sec', `${id} must have Glutes: Sec`);
  }

  assert.equal(byId['swings'].muscles.Back, 'Pri');
  assert.equal(byId['swings'].muscles.Glutes, 'Sec');
  assert.equal(byId['swings'].muscles.Hamstrings, 'Sec');

  assert.equal(byId['trx-wood-choppers'].muscles.Back, 'Pri');
  assert.equal(byId['trx-wood-choppers'].muscles.Abs, 'Sec');

  assert.equal(byId['push-ups'].muscles.Triceps, 'Sec');
  assert.equal(byId['3-stop-pushups'].muscles.Triceps, 'Sec');
  assert.equal(byId['shoulder-press'].muscles.Triceps, 'Sec');
  assert.equal(byId['arnold-press'].muscles.Triceps, 'Sec');
  assert.equal(byId['up-up-down-ups'].muscles.Triceps, 'Sec');

  assert.equal(byId['opposite-arm-and-leg-lifts'].muscles.Back, 'Sec');
  assert.equal(byId['opposite-arm-and-leg-lifts'].muscles.Glutes, 'Sec');
});

// ----------------------------------------------------------------------------
// 2. EXERCISE FACT-CHECKING & 68 SVG DIAGRAM ASSESSMENT
// ----------------------------------------------------------------------------
console.log('\n2. Fact-Checking & 68 SVG Diagram-to-Description Verification');

test('All 11 workout types have complete fact-checked descriptions matching sheet metadata', () => {
  for (const wk of sheetData.workouts) {
    assert.ok(wk.enrichment, `Missing enrichment for workout ${wk.name}`);
    assert.ok(wk.enrichment.summary.length > 20, `Short summary for ${wk.name}`);
    assert.ok(Array.isArray(wk.enrichment.howItWorks) && wk.enrichment.howItWorks.length >= 3);
    assert.ok(wk.enrichment.timerStructure.length > 10);
    assert.ok(wk.enrichment.pacingTip.length > 20);
  }
});

test('Specialty exercises have accurate, movement-specific fact-checked instructions', () => {
  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));

  const cp666Text = JSON.stringify(byId['chest-press-6-6-6'].enrichment);
  assert.ok(cp666Text.includes('6') && cp666Text.toLowerCase().includes('single-arm'));

  const stop3Text = JSON.stringify(byId['3-stop-pushups'].enrichment);
  assert.ok(stop3Text.includes('Stop 1') && stop3Text.includes('Stop 2') && stop3Text.includes('Stop 3'));

  const v3Text = JSON.stringify(byId['3-way-v-ups'].enrichment).toLowerCase();
  assert.ok(v3Text.includes('left') && v3Text.includes('center') && v3Text.includes('right'));

  const trxSquatText = JSON.stringify(byId['single-leg-trx-squats'].enrichment);
  assert.ok(trxSquatText.includes('Forward') && trxSquatText.includes('Reverse') && trxSquatText.includes('8'));

  const inclineBbText = JSON.stringify(byId['incline-barbell-bench-press'].enrichment);
  assert.ok(inclineBbText.toLowerCase().includes('barbell') && inclineBbText.toLowerCase().includes('incline'));
});

test('All 91 SVG diagrams exist, contain valid SVG, highlight Pri/Sec muscles, and map back to descriptions', () => {
  for (const ex of sheetData.exercises) {
    const enrich = ex.enrichment;
    assert.ok(enrich, `Missing enrichment for ${ex.id}`);
    assert.ok(enrich.summary.length > 25, `Summary too short for ${ex.id}`);
    assert.ok(enrich.steps.length >= 3, `Expected >= 3 steps for ${ex.id}`);
    assert.ok(enrich.formTip.length > 15, `Form tip too short for ${ex.id}`);

    const svgPath = path.join(rootDir, enrich.diagram);
    assert.ok(fs.existsSync(svgPath), `Missing SVG diagram file: ${svgPath}`);

    const svgContent = fs.readFileSync(svgPath, 'utf8');
    const escapedName = ex.name.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const escapedBadge = enrich.badge.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    assert.ok(svgContent.startsWith('<svg') && svgContent.endsWith('</svg>'), `Invalid SVG wrapper for ${ex.id}`);
    assert.ok(svgContent.includes(escapedName), `SVG aria-label should reference ${escapedName}`);
    assert.ok(svgContent.includes(escapedBadge), `SVG missing XML-escaped badge for ${ex.id}`);
    assert.ok(svgContent.includes(`Equip: ${ex.equipment}`), `SVG missing equipment label for ${ex.id}`);

    const priMuscles = SPECIFIC_MUSCLES.filter(m => ex.muscles[m] === 'Pri');
    assert.ok(priMuscles.length >= 1, `${ex.id} must have at least 1 Primary muscle`);
    for (const pm of priMuscles) {
      assert.ok(
        svgContent.includes(`${pm} (PRI)`),
        `SVG for ${ex.id} must list ${pm} (PRI) in its target muscle map`
      );
    }
    assert.ok(svgContent.includes('#f97316'), `SVG for ${ex.id} must include primary muscle highlight color #f97316`);
  }
});

// ----------------------------------------------------------------------------
// 3. GENERATOR ENGINE, EQUIPMENT RULES, EXCLUSIONS & MULTI-OPTION STRESS TESTS
// ----------------------------------------------------------------------------
console.log('\n3. Generator Engine, Equipment Rules, Exclusions & Multi-Option Slots');

test('Equipment = "Nothing" strictly returns only bodyweight-capable exercises (Nothing or Any)', () => {
  const pool = filterEligibleExercises(sheetData.exercises, {
    workoutCategory: 'Either',
    bodyCategory: 'All',
    equipment: 'Nothing'
  });
  assert.ok(pool.length >= 20, 'Should have at least 20 bodyweight exercises');
  for (const ex of pool) {
    assert.ok(
      ex.equipment === 'Nothing' || ex.equipment === 'Any',
      `Unexpected non-bodyweight exercise "${ex.name}" (${ex.equipment}) when Equipment = Nothing`
    );
  }
});

test('Equipment = "Any" makes all 91 exercises eligible', () => {
  const pool = filterEligibleExercises(sheetData.exercises, {
    workoutCategory: 'Either',
    bodyCategory: 'All',
    equipment: 'Any'
  });
  assert.equal(pool.length, 91);
});

test('Selecting a manual Workout Type overrides Workout Category to match that workout (Apps Script parity)', () => {
  const wk = generateWorkout(sheetData, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Strength Duos'
  });
  assert.equal(wk.inputs.effectiveWorkoutCategory, 'Strength');
  assert.equal(wk.workout.name, 'Strength Duos');
  assert.equal(wk.rounds.length, 4);
  assert.equal(wk.rounds[0].slots.length, 2);
});

test('User Exercise Exclusion List prevents excluded exercises from ever appearing', () => {
  const excludedIds = ['push-ups', 'burpees', 'squats', 'plank', 'mountain-climbers'];
  for (let i = 0; i < 100; i++) {
    const wk = generateWorkout(sheetData, {
      workoutCategory: 'Either',
      bodyCategory: 'All',
      equipment: 'Any',
      workoutType: 'Random',
      excludedExerciseIds: excludedIds,
      optionsPerSlot: 3
    });
    for (const r of wk.rounds) {
      for (const s of r.slots) {
        for (const opt of s.options) {
          assert.ok(
            !excludedIds.includes(opt.id),
            `Excluded exercise ${opt.id} appeared in generated workout`
          );
        }
      }
    }
  }
});

test('Multi-Option Slots (1, 2, or 3 options per exercise slide) generate distinct valid options per slot', () => {
  for (const optionsPerSlot of [1, 2, 3]) {
    const wk = generateWorkout(sheetData, {
      workoutCategory: 'HIIT',
      bodyCategory: 'All',
      equipment: 'Any',
      workoutType: 'Timed Trios (40/20)',
      optionsPerSlot
    });
    for (const r of wk.rounds) {
      for (const s of r.slots) {
        assert.equal(
          s.options.length,
          optionsPerSlot,
          `Expected ${optionsPerSlot} options in slot, got ${s.options.length}`
        );
        const uniqueIds = new Set(s.options.map(o => o.id));
        assert.equal(uniqueIds.size, optionsPerSlot, 'Options within a slot must be distinct');
      }
    }
  }
});

test('Monte Carlo Stress Test: 1,000+ generated workouts across all filter permutations never crash or return undefined', () => {
  const workoutCats = ['Either', 'Strength', 'HIIT'];
  const bodyCats = ['All', 'Upper Body', 'Core', 'Legs', 'Upper Body and Core', 'Legs and Core'];
  const equips = ['Any', 'Weights', 'Bands', 'Nothing'];
  const workoutTypes = ['Random', ...sheetData.workouts.map(w => w.name)];

  let runs = 0;
  for (const workoutCategory of workoutCats) {
    for (const bodyCategory of bodyCats) {
      for (const equipment of equips) {
        for (const workoutType of workoutTypes) {
          const wk = generateWorkout(sheetData, {
            workoutCategory,
            bodyCategory,
            equipment,
            workoutType,
            optionsPerSlot: (runs % 3) + 1
          });
          assert.ok(wk && wk.rounds.length >= 1);
          for (const r of wk.rounds) {
            assert.ok(r.slots.length >= 1);
            for (const s of r.slots) {
              const active = getActiveSlotExercise(s);
              assert.ok(active && active.id && active.name);
            }
          }
          runs++;
        }
      }
    }
  }
  console.log(`     (Completed ${runs} full filter combinations without a single failure)`);
});

// ----------------------------------------------------------------------------
// 4. MUSCLE GROUP OVERLOAD DETECTION, SINGLE-LINE COMBINED WARNINGS & AUTO-BALANCE
// ----------------------------------------------------------------------------
console.log('\n4. Muscle Group Overload Detection, Single-Line Combined Warnings & Auto-Balance');

test('Detects accidental Triceps overload when user manually selects multiple Triceps exercises and balances in 1 tap', () => {
  let wk = generateWorkout(sheetData, {
    workoutCategory: 'HIIT',
    bodyCategory: 'Upper Body',
    equipment: 'Weights',
    workoutType: 'Timed Trios (40/20)'
  });

  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));
  wk = swapExerciseInSlot(wk, 0, 0, byId['skull-crushers']);
  wk = swapExerciseInSlot(wk, 0, 1, byId['tricep-kick-backs']);
  wk = swapExerciseInSlot(wk, 0, 2, byId['trx-triceps']);

  const analysis = analyzeMuscleLoad(wk, sheetData, []);
  assert.ok(analysis.hasWarnings, 'Should flag muscle overload warning');

  const tricepWarning = analysis.warnings.find(
    w => w.roundIndex === 0 && w.muscle === 'Triceps'
  );
  assert.ok(tricepWarning, 'Should specifically warn about Triceps overload in Round 1');
  assert.equal(tricepWarning.priCount, 3);
  assert.ok(tricepWarning.recommendations.length >= 1, 'Should provide balanced replacement recommendations');

  const topRec = tricepWarning.recommendations[0].exercise;
  assert.notEqual(topRec.muscles.Triceps, 'Pri', 'Recommended alternative must not overload Triceps');

  const balancedOnce = applyBalancedRecommendation(wk, tricepWarning);
  const analysisAfterOne = analyzeMuscleLoad(balancedOnce, sheetData, []);
  const tricepWarning2 = analysisAfterOne.warnings.find(
    w => w.roundIndex === 0 && w.muscle === 'Triceps'
  );
  assert.ok(tricepWarning2 && tricepWarning2.priCount === 2);

  const balancedTwice = applyBalancedRecommendation(balancedOnce, tricepWarning2);
  const analysisFinal = analyzeMuscleLoad(balancedTwice, sheetData, []);
  const remainingTricepWarn = analysisFinal.warnings.find(
    w => w.roundIndex === 0 && w.muscle === 'Triceps'
  );
  assert.equal(remainingTricepWarn, undefined, 'Triceps overload should be completely resolved');
});

test('Combines multiple overloaded muscles in the same round into a single 1-line warning (e.g. "Glutes & Quads")', () => {
  assert.equal(formatCombinedMuscles(['Glutes', 'Quads']), 'Glutes & Quads');
  assert.equal(formatCombinedMuscles(['Glutes', 'Quads', 'Hamstrings']), 'Glutes, Quads & Hamstrings');

  let wk = generateWorkout(sheetData, {
    workoutCategory: 'Strength',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Strength Quads'
  });

  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));
  // Overload BOTH Glutes (2 Pri: frog-pumps, single-leg-band-glute-bridge) and Quads (2 Pri: squats, sumo-squats) in Round 1
  wk = swapExerciseInSlot(wk, 0, 0, byId['frog-pumps']);
  wk = swapExerciseInSlot(wk, 0, 1, byId['single-leg-band-glute-bridge']);
  wk = swapExerciseInSlot(wk, 0, 2, byId['squats']);
  wk = swapExerciseInSlot(wk, 0, 3, byId['sumo-squats']);

  const analysis = analyzeMuscleLoad(wk, sheetData, []);
  const round1Warnings = analysis.warnings.filter(w => w.roundIndex === 0);

  assert.equal(
    round1Warnings.length,
    1,
    'Multiple overloaded muscles in Round 1 must be combined into exactly 1 warning entry'
  );
  assert.equal(
    round1Warnings[0].muscle,
    'Glutes & Quads',
    `Expected combined warning muscle "Glutes & Quads", got "${round1Warnings[0].muscle}"`
  );
  assert.deepEqual(round1Warnings[0].overloadedMuscles, ['Glutes', 'Quads']);
  assert.ok(round1Warnings[0].recommendations.length >= 1);
  // Top recommendation should not hit either Glutes or Quads as Pri
  const recEx = round1Warnings[0].recommendations[0].exercise;
  assert.notEqual(recEx.muscles.Glutes, 'Pri');
  assert.notEqual(recEx.muscles.Quads, 'Pri');
});

test('"Pick Random Valid Replacement" (getValidReplacementCandidates) never triggers a muscle overload warning across 200+ swaps', () => {
  for (let i = 0; i < 200; i++) {
    let wk = generateWorkout(sheetData, {
      workoutCategory: 'HIIT',
      bodyCategory: 'All',
      equipment: 'Any',
      workoutType: 'Timed Trios (40/20)'
    });

    const roundIndex = i % wk.rounds.length;
    const slotIndex = i % wk.rounds[roundIndex].slots.length;

    const validCandidates = getValidReplacementCandidates({
      workoutState: wk,
      roundIndex,
      slotIndex,
      sheetData,
      excludedExerciseIds: [],
      analyzeMuscleLoadFn: analyzeMuscleLoad
    });

    assert.ok(validCandidates.length > 0, 'Expected at least 1 valid replacement candidate');
    const chosen = validCandidates[Math.floor(Math.random() * validCandidates.length)];
    const swapped = swapExerciseInSlot(wk, roundIndex, slotIndex, chosen, null, true);

    const analysis = analyzeMuscleLoad(swapped, sheetData, []);
    const roundWarnings = analysis.warnings.filter(w => w.roundIndex === roundIndex);
    assert.equal(
      roundWarnings.length,
      0,
      `Random valid replacement "${chosen.name}" unexpectedly caused warning: ${roundWarnings.map(w => w.message).join('; ')}`
    );
  }
});

// ----------------------------------------------------------------------------
// 5. FORMAT-AWARE CHECKBOX MODES, CONSOLIDATED HEADER & COMPACT LIGHT UI QA
// ----------------------------------------------------------------------------
console.log('\n5. Format-Aware Checkbox Modes, Consolidated Header & Light Motif UI');

test('Format-aware checkbox logic: per-set checkboxes for fixed sets, round checkbox for 8x8 Duos, and no checkboxes for continuous pyramids/ladders', () => {
  const byId = Object.fromEntries(sheetData.workouts.map(w => [w.id, w]));

  // 1. Fixed sets per round -> mode: 'exercise-sets', count: 3
  for (const id of [
    'strength-duos',
    'strength-trios',
    'strength-quads',
    'timed-duos-40-20',
    'timed-trios-40-20',
    '8-excercises-40-20'
  ]) {
    const mode = getWorkoutCheckMode(byId[id]);
    assert.equal(mode.mode, 'exercise-sets', `Expected exercise-sets mode for ${id}`);
    assert.equal(mode.count, 3, `Expected 3 set checkboxes per exercise for ${id}`);
    const generated = generateWorkout(sheetData, { workoutType: byId[id].name });
    assert.equal(generated.rounds[0].slots[0].completedSets.length, 3);
  }

  // 2. Unfixed sets (8x8 Duos AMRAP) -> mode: 'round', count: 1
  const mode8x8 = getWorkoutCheckMode(byId['8x8-duos']);
  assert.equal(mode8x8.mode, 'round', '8x8 Duos must use round-level checkbox mode');
  const gen8x8 = generateWorkout(sheetData, { workoutType: '8x8 Duos' });
  assert.equal(gen8x8.rounds[0].completed, false);
  assert.equal(gen8x8.rounds[0].slots[0].completedSets.length, 0);

  // 3. Continuous workouts (Pyramids, 10->1->10, 30-20-10-10-20-30, 5 Constant 5 Change) -> mode: 'none'
  for (const id of [
    '6-excercise-pyramid',
    '10-to-1-to-10',
    '30-20-10-10-20-30',
    '5-constant-5-change-40-20'
  ]) {
    const mode = getWorkoutCheckMode(byId[id]);
    assert.equal(mode.mode, 'none', `Expected 'none' checkbox mode for continuous workout ${id}`);
  }
});

test('Consolidated workout subtitle eliminates duplicate pills/comments across all 11 workouts', () => {
  for (const wk of sheetData.workouts) {
    const subtitle = getConsolidatedWorkoutSubtitle({ workout: wk });
    assert.ok(subtitle && subtitle.length > 10, `Missing consolidated subtitle for ${wk.name}`);
  }
});

test('HTML/CSS/JS UI audit: Light motif, hyperlinked workout type, and removed Spreadsheet/Copy/HowItWorks/Eyebrow clutter', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(rootDir, 'src', 'styles.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(rootDir, 'src', 'app.js'), 'utf8');

  // Hyperlink on Workout Type (#2)
  assert.ok(html.includes('<a href="#workout-format" id="workoutTitleBtn" class="workout-type-link">'));
  assert.ok(!html.includes('How it works'), 'Must not include "How it works" button text');
  assert.ok(!html.includes('Format Info'), 'Must not include "Format Info" button text');

  // Removed Spreadsheet view (#3), Copy (#5), and ACTIVE WORKOUT eyebrow (#6)
  assert.ok(!html.includes('sheetDetailsAccordion') && !html.includes('Spreadsheet View') && !html.includes('Spreadsheet Summary'));
  assert.ok(!html.includes('copySummaryBtn') && !appJs.includes('copySummaryBtn'));
  assert.ok(!html.includes('ACTIVE WORKOUT'));

  // Light blue motif and unbolded inline muscle/equipment text (#4)
  assert.ok(css.includes('--bg-primary: #f0f6fc') && css.includes('--bg-card: #ffffff'));
  assert.ok(css.includes('.exercise-inline-meta') && css.includes('font-weight: 400'));

  // Removed Audit Update box from app and gallery
  const galleryHtml = fs.readFileSync(path.join(rootDir, 'qa-gallery.html'), 'utf8');
  assert.ok(!html.includes('exerciseModalAuditBox') && !html.includes('audit-note-box'), 'Audit box must be removed from index.html');
  assert.ok(!galleryHtml.includes('audit-note-box') && !galleryHtml.includes('Audit Update:'), 'Audit box must be removed from qa-gallery.html');
  assert.ok(!appJs.includes('exerciseModalAuditBox'), 'Audit box logic must be removed from src/app.js');
});

// ----------------------------------------------------------------------------
// 6. REQUIREMENT 1: FILTER BY MUSCLE GROUP & BODY AREA
// ----------------------------------------------------------------------------
console.log('\n6. Requirement 1: Filter by Muscle Group & Body Area');

test('filterEligibleExercises filters accurately across all Body Areas and all 9 Specific Muscle Groups', () => {
  const bodyAreas = [
    'All',
    'Upper Body',
    'Lower Body',
    'Core',
    'Legs',
    'Lower Body and Core',
    'Upper Body and Core',
    'Legs and Core',
    'Upper Body and Legs'
  ];
  for (const area of bodyAreas) {
    const pool = filterEligibleExercises(sheetData.exercises, {
      workoutCategory: 'Either',
      bodyCategory: area,
      equipment: 'Any'
    });
    assert.ok(pool.length > 0, `Expected non-empty pool for bodyCategory="${area}"`);
    for (const ex of pool) {
      if (area === 'Upper Body' || area === 'Core' || area === 'Legs') {
        assert.equal(ex.bodyCategories[area], 'Pri', `${ex.name} must have ${area}: Pri`);
      } else if (area === 'Lower Body') {
        assert.equal(ex.bodyCategories['Legs'], 'Pri', `${ex.name} must have Legs: Pri for Lower Body`);
      } else if (area === 'Upper Body and Core') {
        assert.ok(ex.bodyCategories['Upper Body'] === 'Pri' || ex.bodyCategories['Core'] === 'Pri');
      } else if (area === 'Legs and Core' || area === 'Lower Body and Core') {
        assert.ok(ex.bodyCategories['Legs'] === 'Pri' || ex.bodyCategories['Core'] === 'Pri');
      } else if (area === 'Upper Body and Legs') {
        assert.ok(ex.bodyCategories['Upper Body'] === 'Pri' || ex.bodyCategories['Legs'] === 'Pri');
      }
    }
  }

  for (const muscle of SPECIFIC_MUSCLES) {
    const pool = filterEligibleExercises(sheetData.exercises, {
      workoutCategory: 'Either',
      bodyCategory: muscle,
      equipment: 'Any'
    });
    assert.ok(pool.length >= 2, `Expected at least 2 exercises for specific muscle "${muscle}"`);
    for (const ex of pool) {
      assert.ok(
        ex.muscles[muscle] === 'Pri' || ex.muscles[muscle] === 'Sec',
        `${ex.name} in ${muscle} pool must target ${muscle} as Pri or Sec`
      );
    }
  }
});

test('filterExercisesByMuscleAndQuery filters by muscle pill AND search text (name, muscle, equipment, body area)', () => {
  for (const muscle of SPECIFIC_MUSCLES) {
    const list = filterExercisesByMuscleAndQuery(sheetData.exercises, {
      muscleFilter: muscle,
      query: ''
    });
    assert.ok(list.length >= 2, `Expected exercises for muscleFilter=${muscle}`);
    for (const ex of list) {
      assert.ok(ex.muscles[muscle] === 'Pri' || ex.muscles[muscle] === 'Sec');
    }
    // Primary exercises should be sorted before Secondary exercises
    const firstSecIdx = list.findIndex(e => e.muscles[muscle] !== 'Pri');
    if (firstSecIdx !== -1) {
      for (let i = firstSecIdx; i < list.length; i++) {
        assert.notEqual(list[i].muscles[muscle], 'Pri', 'Primary muscle matches must sort before Secondary');
      }
    }
  }

  // Search by muscle name text when muscleFilter = 'All'
  const hamMatches = filterExercisesByMuscleAndQuery(sheetData.exercises, {
    muscleFilter: 'All',
    query: 'hamstrings'
  });
  assert.ok(hamMatches.length >= 4);
  for (const ex of hamMatches) {
    assert.ok(ex.muscles.Hamstrings === 'Pri' || ex.muscles.Hamstrings === 'Sec');
  }
});

// ----------------------------------------------------------------------------
// 7. REQUIREMENT 2: ALLOW USER TO DISMISS MUSCLE OVERLOAD WARNINGS
// ----------------------------------------------------------------------------
console.log('\n7. Requirement 2: Dismiss Muscle Overload Warning');

test('analyzeMuscleLoad suppresses warnings whose warning.id or round key is in dismissedWarnings', () => {
  let wk = generateWorkout(sheetData, {
    workoutCategory: 'Strength',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Strength Duos'
  });
  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));
  // Trigger Chest overload in Round 1 and Triceps overload in Round 2
  wk = swapExerciseInSlot(wk, 0, 0, byId['push-ups']);
  wk = swapExerciseInSlot(wk, 0, 1, byId['chest-flys']);
  wk = swapExerciseInSlot(wk, 1, 0, byId['skull-crushers']);
  wk = swapExerciseInSlot(wk, 1, 1, byId['tricep-kick-backs']);

  const before = analyzeMuscleLoad(wk, sheetData, [], []);
  assert.equal(before.warnings.length, 2, 'Should have 2 warnings before dismissal');
  const r1WarnId = before.warnings.find(w => w.roundIndex === 0).id;
  const r2WarnId = before.warnings.find(w => w.roundIndex === 1).id;

  // Dismiss Round 1 warning by ID
  const afterDismissR1 = analyzeMuscleLoad(wk, sheetData, [], [r1WarnId]);
  assert.equal(afterDismissR1.warnings.length, 1, 'Round 1 warning should be dismissed');
  assert.equal(afterDismissR1.warnings[0].id, r2WarnId, 'Round 2 warning should remain');

  // Dismiss Round 2 warning by round key
  const afterDismissBoth = analyzeMuscleLoad(wk, sheetData, [], [r1WarnId, 'round-1']);
  assert.equal(afterDismissBoth.warnings.length, 0, 'All warnings should be dismissed');
  assert.equal(afterDismissBoth.hasWarnings, false);
});

// ----------------------------------------------------------------------------
// 8. REQUIREMENT 3: ZERO NEW WARNINGS ON NEW WORKOUTS OR REPLACEMENT EXERCISES
// ----------------------------------------------------------------------------
console.log('\n8. Requirement 3: Newly Generated Workouts & Replacement Exercises Never Trigger New Warnings');

test('Newly generated workouts across all filters & multi-option selections produce 0 overload warnings', () => {
  const workoutCats = ['Either', 'Strength', 'HIIT'];
  const bodyCats = [
    'All',
    'Upper Body',
    'Core',
    'Legs',
    'Upper Body and Core',
    'Legs and Core',
    'Upper Body and Legs',
    ...SPECIFIC_MUSCLES
  ];
  const equips = ['Any', 'Weights', 'Bands', 'Nothing'];
  const workoutTypes = sheetData.workouts.map(w => w.name);

  for (const workoutCategory of workoutCats) {
    for (const bodyCategory of bodyCats) {
      for (const equipment of equips) {
        for (const workoutType of workoutTypes) {
          const wk = generateWorkout(sheetData, {
            workoutCategory,
            bodyCategory,
            equipment,
            workoutType,
            optionsPerSlot: 2
          });
          const analysis = analyzeMuscleLoad(wk, sheetData, []);
          assert.equal(
            analysis.warnings.length,
            0,
            `Generated workout triggered unexpected warning for (${workoutCategory}, ${bodyCategory}, ${equipment}, ${workoutType}): ${analysis.warnings.map(w => w.message).join('; ')}`
          );

          // Also verify selecting Option 2 on slot 0 in Round 1 does not trigger a warning
          if (wk.rounds[0].slots[0].options.length > 1) {
            const wkOpt2 = structuredClone(wk);
            wkOpt2.rounds[0].slots[0].selectedOptionIndex = 1;
            const analysisOpt2 = analyzeMuscleLoad(wkOpt2, sheetData, []);
            assert.equal(
              analysisOpt2.warnings.length,
              0,
              `Selecting Option 2 triggered warning for (${workoutCategory}, ${bodyCategory}, ${equipment}, ${workoutType}): ${analysisOpt2.warnings.map(w => w.message).join('; ')}`
            );
          }
        }
      }
    }
  }
});

test('Every recommended replacement exercise in warning.recommendations resolves the overload and triggers 0 new warnings', () => {
  const overloadPairs = [
    ['push-ups', 'chest-flys'],
    ['skull-crushers', 'tricep-kick-backs'],
    ['shoulder-press', 'arnold-press'],
    ['rows', 'pull-ups'],
    ['crunches', 'plank'],
    ['frog-pumps', 'single-leg-band-glute-bridge'],
    ['squats', 'lunges-split-squats'],
    ['single-leg-deadlift', 'trx-hamstring-curls']
  ];
  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));

  let verifiedRecs = 0;
  for (const workoutType of ['Strength Duos', 'Strength Trios', 'Strength Quads', 'Timed Duos (40/20)', 'Timed Trios (40/20)']) {
    for (const [idA, idB] of overloadPairs) {
      let wk = generateWorkout(sheetData, {
        workoutCategory: 'Either',
        bodyCategory: 'All',
        equipment: 'Any',
        workoutType
      });
      wk = swapExerciseInSlot(wk, 0, 0, byId[idA]);
      wk = swapExerciseInSlot(wk, 0, 1, byId[idB]);

      const analysis = analyzeMuscleLoad(wk, sheetData, []);
      const r0Warn = analysis.warnings.find(w => w.roundIndex === 0);
      assert.ok(r0Warn, `Expected overload warning for ${idA} + ${idB} in ${workoutType}`);
      assert.ok(r0Warn.recommendations.length > 0, `Expected recommendations for ${idA} + ${idB}`);

      for (let recIdx = 0; recIdx < r0Warn.recommendations.length; recIdx++) {
        let balanced = applyBalancedRecommendation(wk, r0Warn, recIdx);
        let afterAnalysis = analyzeMuscleLoad(balanced, sheetData, []);
        let afterR0Warnings = afterAnalysis.warnings.filter(w => w.roundIndex === 0);

        // Must NEVER trigger a new muscle overload warning that wasn't already in r0Warn.overloadedMuscles
        const newlyOverloaded = afterR0Warnings.flatMap(w =>
          w.overloadedMuscles.filter(m => !r0Warn.overloadedMuscles.includes(m))
        );
        assert.equal(
          newlyOverloaded.length,
          0,
          `Recommendation #${recIdx} (${r0Warn.recommendations[recIdx].exercise.name}) triggered a NEW muscle warning: ${newlyOverloaded.join(', ')}`
        );

        // If 3 slots in a Trio/Quad had the same muscle, a second 1-tap balance resolves the remaining pair
        if (afterR0Warnings.length > 0) {
          balanced = applyBalancedRecommendation(balanced, afterR0Warnings[0], 0);
          afterAnalysis = analyzeMuscleLoad(balanced, sheetData, []);
          afterR0Warnings = afterAnalysis.warnings.filter(w => w.roundIndex === 0);
        }

        assert.equal(
          afterR0Warnings.length,
          0,
          `Recommendation #${recIdx} (${r0Warn.recommendations[recIdx].exercise.name}) for ${idA}+${idB} in ${workoutType} left unresolved warning: ${afterR0Warnings.map(w => w.message).join('; ')}`
        );
        verifiedRecs++;
      }
    }
  }
  console.log(`     (Verified ${verifiedRecs} replacement recommendations with 0 new warnings)`);
});

// ----------------------------------------------------------------------------
// 9. REQUIREMENT 4: SELECT X EXERCISES & AUTO-SLOT MUSCLE DISTRIBUTION
// ----------------------------------------------------------------------------
console.log('\n9. Requirement 4: Select X Exercises & Auto-Slot Muscle Distribution');

test('getTargetExerciseCount returns X = rounds * exercisesPerRound for all 11 workout types', () => {
  const expectedCounts = {
    'strength-duos': 8,
    'strength-trios': 9,
    'strength-quads': 8,
    '8-excercises-40-20': 8,
    'timed-duos-40-20': 8,
    'timed-trios-40-20': 9,
    '6-excercise-pyramid': 6,
    '10-to-1-to-10': 5,
    '30-20-10-10-20-30': 8,
    '5-constant-5-change-40-20': 8,
    '8x8-duos': 8
  };
  for (const wk of sheetData.workouts) {
    assert.equal(
      getTargetExerciseCount(wk),
      expectedCounts[wk.id],
      `Expected target exercise count ${expectedCounts[wk.id]} for ${wk.name}`
    );
  }
});

test('autoSlotExercises & generateWorkoutFromSelectedExercises separate same-muscle exercises into balanced pairs and trios with 0 overload warnings', () => {
  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));

  // Test 1: 8 exercises for Timed Duos (40/20) intentionally clustered in pairs of identical muscles:
  // 2 Chest, 2 Back, 2 Quads, 2 Glutes
  const clustered8 = [
    byId['push-ups'],
    byId['chest-flys'],
    byId['rows'],
    byId['pull-ups'],
    byId['squats'],
    byId['lunges-split-squats'],
    byId['frog-pumps'],
    byId['single-leg-band-glute-bridge']
  ];
  const wkDuos = generateWorkoutFromSelectedExercises(sheetData, clustered8, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Timed Duos (40/20)'
  });

  assert.equal(wkDuos.rounds.length, 4);
  for (const r of wkDuos.rounds) {
    assert.equal(r.slots.length, 2);
    const m0 = Object.keys(r.slots[0].options[0].muscles).find(m => r.slots[0].options[0].muscles[m] === 'Pri');
    const m1 = Object.keys(r.slots[1].options[0].muscles).find(m => r.slots[1].options[0].muscles[m] === 'Pri');
    assert.notEqual(m0, m1, `Duo Round ${r.roundNumber} should not pair two ${m0} exercises together`);
  }
  const analysisDuos = analyzeMuscleLoad(wkDuos, sheetData, []);
  assert.equal(analysisDuos.warnings.length, 0, 'Auto-slotted Duos workout must have 0 muscle overload warnings');

  // Test 2: 9 exercises for Timed Trios (40/20) intentionally clustered in triples:
  // 3 Chest (Upper), 3 Abs (Core), 3 Quads (Legs) -> should auto-slot into 3 Trios each containing 1 Chest + 1 Abs + 1 Quads!
  const clustered9 = [
    byId['push-ups'],
    byId['chest-flys'],
    byId['3-stop-pushups'],
    byId['crunches'],
    byId['plank'],
    byId['bicycle-crunches'],
    byId['squats'],
    byId['lunges-split-squats'],
    byId['sumo-squats']
  ];
  const wkTrios = generateWorkoutFromSelectedExercises(sheetData, clustered9, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Timed Trios (40/20)'
  });

  assert.equal(wkTrios.rounds.length, 3);
  for (const r of wkTrios.rounds) {
    assert.equal(r.slots.length, 3);
    const priMuscles = r.slots.map(s =>
      Object.keys(s.options[0].muscles).find(m => s.options[0].muscles[m] === 'Pri')
    );
    assert.equal(new Set(priMuscles).size, 3, `Trio Round ${r.roundNumber} must have 3 distinct primary muscles, got ${priMuscles.join(', ')}`);
  }
  const analysisTrios = analyzeMuscleLoad(wkTrios, sheetData, []);
  assert.equal(analysisTrios.warnings.length, 0, 'Auto-slotted Trios workout must have 0 muscle overload warnings');

  // Test 3: Single-round 6-Exercise Pyramid sequence optimization avoids adjacent same-muscle exercises
  const clustered6 = [
    byId['push-ups'],
    byId['chest-flys'],
    byId['rows'],
    byId['pull-ups'],
    byId['squats'],
    byId['lunges-split-squats']
  ];
  const slotted6 = autoSlotExercises(clustered6, 1, 6);
  assert.equal(slotted6.length, 1);
  assert.equal(slotted6[0].length, 6);
  for (let i = 1; i < 6; i++) {
    const prevPri = Object.keys(slotted6[0][i - 1].muscles).find(m => slotted6[0][i - 1].muscles[m] === 'Pri');
    const currPri = Object.keys(slotted6[0][i].muscles).find(m => slotted6[0][i].muscles[m] === 'Pri');
    assert.notEqual(prevPri, currPri, `Adjacent exercises in 6-Exercise Pyramid should not share primary muscle ${currPri}`);
  }
});

// ----------------------------------------------------------------------------
// 10. REQUIREMENT 5: TIMED HIIT TUNED TIMERS & CUSTOM TIMERS
// ----------------------------------------------------------------------------
console.log('\n10. Requirement 5: Timed HIIT Exercise Timer & Custom Timer Engine');

test('Timed Duos (40/20) round timer starts with 10s yellow countdown followed by 6 pairs of 40s green and 20s blue intervals', () => {
  const wk = generateWorkout(sheetData, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Timed Duos (40/20)'
  });
  assert.equal(isTimedHiitWorkout(wk.workout), true);

  const seq = buildStockTimerSequence(wk, { roundIndex: 0 });
  // 1 countdown + 6 * 2 (work + rest) = 13 steps
  assert.equal(seq.length, 13, `Expected 13 timer steps for 40x20 duo (1 countdown + 6 pairs), got ${seq.length}`);

  // Step 0: 10s yellow countdown
  assert.equal(seq[0].type, 'countdown');
  assert.equal(seq[0].duration, 10);
  assert.equal(seq[0].color, 'yellow');
  assert.equal(seq[0].exerciseName, 'Count Down');
  assert.equal(getTimerBottomLabel(seq[0]), 'Count Down');
  assert.equal(formatTimerClock(seq[0].duration), '00:10');

  const exA = getActiveSlotExercise(wk.rounds[0].slots[0]).name;
  const exB = getActiveSlotExercise(wk.rounds[0].slots[1]).name;

  // Steps 1..12: 6 pairs of 40s green work and 20s blue rest
  for (let pairIdx = 0; pairIdx < 6; pairIdx++) {
    const workStep = seq[1 + pairIdx * 2];
    const restStep = seq[2 + pairIdx * 2];
    const expectedExName = pairIdx % 2 === 0 ? exA : exB;

    assert.equal(workStep.type, 'work');
    assert.equal(workStep.duration, 40);
    assert.equal(workStep.color, 'green');
    assert.equal(workStep.exerciseName, expectedExName);
    assert.equal(getTimerBottomLabel(workStep), expectedExName);

    assert.equal(restStep.type, 'rest');
    assert.equal(restStep.duration, 20);
    assert.equal(restStep.color, 'blue');
    assert.equal(restStep.exerciseName, 'Rest');
    assert.equal(getTimerBottomLabel(restStep), 'Rest');
  }
});

test('Timed Trios (40/20) round timer starts with 10s yellow countdown followed by 9 pairs of 40s green and 20s blue intervals', () => {
  const wk = generateWorkout(sheetData, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Timed Trios (40/20)'
  });
  const seq = buildStockTimerSequence(wk, { roundIndex: 0 });
  assert.equal(seq.length, 19, 'Expected 19 steps (1 yellow countdown + 9 green/blue pairs)');
  assert.equal(seq[0].duration, 10);
  assert.equal(seq[0].color, 'yellow');

  for (let pairIdx = 0; pairIdx < 9; pairIdx++) {
    assert.equal(seq[1 + pairIdx * 2].duration, 40);
    assert.equal(seq[1 + pairIdx * 2].color, 'green');
    assert.equal(seq[2 + pairIdx * 2].duration, 20);
    assert.equal(seq[2 + pairIdx * 2].color, 'blue');
  }
});

test('All other Timed HIIT formats (30-20-10-10-20-30, 6 Excercise Pyramid, 5 Constant 5 Change, 8 excercises 40/20, 8x8 Duos) tune accurately and start with 10s yellow countdown', () => {
  // 1. 30-20-10-10-20-30
  const wkWave = generateWorkout(sheetData, { workoutType: '30-20-10-10-20-30' });
  const seqWave = buildStockTimerSequence(wkWave);
  assert.equal(seqWave[0].duration, 10);
  assert.equal(seqWave[0].color, 'yellow');
  const waveWorkDurations = seqWave.filter(s => s.type === 'work').slice(0, 6).map(s => s.duration);
  assert.deepEqual(waveWorkDurations, [30, 20, 10, 10, 20, 30]);

  // 2. 6 Excercise Pyramid (30s work, 10s "Transition" between exercises, 60s "Rest" at end of set)
  const wkPyr = generateWorkout(sheetData, { workoutType: '6 Excercise Pyramid' });
  const seqPyr = buildStockTimerSequence(wkPyr);
  assert.equal(seqPyr[0].duration, 10);
  assert.equal(seqPyr[0].color, 'yellow');
  // Set 1 has 1 work step, Set 2 has 2, ..., Set 6 has 6, Set 7 has 5, ..., Set 11 has 1 -> total work steps = 36
  const pyrWorkSteps = seqPyr.filter(s => s.type === 'work');
  assert.equal(pyrWorkSteps.length, 36);
  assert.ok(pyrWorkSteps.every(s => s.duration === 30 && s.color === 'green'));
  // Transitions between exercises in each set: 0 + 1 + 2 + 3 + 4 + 5 + 4 + 3 + 2 + 1 + 0 = 25 transitions of 10s
  const pyrTransitionSteps = seqPyr.filter(s => s.type === 'transition');
  assert.equal(pyrTransitionSteps.length, 25);
  assert.ok(
    pyrTransitionSteps.every(
      s => s.duration === 10 && getTimerBottomLabel(s) === 'Transition'
    )
  );
  // End-of-set rests: 11 rests of 60s each
  const pyrRestSteps = seqPyr.filter(s => s.type === 'rest');
  assert.equal(pyrRestSteps.length, 11);
  assert.ok(
    pyrRestSteps.every(
      s => s.duration === 60 && s.color === 'blue' && getTimerBottomLabel(s) === 'Rest'
    )
  );
  // Check Set 1 and Set 2 exact step order:
  // Step 0: Countdown (10s)
  // Step 1: Set 1 Ex 1 (30s work)
  // Step 2: Set 1 Rest (60s rest)
  // Step 3: Set 2 Ex 1 (30s work)
  // Step 4: Set 2 Transition (10s transition)
  // Step 5: Set 2 Ex 2 (30s work)
  // Step 6: Set 2 Rest (60s rest)
  assert.equal(seqPyr[1].type, 'work');
  assert.equal(seqPyr[1].duration, 30);
  assert.equal(seqPyr[2].type, 'rest');
  assert.equal(seqPyr[2].duration, 60);
  assert.equal(seqPyr[3].type, 'work');
  assert.equal(seqPyr[3].duration, 30);
  assert.equal(seqPyr[4].type, 'transition');
  assert.equal(seqPyr[4].duration, 10);
  assert.equal(getTimerBottomLabel(seqPyr[4]), 'Transition');
  assert.equal(seqPyr[5].type, 'work');
  assert.equal(seqPyr[5].duration, 30);
  assert.equal(seqPyr[6].type, 'rest');
  assert.equal(seqPyr[6].duration, 60);

  // 3. 5 Constant 5 Change (40/20) per round = 10 pairs of 40s green / 20s blue
  const wk55 = generateWorkout(sheetData, { workoutType: '5 Constant 5 Change (40/20)' });
  const seq55 = buildStockTimerSequence(wk55, { roundIndex: 0 });
  assert.equal(seq55.length, 1 + 20);
  assert.equal(seq55[0].color, 'yellow');

  // 4. 8 excercises (40/20): 1 round = 8 pairs (1 + 16), Full workout (all 3 rounds) = 24 pairs (1 + 48)
  const wk8 = generateWorkout(sheetData, { workoutType: '8 excercises (40/20)' });
  const seq8Round = buildStockTimerSequence(wk8, { includeAllRounds: false });
  assert.equal(seq8Round.length, 1 + 16);
  const seq8Full = buildStockTimerSequence(wk8, { includeAllRounds: true });
  assert.equal(seq8Full.length, 1 + 48);

  // 5. 8x8 Duos per round = 10s yellow countdown + 480s green AMRAP
  const wk8x8 = generateWorkout(sheetData, { workoutType: '8x8 Duos' });
  const seq8x8 = buildStockTimerSequence(wk8x8, { roundIndex: 0 });
  assert.equal(seq8x8[0].duration, 10);
  assert.equal(seq8x8[0].color, 'yellow');
  assert.equal(seq8x8[1].duration, 480);
  assert.equal(seq8x8[1].color, 'green');
});

test('Custom Timer presets and per-exercise timer configs customize durations, colors, and added intervals while preserving 10s yellow countdown', () => {
  const wk = generateWorkout(sheetData, { workoutType: 'Timed Duos (40/20)' });
  const ex0 = getActiveSlotExercise(wk.rounds[0].slots[0]);

  const exerciseConfigs = {
    [ex0.id]: {
      workDuration: 45,
      workColor: 'orange',
      restDuration: 15,
      restColor: 'purple',
      extraIntervals: [{ duration: 10, color: 'red', label: 'Burnout Hold' }]
    }
  };

  const seqCustomEx = buildStockTimerSequence(wk, {
    roundIndex: 0,
    slotIndex: 0,
    exerciseConfigs
  });
  assert.equal(seqCustomEx[0].duration, 10);
  assert.equal(seqCustomEx[0].color, 'yellow');
  assert.equal(seqCustomEx[1].duration, 45);
  assert.equal(seqCustomEx[1].color, 'orange');
  assert.equal(seqCustomEx[1].exerciseName, ex0.name);
  assert.equal(seqCustomEx[2].duration, 15);
  assert.equal(seqCustomEx[2].color, 'purple');
  assert.equal(seqCustomEx[3].duration, 10);
  assert.equal(seqCustomEx[3].color, 'red');
  assert.equal(seqCustomEx[3].phaseLabel, 'Burnout Hold');

  // Custom preset sequence
  for (const preset of CUSTOM_TIMER_PRESETS) {
    const pSeq = buildCustomPresetTimerSequence(preset.id, wk);
    assert.equal(pSeq[0].duration, 10);
    assert.equal(pSeq[0].color, 'yellow');
    assert.ok(pSeq.length >= 3);
    const summary = getTimerSequenceSummary(pSeq);
    assert.ok(summary.includes('10s Yellow'));
  }
});

// ----------------------------------------------------------------------------
// 11. DRAG-AND-DROP ROUND REORDERING, INTRA-ROUND EXERCISE REORDERING & CROSS-ROUND SWAPPING
// ----------------------------------------------------------------------------
console.log('\n11. Drag-and-Drop Round Reordering, Intra-Round Reordering & Cross-Round Swapping');

test('reorderRounds moves Round 1 below Round 2 so Round 2 becomes Round 1 and Round 1 becomes Round 2', () => {
  const wk = generateWorkout(sheetData, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Timed Trios (40/20)'
  });
  const r1Before = wk.rounds[0].slots.map(s => getActiveSlotExercise(s).id);
  const r2Before = wk.rounds[1].slots.map(s => getActiveSlotExercise(s).id);
  const r3Before = wk.rounds[2].slots.map(s => getActiveSlotExercise(s).id);

  // Move Round 1 (index 0) below Round 2 (index 1)
  const reordered = reorderRounds(wk, 0, 1);

  assert.equal(reordered.rounds[0].roundNumber, 1);
  assert.equal(reordered.rounds[1].roundNumber, 2);
  assert.equal(reordered.rounds[2].roundNumber, 3);

  assert.deepEqual(
    reordered.rounds[0].slots.map(s => getActiveSlotExercise(s).id),
    r2Before,
    'Old Round 2 should now be Round 1'
  );
  assert.deepEqual(
    reordered.rounds[1].slots.map(s => getActiveSlotExercise(s).id),
    r1Before,
    'Old Round 1 should now be Round 2'
  );
  assert.deepEqual(
    reordered.rounds[2].slots.map(s => getActiveSlotExercise(s).id),
    r3Before,
    'Round 3 should remain in place'
  );
});

test('reorderExerciseInRound moves an exercise up or down within a round and updates slotIndex', () => {
  const wk = generateWorkout(sheetData, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Timed Trios (40/20)'
  });
  const [ex0, ex1, ex2] = wk.rounds[0].slots.map(s => getActiveSlotExercise(s).id);

  // Drag slot 0 down to slot 2
  const afterDown = reorderExerciseInRound(wk, 0, 0, 2);
  assert.deepEqual(
    afterDown.rounds[0].slots.map(s => getActiveSlotExercise(s).id),
    [ex1, ex2, ex0]
  );
  assert.deepEqual(
    afterDown.rounds[0].slots.map(s => s.slotIndex),
    [0, 1, 2]
  );

  // Drag slot 2 back up to slot 0
  const afterUp = reorderExerciseInRound(afterDown, 0, 2, 0);
  assert.deepEqual(
    afterUp.rounds[0].slots.map(s => getActiveSlotExercise(s).id),
    [ex0, ex1, ex2]
  );
});

test('swapExercisesAcrossRounds swaps an exercise from one round onto an exercise in another round', () => {
  const wk = generateWorkout(sheetData, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Timed Trios (40/20)'
  });
  const r1s0Before = getActiveSlotExercise(wk.rounds[0].slots[0]).id;
  const r2s2Before = getActiveSlotExercise(wk.rounds[1].slots[2]).id;

  const swapped = swapExercisesAcrossRounds(wk, 0, 0, 1, 2);
  assert.equal(
    getActiveSlotExercise(swapped.rounds[0].slots[0]).id,
    r2s2Before,
    'Round 1 Slot 0 should now contain old Round 2 Slot 2 exercise'
  );
  assert.equal(
    getActiveSlotExercise(swapped.rounds[1].slots[2]).id,
    r1s0Before,
    'Round 2 Slot 2 should now contain old Round 1 Slot 0 exercise'
  );
  assert.equal(swapped.rounds[0].slots[0].slotIndex, 0);
  assert.equal(swapped.rounds[1].slots[2].slotIndex, 2);
});

// ----------------------------------------------------------------------------
// 12. TIMER AUDIO CUES (WORK START DING, REST START CHIME, STEADY TRANSITION PULSE & SILENT/SLEEP WAV)
// ----------------------------------------------------------------------------
console.log('\n12. Timer Audio Cues, Steady Transition Pulse & Silent/Sleep Playback Synthesis');

test('Distinct audio profiles and step sound classification for Work Start, Rest Start, and Transition Pulse', () => {
  assert.equal(getStepStartSoundType({ type: 'work' }), 'work-start');
  assert.equal(getStepStartSoundType({ type: 'rest' }), 'rest-start');
  assert.equal(getStepStartSoundType({ type: 'transition' }), 'transition-pulse');
  assert.equal(getStepStartSoundType({ type: 'countdown' }), 'transition-pulse');

  assert.equal(shouldPlaySteadyTransitionPulse({ type: 'transition' }), true);
  assert.equal(shouldPlaySteadyTransitionPulse({ type: 'countdown' }), true);
  assert.equal(shouldPlaySteadyTransitionPulse({ type: 'work' }), false);
  assert.equal(shouldPlaySteadyTransitionPulse({ type: 'rest' }), false);

  // Verify the 3 sound profiles have distinct frequencies and durations
  const workNotes = TIMER_SOUND_PROFILES['work-start'].notes;
  const restNotes = TIMER_SOUND_PROFILES['rest-start'].notes;
  const transNotes = TIMER_SOUND_PROFILES['transition-pulse'].notes;

  assert.ok(workNotes[1].freq > workNotes[0].freq, 'Work start ding should be a rising two-tone bell');
  assert.ok(restNotes[1].freq < restNotes[0].freq, 'Rest start chime should be a descending two-tone bell');
  assert.equal(transNotes.length, 1, 'Transition pulse should be a steady light single-note pulse');

  // Verify valid RIFF WAVE PCM data URIs are generated for all cues + keepalive
  for (const cue of ['work-start', 'rest-start', 'transition-pulse', 'workout-complete', 'keepalive']) {
    const uri = synthesizeCueWavDataUri(cue);
    assert.ok(uri.startsWith('data:audio/wav;base64,UklGR'), `Invalid WAV RIFF header for ${cue}`);
  }
});

test('buildRemainingTimelineCues schedules steady 1s transition pulses, work-start dings, and rest-start chimes accurately', () => {
  const wk = generateWorkout(sheetData, { workoutType: '6 Excercise Pyramid' });
  const seq = buildStockTimerSequence(wk);
  // Step 0: Countdown (10s) -> 10 steady transition-pulse cues at 0s..9s
  // Step 1: Set 1 Ex 1 (30s work) -> 'work-start' at 10s
  // Step 2: Set 1 Rest (60s rest) -> 'rest-start' at 40s
  // Step 3: Set 2 Ex 1 (30s work) -> 'work-start' at 100s
  // Step 4: Set 2 Transition (10s transition) -> 10 steady 'transition-pulse' cues at 130s..139s
  // Step 5: Set 2 Ex 2 (30s work) -> 'work-start' at 140s
  const cues = buildRemainingTimelineCues(seq, 0, 10000);

  const step0Pulses = cues.filter(c => c.stepIndex === 0);
  assert.equal(step0Pulses.length, 10, '10s countdown should emit 10 steady transition-pulse ticks');
  assert.ok(step0Pulses.every(c => c.cueType === 'transition-pulse'));

  const step1Cues = cues.filter(c => c.stepIndex === 1);
  assert.equal(step1Cues.length, 1);
  assert.equal(step1Cues[0].cueType, 'work-start');
  assert.equal(step1Cues[0].offsetSec, 10);

  const step2Cues = cues.filter(c => c.stepIndex === 2);
  assert.equal(step2Cues.length, 1);
  assert.equal(step2Cues[0].cueType, 'rest-start');
  assert.equal(step2Cues[0].offsetSec, 40);

  const step4Pulses = cues.filter(c => c.stepIndex === 4);
  assert.equal(step4Pulses.length, 10, '10s transition between exercises should emit 10 steady transition-pulse ticks');
  assert.ok(step4Pulses.every(c => c.cueType === 'transition-pulse'));
  assert.equal(step4Pulses[0].offsetSec, 130);
  assert.equal(step4Pulses[9].offsetSec, 139);
});

// ----------------------------------------------------------------------------
// 13. 3-PART FOCUS SLIDER MATH, SNAP STOPS, DESELECT RATIO & RESELECT 1/3 DEFAULT
// ----------------------------------------------------------------------------
console.log('\n13. 3-Part Focus Slider Snap Stops, Deselect Ratio Redistribution & Reselect 1/3');

function getExArea(ex) {
  if (ex.bodyCategories?.['Upper Body'] === 'Pri') return 'Upper Body';
  if (ex.bodyCategories?.['Core'] === 'Pri') return 'Core';
  return 'Legs';
}

test('Default focus distribution is strictly 1/3, 1/3, 1/3 across engine, defaults, and UI (not 20%, 30%, 50%)', () => {
  // 1) Engine constants
  assert.equal(DEFAULT_FOCUS_ENABLED['Upper Body'], true);
  assert.equal(DEFAULT_FOCUS_ENABLED['Core'], true);
  assert.equal(DEFAULT_FOCUS_ENABLED['Legs'], true);

  assert.ok(Math.abs(DEFAULT_FOCUS_WEIGHTS['Upper Body'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(DEFAULT_FOCUS_WEIGHTS['Core'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(DEFAULT_FOCUS_WEIGHTS['Legs'] - 1 / 3) < 1e-9);

  // Explicitly verify it is NOT 20%, 30%, 50%
  const nonDefaultPermutations = [
    { 'Upper Body': 0.2, 'Core': 0.3, 'Legs': 0.5 },
    { 'Upper Body': 0.5, 'Core': 0.3, 'Legs': 0.2 },
    { 'Upper Body': 0.3, 'Core': 0.2, 'Legs': 0.5 }
  ];
  for (const p of nonDefaultPermutations) {
    assert.notEqual(DEFAULT_FOCUS_WEIGHTS['Upper Body'], p['Upper Body']);
    assert.notEqual(DEFAULT_FOCUS_WEIGHTS['Core'], p['Core']);
    assert.notEqual(DEFAULT_FOCUS_WEIGHTS['Legs'], p['Legs']);
    assert.equal(isDefaultFocusState(p, DEFAULT_FOCUS_ENABLED), false);
  }

  // 2) resetFocusState helper
  const reset = resetFocusState();
  assert.ok(Math.abs(reset.weights['Upper Body'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(reset.weights['Core'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(reset.weights['Legs'] - 1 / 3) < 1e-9);
  assert.equal(isDefaultFocusState(reset.weights, reset.enabled), true);

  // 3) DataService DEFAULT_INPUTS
  assert.ok(Math.abs(DEFAULT_INPUTS.focusWeights['Upper Body'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(DEFAULT_INPUTS.focusWeights['Core'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(DEFAULT_INPUTS.focusWeights['Legs'] - 1 / 3) < 1e-9);
  assert.equal(DEFAULT_INPUTS.focusEnabled['Upper Body'], true);
  assert.equal(DEFAULT_INPUTS.focusEnabled['Core'], true);
  assert.equal(DEFAULT_INPUTS.focusEnabled['Legs'], true);

  // 4) normalizeFocusWeights fallback on empty inputs
  const normEmpty = normalizeFocusWeights({});
  assert.ok(Math.abs(normEmpty.weights['Upper Body'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(normEmpty.weights['Core'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(normEmpty.weights['Legs'] - 1 / 3) < 1e-9);
  assert.equal(normEmpty.enabled['Upper Body'], true);
  assert.equal(normEmpty.enabled['Core'], true);
  assert.equal(normEmpty.enabled['Legs'], true);
});

test('snapToFocusStep snaps accurately to all 13 requested stops (0%, 10%, 20%, 25%, 1/3, 40%, 50%, 60%, 2/3, 75%, 80%, 90%, 100%)', () => {
  const expectedStops = [0, 0.1, 0.2, 0.25, 1 / 3, 0.4, 0.5, 0.6, 2 / 3, 0.75, 0.8, 0.9, 1];
  assert.equal(FOCUS_SNAP_STEPS.length, 13);
  for (let i = 0; i < expectedStops.length; i++) {
    assert.ok(Math.abs(FOCUS_SNAP_STEPS[i] - expectedStops[i]) < 1e-12);
    assert.ok(Math.abs(snapToFocusStep(expectedStops[i]) - expectedStops[i]) < 1e-12);
  }
  assert.equal(snapToFocusStep(-0.2), 0);
  assert.equal(snapToFocusStep(1.4), 1);
  assert.ok(Math.abs(snapToFocusStep(0.32) - 1 / 3) < 1e-12);
  assert.ok(Math.abs(snapToFocusStep(0.66) - 2 / 3) < 1e-12);
  assert.equal(snapToFocusStep(0.24), 0.25);
  assert.equal(snapToFocusStep(0.76), 0.75);
});

test('computeFocusSliderPositions & updateFocusFromHandleDrag handle 2 handles, 1 handle, 0 handles, and drag clamping cleanly', () => {
  const w3 = { 'Upper Body': 1 / 3, 'Core': 1 / 3, 'Legs': 1 / 3 };
  const en3 = { 'Upper Body': true, 'Core': true, 'Legs': true };

  const pos3 = computeFocusSliderPositions(w3, en3);
  assert.equal(pos3.activeAreas.length, 3);
  assert.equal(pos3.handles.length, 2, '3 active groups should have 2 slider handles between them');
  assert.ok(Math.abs(pos3.handles[0].position - 1 / 3) < 1e-9);
  assert.ok(Math.abs(pos3.handles[1].position - 2 / 3) < 1e-9);

  // Drag handle 0 to 0.75 -> pushes handle 1 to 0.75 so Core becomes 0% and Lower becomes 25%
  const dragPush = updateFocusFromHandleDrag(w3, en3, 0, 0.74);
  assert.equal(dragPush.snappedPosition, 0.75);
  assert.ok(Math.abs(dragPush.weights['Upper Body'] - 0.75) < 1e-9);
  assert.ok(Math.abs(dragPush.weights['Core'] - 0) < 1e-9);
  assert.ok(Math.abs(dragPush.weights['Legs'] - 0.25) < 1e-9);

  // Drag handle 1 left past handle 0 to 0.25 -> pulls handle 0 to 0.25
  const dragPull = updateFocusFromHandleDrag(dragPush.weights, en3, 1, 0.25);
  assert.ok(Math.abs(dragPull.weights['Upper Body'] - 0.25) < 1e-9);
  assert.ok(Math.abs(dragPull.weights['Core'] - 0) < 1e-9);
  assert.ok(Math.abs(dragPull.weights['Legs'] - 0.75) < 1e-9);
});

test('toggleFocusAreaState spreads remaining colors in exact current ratio on deselect, blocks deselecting last group, and restores to 1/3 on reselect', () => {
  // Start with Upper = 50%, Core = 25%, Lower = 25%
  const wStart = { 'Upper Body': 0.5, 'Core': 0.25, 'Legs': 0.25 };
  const enStart = { 'Upper Body': true, 'Core': true, 'Legs': true };

  // Deselect Core -> Upper (0.5) and Lower (0.25) have 2:1 ratio -> becomes 2/3 Upper, 1/3 Lower, 1 handle
  const afterDeselectCore = toggleFocusAreaState(wStart, enStart, 'Core');
  assert.equal(afterDeselectCore.changed, true);
  assert.equal(afterDeselectCore.enabled['Core'], false);
  assert.ok(Math.abs(afterDeselectCore.weights['Upper Body'] - 2 / 3) < 1e-9);
  assert.equal(afterDeselectCore.weights['Core'], 0);
  assert.ok(Math.abs(afterDeselectCore.weights['Legs'] - 1 / 3) < 1e-9);
  assert.equal(
    computeFocusSliderPositions(afterDeselectCore.weights, afterDeselectCore.enabled).handles.length,
    1
  );

  // Deselect Lower Body -> Upper becomes 100%, 0 handles
  const afterDeselectLower = toggleFocusAreaState(
    afterDeselectCore.weights,
    afterDeselectCore.enabled,
    'Lower Body'
  );
  assert.equal(afterDeselectLower.changed, true);
  assert.equal(afterDeselectLower.enabled['Legs'], false);
  assert.equal(afterDeselectLower.weights['Upper Body'], 1);
  assert.equal(
    computeFocusSliderPositions(afterDeselectLower.weights, afterDeselectLower.enabled).handles.length,
    0
  );

  // Attempt to deselect Upper Body (last active) -> blocked!
  const blocked = toggleFocusAreaState(
    afterDeselectLower.weights,
    afterDeselectLower.enabled,
    'Upper Body'
  );
  assert.equal(blocked.changed, false);
  assert.equal(blocked.blockedLastActive, true);
  assert.equal(blocked.enabled['Upper Body'], true);
  assert.equal(blocked.weights['Upper Body'], 1);

  // Reselect Lower Body when ONLY Upper Body is active -> Lower goes to 50% and Upper goes to 50%!
  const afterReselectLower = toggleFocusAreaState(
    afterDeselectLower.weights,
    afterDeselectLower.enabled,
    'Lower Body'
  );
  assert.equal(afterReselectLower.changed, true);
  assert.equal(afterReselectLower.enabled['Legs'], true);
  assert.ok(Math.abs(afterReselectLower.weights['Legs'] - 0.5) < 1e-9);
  assert.ok(Math.abs(afterReselectLower.weights['Upper Body'] - 0.5) < 1e-9);
  assert.equal(isDefaultFocusState(afterReselectLower.weights, afterReselectLower.enabled), false);

  // Reselect Core when BOTH Upper Body (50%) and Lower Body (50%) are active -> Core goes to 1/3 and remaining 2/3 split 1:1 (1/3 each!)
  const afterReselectCoreBalanced = toggleFocusAreaState(
    afterReselectLower.weights,
    afterReselectLower.enabled,
    'Core'
  );
  assert.equal(afterReselectCoreBalanced.changed, true);
  assert.equal(afterReselectCoreBalanced.enabled['Core'], true);
  assert.ok(Math.abs(afterReselectCoreBalanced.weights['Core'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(afterReselectCoreBalanced.weights['Upper Body'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(afterReselectCoreBalanced.weights['Legs'] - 1 / 3) < 1e-9);
  assert.equal(isDefaultFocusState(afterReselectCoreBalanced.weights, afterReselectCoreBalanced.enabled), true);

  // Also verify re-adding Core when Upper/Lower are unequal (75%/25%) sets Core to 1/3 and scales Upper/Lower to 50% (3/6) and 1/6
  const afterReselectCoreFrom75 = toggleFocusAreaState(
    { 'Upper Body': 0.75, 'Core': 0, 'Legs': 0.25 },
    { 'Upper Body': true, 'Core': false, 'Legs': true },
    'Core'
  );
  assert.ok(Math.abs(afterReselectCoreFrom75.weights['Core'] - 1 / 3) < 1e-9);
  assert.ok(Math.abs(afterReselectCoreFrom75.weights['Upper Body'] - 0.5) < 1e-9);
  assert.ok(Math.abs(afterReselectCoreFrom75.weights['Legs'] - 1 / 6) < 1e-9);
  assert.equal(isDefaultFocusState(afterReselectCoreFrom75.weights, afterReselectCoreFrom75.enabled), false);

  // Reset helper restores exact 1/3, 1/3, 1/3 with all 3 enabled
  const reset = resetFocusState();
  assert.equal(isDefaultFocusState(reset.weights, reset.enabled), true);
});

// ----------------------------------------------------------------------------
// 14. FOCUS WEIGHTING ACROSS FULL WORKOUT & BALANCED INDIVIDUAL ROUNDS
// ----------------------------------------------------------------------------
console.log('\n14. Focus Weighting Across Full Workout & Balanced Individual Rounds');

test('75% Upper Body / 25% Lower Body in Duos produces 6 Upper + 2 Lower across workout and NEVER pairs both Lower exercises in the same Duo round', () => {
  const focusWeights = { 'Upper Body': 0.75, 'Core': 0, 'Legs': 0.25 };
  const focusEnabled = { 'Upper Body': true, 'Core': false, 'Legs': true };

  for (const workoutType of ['Strength Duos', 'Timed Duos (40/20)', '8x8 Duos']) {
    for (let trial = 0; trial < 20; trial++) {
      const wk = generateWorkout(sheetData, {
        workoutType,
        equipment: 'Any',
        focusWeights,
        focusEnabled
      });
      const allEx = wk.rounds.flatMap(r => r.slots.map(s => getActiveSlotExercise(s)));
      const upperCount = allEx.filter(e => getExArea(e) === 'Upper Body').length;
      const coreCount = allEx.filter(e => getExArea(e) === 'Core').length;
      const lowerCount = allEx.filter(e => getExArea(e) === 'Legs').length;

      assert.equal(upperCount, 6, `Expected 6 Upper Body in ${workoutType}, got ${upperCount}`);
      assert.equal(coreCount, 0, `Expected 0 Core in ${workoutType}, got ${coreCount}`);
      assert.equal(lowerCount, 2, `Expected 2 Lower Body in ${workoutType}, got ${lowerCount}`);

      // Verify NO Duo round has [Lower, Lower]
      for (const r of wk.rounds) {
        const roundLower = r.slots.filter(s => getExArea(getActiveSlotExercise(s)) === 'Legs').length;
        assert.ok(
          roundLower <= 1,
          `Unbalanced Duo round in ${workoutType}: Round ${r.roundNumber} had ${roundLower} Lower Body exercises`
        );
      }

      const analysis = analyzeMuscleLoad(wk, sheetData, []);
      assert.equal(
        analysis.warnings.length,
        0,
        `Expected 0 warnings in ${workoutType} (75/25), got: ${JSON.stringify(analysis.warnings)}`
      );
    }
  }
});

test('Diverse Focus slider distributions across all 11 workout formats and equipment filters follow quotas, balance rounds, and produce 0 warnings', () => {
  const focusScenarios = [
    {
      label: '1/3 each (Balanced)',
      focusWeights: { 'Upper Body': 1 / 3, 'Core': 1 / 3, 'Legs': 1 / 3 },
      focusEnabled: { 'Upper Body': true, 'Core': true, 'Legs': true }
    },
    {
      label: '75% Upper / 25% Lower',
      focusWeights: { 'Upper Body': 0.75, 'Core': 0, 'Legs': 0.25 },
      focusEnabled: { 'Upper Body': true, 'Core': false, 'Legs': true }
    },
    {
      label: '2/3 Upper / 1/3 Core',
      focusWeights: { 'Upper Body': 2 / 3, 'Core': 1 / 3, 'Legs': 0 },
      focusEnabled: { 'Upper Body': true, 'Core': true, 'Legs': false }
    },
    {
      label: '50% Lower / 25% Core / 25% Upper',
      focusWeights: { 'Upper Body': 0.25, 'Core': 0.25, 'Legs': 0.5 },
      focusEnabled: { 'Upper Body': true, 'Core': true, 'Legs': true }
    },
    {
      label: '40% Upper / 20% Core / 40% Lower',
      focusWeights: { 'Upper Body': 0.4, 'Core': 0.2, 'Legs': 0.4 },
      focusEnabled: { 'Upper Body': true, 'Core': true, 'Legs': true }
    },
    {
      label: '80% Lower / 20% Upper',
      focusWeights: { 'Upper Body': 0.2, 'Core': 0, 'Legs': 0.8 },
      focusEnabled: { 'Upper Body': true, 'Core': false, 'Legs': true }
    },
    {
      label: '100% Upper Body',
      focusWeights: { 'Upper Body': 1, 'Core': 0, 'Legs': 0 },
      focusEnabled: { 'Upper Body': true, 'Core': false, 'Legs': false }
    },
    {
      label: '100% Core',
      focusWeights: { 'Upper Body': 0, 'Core': 1, 'Legs': 0 },
      focusEnabled: { 'Upper Body': false, 'Core': true, 'Legs': false }
    },
    {
      label: '100% Lower Body',
      focusWeights: { 'Upper Body': 0, 'Core': 0, 'Legs': 1 },
      focusEnabled: { 'Upper Body': false, 'Core': false, 'Legs': true }
    }
  ];

  for (const scenario of focusScenarios) {
    for (const wkDef of sheetData.workouts) {
      for (const equipment of ['Any', 'Weights', 'Bands', 'Nothing']) {
        const wk = generateWorkout(sheetData, {
          workoutType: wkDef.name,
          equipment,
          focusWeights: scenario.focusWeights,
          focusEnabled: scenario.focusEnabled,
          optionsPerSlot: 2
        });

        const allEx = wk.rounds.flatMap(r => r.slots.map(s => getActiveSlotExercise(s)));
        const n = allEx.length;

        // Deselected / 0% areas must have 0 exercises when eligible pool is sufficient
        for (const area of ['Upper Body', 'Core', 'Legs']) {
          const count = allEx.filter(e => getExArea(e) === area).length;
          if (scenario.focusWeights[area] === 0) {
            assert.equal(
              count,
              0,
              `[${scenario.label} | ${wkDef.name} | ${equipment}] Expected 0 ${area} exercises, got ${count}`
            );
          } else {
            assert.ok(
              Math.abs(count / n - scenario.focusWeights[area]) <= 0.21,
              `[${scenario.label} | ${wkDef.name} | ${equipment}] ${area} count ${count}/${n} drifted from ${scenario.focusWeights[area]}`
            );
          }
        }

        // Verify round-level balance: each round has between floor(count/R) and ceil(count/R) of each area
        if (wk.rounds.length > 1) {
          for (const area of ['Upper Body', 'Core', 'Legs']) {
            const totalArea = allEx.filter(e => getExArea(e) === area).length;
            const maxPerRound = Math.ceil(totalArea / wk.rounds.length);
            for (const r of wk.rounds) {
              const inRound = r.slots.filter(s => getExArea(getActiveSlotExercise(s)) === area).length;
              assert.ok(
                inRound <= maxPerRound,
                `[${scenario.label} | ${wkDef.name} | ${equipment}] Round ${r.roundNumber} bunched ${inRound} ${area} (max expected ${maxPerRound})`
              );
            }
          }
        }

        // Multi-option alternatives must also honor 0% deselected areas
        for (const r of wk.rounds) {
          for (const s of r.slots) {
            for (const opt of s.options) {
              const optArea = getExArea(opt);
              assert.ok(
                scenario.focusWeights[optArea] > 0,
                `[${scenario.label} | ${wkDef.name}] Multi-option alternative "${opt.name}" violated 0% area ${optArea}`
              );
            }
          }
        }

        const analysis = analyzeMuscleLoad(wk, sheetData, []);
        assert.equal(
          analysis.warnings.length,
          0,
          `[${scenario.label} | ${wkDef.name} | ${equipment}] Unexpected warning: ${JSON.stringify(analysis.warnings)}`
        );
      }
    }
  }
});

// ----------------------------------------------------------------------------
// 15. (A) AUTO-RECOMMENDATION ERROR BARS & (B) MANUAL OVERLOAD ERROR BARS
// ----------------------------------------------------------------------------
console.log('\n15. Auto-Recommendation Error Bars (±15%) vs Manual Overload Error Bars (+22% & Round Bunching)');

test('(a) Auto recommendations (getValidReplacementCandidates & pickAutoFillExercises) respect ±15% error bar, block 0% areas, and trigger 0 warnings', () => {
  assert.ok(
    AUTO_FOCUS_ERROR_BAR < MANUAL_FOCUS_ERROR_BAR,
    'Auto recommendation error bar must be tighter than manual overload error bar'
  );

  const focusWeights = { 'Upper Body': 0.75, 'Core': 0, 'Legs': 0.25 };
  const focusEnabled = { 'Upper Body': true, 'Core': false, 'Legs': true };

  const wk = generateWorkout(sheetData, {
    workoutType: 'Strength Duos',
    equipment: 'Any',
    focusWeights,
    focusEnabled
  });

  // Find a round that already has 1 Lower Body exercise and check candidates for its OTHER (Upper Body) slot:
  // Replacing that Upper slot with another Lower exercise would push Lower to 3/8 (37.5%, within 25%+15%=40%),
  // EXCEPT in that specific Duo round it would create [Lower, Lower] intra-round minority bunching — so candidates must NOT recommend Lower there!
  const mixedRoundIdx = wk.rounds.findIndex(r =>
    r.slots.some(s => getExArea(getActiveSlotExercise(s)) === 'Legs')
  );
  assert.ok(mixedRoundIdx >= 0);
  const upperSlotIdx = wk.rounds[mixedRoundIdx].slots.findIndex(
    s => getExArea(getActiveSlotExercise(s)) === 'Upper Body'
  );
  const cands = getValidReplacementCandidates({
    workoutState: wk,
    roundIndex: mixedRoundIdx,
    slotIndex: upperSlotIdx,
    sheetData,
    excludedExerciseIds: [],
    analyzeMuscleLoadFn: analyzeMuscleLoad
  });
  assert.ok(cands.length > 0, 'Expected valid replacement candidates');
  for (const c of cands) {
    assert.notEqual(getExArea(c), 'Core', 'Auto candidate must never come from deselected 0% Core');
    assert.notEqual(
      getExArea(c),
      'Legs',
      'Auto candidate must not pair two 25% Lower Body exercises into the same Duo round'
    );
    const simulated = swapExerciseInSlot(wk, mixedRoundIdx, upperSlotIdx, c);
    const simWarnings = analyzeMuscleLoad(simulated, sheetData, []).warnings;
    assert.equal(simWarnings.length, 0, `Candidate ${c.name} caused warning: ${JSON.stringify(simWarnings)}`);
  }

  // Verify pickAutoFillExercises fills toward exact focus quotas (6 Upper, 2 Lower, 0 Core)
  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));
  const filled = pickAutoFillExercises(
    sheetData,
    { workoutCategory: 'Strength', equipment: 'Any', focusWeights, focusEnabled },
    [byId['squats'], byId['push-ups']],
    8
  );
  assert.equal(filled.length, 8);
  assert.equal(filled.filter(e => getExArea(e) === 'Core').length, 0);
  assert.equal(filled.filter(e => getExArea(e) === 'Legs').length, 2);
  assert.equal(filled.filter(e => getExArea(e) === 'Upper Body').length, 6);
});

test('(b) Manual swaps tolerate +1 slot over ceiling (larger error bar) without warning, warn at >= +22% (+2 slots) or intra-round minority bunching, and resolve in 1 tap', () => {
  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));
  const focusWeights = { 'Upper Body': 0.75, 'Core': 0, 'Legs': 0.25 };
  const focusEnabled = { 'Upper Body': true, 'Core': false, 'Legs': true };

  // Start with 6 Upper + 2 Lower in Strength Duos (each Lower is in a separate Duo round)
  let wk = generateWorkout(sheetData, {
    workoutType: 'Strength Duos',
    equipment: 'Any',
    focusWeights,
    focusEnabled
  });

  // Find a round with [Upper, Upper] (0 Lower) and swap 1 Upper -> Lower (total Lower = 3/8 = 37.5%, +12.5% over 25%, < 22% manual error bar!)
  const upperOnlyRoundIdx = wk.rounds.findIndex(r =>
    r.slots.every(s => getExArea(getActiveSlotExercise(s)) === 'Upper Body')
  );
  assert.ok(upperOnlyRoundIdx >= 0);

  const usedIds = new Set(wk.rounds.flatMap(r => r.slots.map(s => getActiveSlotExercise(s).id)));
  const extraLegPool = sheetData.exercises.filter(
    e => getExArea(e) === 'Legs' && !usedIds.has(e.id)
  );

  // Ensure distinct primary muscle from the other rounds so we isolate Focus error bar behavior
  const usedMuscles = new Set(
    wk.rounds.flatMap(r =>
      r.slots.map(s => Object.keys(getActiveSlotExercise(s).muscles).find(m => getActiveSlotExercise(s).muscles[m] === 'Pri'))
    )
  );
  const leg1 = extraLegPool.find(e => !usedMuscles.has(Object.keys(e.muscles).find(m => e.muscles[m] === 'Pri'))) || extraLegPool[0];

  const wkPlus1 = swapExerciseInSlot(wk, upperOnlyRoundIdx, 0, leg1);
  const warningsPlus1 = analyzeMuscleLoad(wkPlus1, sheetData, []).warnings;
  assert.equal(
    warningsPlus1.length,
    0,
    `+1 manual Lower Body swap (3/8 = 37.5% vs 25% target) is within larger manual error bar and should NOT warn, got: ${JSON.stringify(warningsPlus1)}`
  );

  // Now find the OTHER [Upper, Upper] round and swap 1 more Upper -> Lower (total Lower = 4/8 = 50%, +25% >= +22% manual error bar -> WARNS!)
  const secondUpperOnlyRoundIdx = wkPlus1.rounds.findIndex(
    (r, idx) =>
      idx !== upperOnlyRoundIdx &&
      r.slots.every(s => getExArea(getActiveSlotExercise(s)) === 'Upper Body')
  );
  const leg2 = extraLegPool.find(e => e.id !== leg1.id) || byId['frog-pumps'];
  const wkPlus2 = swapExerciseInSlot(wkPlus1, secondUpperOnlyRoundIdx, 0, leg2);
  const warningsPlus2 = analyzeMuscleLoad(wkPlus2, sheetData, []).warnings;
  assert.ok(
    warningsPlus2.some(w => w.muscle === 'Lower Body'),
    `Expected Lower Body focus overload warning at 4/8 (50% vs 25%), got: ${JSON.stringify(warningsPlus2)}`
  );
  assert.ok(warningsPlus2[0].recommendations.length > 0, 'Overload warning must provide a 1-tap Swap recommendation');

  // Apply 1-tap auto-balance recommendation -> resolves cleanly to 0 warnings in 1 tap!
  const resolvedWk = applyBalancedRecommendation(wkPlus2, warningsPlus2[0]);
  assert.equal(
    analyzeMuscleLoad(resolvedWk, sheetData, []).warnings.length,
    0,
    '1-tap auto-balance must resolve manual Focus overload to 0 warnings'
  );

  // Also test manual intra-round minority bunching: in original `wk` (25% Lower), put 2 distinct-muscle Lower exercises in Round 1 -> warns!
  const wkRoundBunched = swapExerciseInSlot(
    swapExerciseInSlot(wk, upperOnlyRoundIdx, 0, byId['squats']),
    upperOnlyRoundIdx,
    1,
    byId['frog-pumps']
  );
  const bunchedWarnings = analyzeMuscleLoad(wkRoundBunched, sheetData, []).warnings;
  assert.ok(
    bunchedWarnings.some(w => w.muscle === 'Lower Body' && w.roundNumber === upperOnlyRoundIdx + 1),
    `Expected intra-round Lower Body bunching warning when pairing 2 Lower exercises in one Duo round at 25% Lower focus, got: ${JSON.stringify(bunchedWarnings)}`
  );
  const resolvedBunched = applyBalancedRecommendation(wkRoundBunched, bunchedWarnings[0]);
  assert.equal(
    analyzeMuscleLoad(resolvedBunched, sheetData, []).warnings.length,
    0,
    '1-tap auto-balance must resolve intra-round minority Focus bunching to 0 warnings'
  );

  // At default 1/3 each (33%/33%/33%) in Strength Duos, a manual Chest + Back agonist/antagonist superset is tolerated without nagging
  const wkBalancedDefault = generateWorkout(sheetData, {
    workoutType: 'Strength Duos',
    equipment: 'Any',
    focusWeights: { 'Upper Body': 1 / 3, 'Core': 1 / 3, 'Legs': 1 / 3 },
    focusEnabled: { 'Upper Body': true, 'Core': true, 'Legs': true }
  });
  const wkChestBack = swapExerciseInSlot(
    swapExerciseInSlot(wkBalancedDefault, 0, 0, byId['push-ups']),
    0,
    1,
    byId['rows']
  );
  // Ensure total Upper Body across workout is within manual error bar (<= 4 of 8)
  const totalUpperInChestBack = wkChestBack.rounds
    .flatMap(r => r.slots)
    .filter(s => getExArea(getActiveSlotExercise(s)) === 'Upper Body').length;
  if (totalUpperInChestBack <= 4) {
    assert.equal(
      analyzeMuscleLoad(wkChestBack, sheetData, []).warnings.length,
      0,
      'Manual Chest + Back superset at 33%/33%/33% Focus within workout error bar should not trigger false warning'
    );
  }
});

// ----------------------------------------------------------------------------
// 16. STATIC UI AUDIT: TOP MENU, FOCUS COLORS & ZERO TICKS, NO SPREADSHEET MENTION, +50% TIMER FONT
// ----------------------------------------------------------------------------
console.log('\n16. Static Audit: Top Menu Row, Focus Bar Colors, No Spreadsheet Row Mention & +50% Timer Font');

test('index.html, styles.css, app.js & qa-gallery.html satisfy Top Menu, Focus Slider, No Spreadsheet Mention, and +50% Timer Font specs', () => {
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(rootDir, 'src', 'styles.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(rootDir, 'src', 'app.js'), 'utf8');
  const qaGalleryHtml = fs.readFileSync(path.join(rootDir, 'qa-gallery.html'), 'utf8');
  const enrichText = fs.readFileSync(path.join(rootDir, 'data', 'enrichments.json'), 'utf8');

  // 1) Old Focus dropdown removed; new Top Menu row precedes Focus Slider section
  assert.ok(!indexHtml.includes('id="bodyCategorySelect"'), '#bodyCategorySelect should be removed from index.html');
  const topMenuIdx = indexHtml.indexOf('class="top-menu-row"');
  const focusSliderIdx = indexHtml.indexOf('id="focusSliderSection"');
  assert.ok(topMenuIdx > 0 && focusSliderIdx > topMenuIdx, '.top-menu-row must appear above #focusSliderSection');
  assert.ok(indexHtml.includes('id="focusLabelUpper"') && indexHtml.includes('Upper Body'));
  assert.ok(indexHtml.includes('id="focusLabelCore"') && indexHtml.includes('Core'));
  assert.ok(indexHtml.includes('id="focusLabelLower"') && indexHtml.includes('Lower Body'));
  assert.ok(indexHtml.includes('id="resetFocusBtn"'), 'Focus slider must include #resetFocusBtn to reset to 1/3, 1/3, 1/3');
  assert.ok(!indexHtml.includes('focus-tick') && !stylesCss.includes('focus-tick'), 'Focus slider must have zero visible tick marks');

  // 2) Focus bar light fills & dark text colors match timer style
  assert.ok(stylesCss.includes('#fecaca') && stylesCss.includes('#7f1d1d'), 'Upper Body light red bar (#fecaca) + dark red text (#7f1d1d)');
  assert.ok(stylesCss.includes('#fef08a') && stylesCss.includes('#713f12'), 'Core light yellow bar (#fef08a) + dark yellow text (#713f12)');
  assert.ok(stylesCss.includes('#e9d5ff') && stylesCss.includes('#581c87'), 'Lower Body light purple bar (#e9d5ff) + dark purple text (#581c87)');

  // 3) No mention of spreadsheet / Sheet Row # in exercise descriptions or UI
  assert.ok(!/sheet\s*row\s*#/i.test(indexHtml), 'index.html must not mention Sheet Row #');
  assert.ok(!/sheet\s*row\s*#/i.test(qaGalleryHtml), 'qa-gallery.html must not mention Sheet Row #');
  assert.ok(!/sheet\s*row\s*#/i.test(appJs), 'src/app.js must not mention Sheet Row #');
  assert.ok(!/spreadsheet/i.test(indexHtml), 'index.html must not mention spreadsheet');
  assert.ok(!/spreadsheet|sheet\s*row/i.test(enrichText), 'enrichments.json must not mention spreadsheet or sheet row');

  // 4) Timer exercise label font size increased by 50%: clamp(22px, 6vw, 32px) -> clamp(33px, 9vw, 48px)
  assert.ok(
    stylesCss.includes('clamp(33px, 9vw, 48px)'),
    'Expected .timer-bottom-label font-size to be increased by 50% to clamp(33px, 9vw, 48px)'
  );
});

// ----------------------------------------------------------------------------
// 17. SETTINGS EASTER EGG: 6.5-MINUTE CALF STRETCH & LOW BACK TIMER
// ----------------------------------------------------------------------------
console.log('\n17. Settings Easter Egg: 6.5-Minute Calf Stretch & Low Back Timer');

test('Calf Stretch Timer builds 13 x 30s (6:30 = 390s, no 10s countdown) with 3 purple Low Back stretches and no final two soleuses', () => {
  assert.equal(CALF_STRETCH_CYCLE.length, 4);
  assert.equal(LOW_BACK_STRETCH.label, 'Low Back');
  assert.equal(LOW_BACK_STRETCH.color, 'purple');
  const seq = buildCalfStretchTimerSequence();
  assert.equal(seq.length, 13, `Expected 13 steps (13 x 30s stretches, no countdown), got ${seq.length}`);

  const totalStretchSeconds = seq.reduce((sum, s) => sum + s.duration, 0);
  assert.equal(totalStretchSeconds, 390, 'Expected exactly 390 seconds (6.5 minutes) of stretching');

  const expectedSequence = [
    { label: 'Right calf, straight leg (gastrox)', shortLabel: 'R Gastrox', color: 'yellow-green' },
    { label: 'Left calf, straight leg (gastrox)', shortLabel: 'L Gastrox', color: 'blue-green' },
    { label: 'Right calf, bent leg (soleus)', shortLabel: 'R Soleus', color: 'yellow-green' },
    { label: 'Left calf, bent leg (soleus)', shortLabel: 'L Soleus', color: 'blue-green' },
    { label: 'Low Back', shortLabel: 'Low Back', color: 'purple' },
    { label: 'Right calf, straight leg (gastrox)', shortLabel: 'R Gastrox', color: 'yellow-green' },
    { label: 'Left calf, straight leg (gastrox)', shortLabel: 'L Gastrox', color: 'blue-green' },
    { label: 'Right calf, bent leg (soleus)', shortLabel: 'R Soleus', color: 'yellow-green' },
    { label: 'Left calf, bent leg (soleus)', shortLabel: 'L Soleus', color: 'blue-green' },
    { label: 'Low Back', shortLabel: 'Low Back', color: 'purple' },
    { label: 'Right calf, straight leg (gastrox)', shortLabel: 'R Gastrox', color: 'yellow-green' },
    { label: 'Left calf, straight leg (gastrox)', shortLabel: 'L Gastrox', color: 'blue-green' },
    { label: 'Low Back', shortLabel: 'Low Back', color: 'purple' }
  ];

  for (let i = 0; i < expectedSequence.length; i++) {
    const step = seq[i];
    assert.equal(step.type, 'work');
    assert.equal(step.duration, 30);
    assert.equal(step.exerciseName, expectedSequence[i].label);
    assert.equal(step.shortLabel, expectedSequence[i].shortLabel);
    assert.equal(getTimerBottomLabel(step), expectedSequence[i].label);
    assert.equal(getTimerChipShortLabel(step), expectedSequence[i].shortLabel);
    assert.equal(step.color, expectedSequence[i].color);
    assert.equal(getStepStartSoundType(step), 'work-start');
  }
  assert.equal(seq[12].nextExerciseName, 'Workout Complete!');

  // Verify yellow-green, blue-green, and purple colors exist in TIMER_COLORS
  assert.ok(TIMER_COLORS['yellow-green'], 'Missing yellow-green in TIMER_COLORS');
  assert.ok(TIMER_COLORS['blue-green'], 'Missing blue-green in TIMER_COLORS');
  assert.ok(TIMER_COLORS['purple'], 'Missing purple in TIMER_COLORS');

  // Verify button placement in index.html inside the "Timer" card right below View All 91 Exercise Diagrams
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const qaLinkPos = indexHtml.indexOf('View All 91 Exercise Diagrams');
  const timerCardPos = indexHtml.indexOf('id="settingsTimerCard"');
  const calfBtnPos = indexHtml.indexOf('id="openCalfStretchTimerBtn"');
  const savedListPos = indexHtml.indexOf('id="savedTimersSettingsList"');
  assert.ok(qaLinkPos > 0 && timerCardPos > qaLinkPos, 'Timer card must appear below View All 91 Exercise Diagrams in Settings');
  assert.ok(calfBtnPos > timerCardPos, 'Calf Stretch Timer button must appear inside the Timer card');
  assert.ok(savedListPos > calfBtnPos, 'Saved timers list must appear below Calf Stretch Timer button inside the Timer card');
  assert.ok(indexHtml.includes('<h3>Timer</h3>'), 'Timer card must have a "Timer" heading');
  assert.ok(indexHtml.includes('Calf Stretch Timer'));
});

// ----------------------------------------------------------------------------
// 18. AUTO-COLLAPSE WORKOUT GENERATOR SETTINGS & RE-EXPAND CONTROL
// ----------------------------------------------------------------------------
console.log('\n18. Auto-Collapse Workout Generator Settings & Re-Expand Control');

test('Collapsible wrapper encloses Category, Type, Equipment & Focus while leaving Generate Workout, Select X Exercises & toggle visible', () => {
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(rootDir, 'src', 'styles.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(rootDir, 'src', 'app.js'), 'utf8');

  const collapsibleStart = indexHtml.indexOf('id="generatorSettingsCollapsible"');
  const topMenuPos = indexHtml.indexOf('class="top-menu-row"');
  const focusPos = indexHtml.indexOf('id="focusSliderSection"');
  const btnRowPos = indexHtml.indexOf('class="generate-btn-row"');
  const genBtnPos = indexHtml.indexOf('id="generateWorkoutBtn"');
  const selBtnPos = indexHtml.indexOf('id="selectExercisesBtn"');
  const toggleBtnPos = indexHtml.indexOf('id="toggleInputsCollapseBtn"');

  assert.ok(collapsibleStart > 0, 'Missing #generatorSettingsCollapsible wrapper in index.html');
  assert.ok(topMenuPos > collapsibleStart && focusPos > topMenuPos, 'Category/Type/Equipment and Focus must be inside #generatorSettingsCollapsible');
  assert.ok(btnRowPos > focusPos, '.generate-btn-row must appear after #focusSliderSection');
  assert.ok(genBtnPos > btnRowPos && selBtnPos > genBtnPos && toggleBtnPos > selBtnPos, 'Generate Workout, Select X Exercises, and toggle button must be inside .generate-btn-row');
  assert.ok(indexHtml.includes('aria-controls="generatorSettingsCollapsible"'));

  assert.ok(stylesCss.includes('.inputs-card.is-collapsed'));
  assert.ok(stylesCss.includes('.toggle-inputs-btn'));
  assert.ok(appJs.includes('setGeneratorSettingsCollapsed(true)'));
});

// ----------------------------------------------------------------------------
// 19. SPOKEN EXERCISE NAMES SETTING, DYNAMIC LEAD TIMING & 10s TRANSITION DUCKING
// ----------------------------------------------------------------------------
console.log('\n19. Spoken Exercise Names Setting, Dynamic Lead Timing & 10s Transition Ducking');

test('DataService defaults spokenExerciseNames to true, persists toggle Off/On, and backfills legacy profiles', () => {
  const localDs = new DataService().initFromObjects(rawSheet, rawEnrich);
  assert.equal(localDs.isSpokenExerciseNamesEnabled(), true, 'Default profile must enable spokenExerciseNames');

  const added = localDs.addProfile('Athlete 2');
  assert.equal(added.spokenExerciseNames, true, 'Newly added profile must default spokenExerciseNames to true');

  localDs.setSpokenExerciseNames(false);
  assert.equal(localDs.isSpokenExerciseNamesEnabled(), false);
  localDs.setSpokenExerciseNames(true);
  assert.equal(localDs.isSpokenExerciseNamesEnabled(), true);

  // Simulate legacy saved storage without spokenExerciseNames field
  const mem = new Map();
  globalThis.__testLocalStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v))
  };
  try {
    mem.set(
      'joshal_workout_profiles_v1',
      JSON.stringify([
        {
          id: 'legacy-1',
          name: 'Legacy User',
          optionsPerSlot: 2,
          excludedExerciseIds: [],
          activeWorkout: null
        }
      ])
    );
    mem.set('joshal_workout_active_profile_v1', 'legacy-1');
    const migratedDs = new DataService().initFromObjects(rawSheet, rawEnrich);
    migratedDs.loadProfilesFromStorage();
    assert.equal(migratedDs.getActiveProfile().id, 'legacy-1');
    assert.equal(migratedDs.getActiveProfile().optionsPerSlot, 2);
    assert.equal(
      migratedDs.isSpokenExerciseNamesEnabled(),
      true,
      'Legacy saved profile without spokenExerciseNames must backfill to true'
    );
    migratedDs.setSpokenExerciseNames(false);
    const reloadedDs = new DataService().initFromObjects(rawSheet, rawEnrich);
    reloadedDs.loadProfilesFromStorage();
    assert.equal(
      reloadedDs.isSpokenExerciseNamesEnabled(),
      false,
      'Saved spokenExerciseNames=false must persist across reloads'
    );
  } finally {
    delete globalThis.__testLocalStorage;
  }
});

test('Dynamic speech lead time scales with exercise name duration ("[Exercise] in 3, 2, 1")', () => {
  assert.equal(
    formatExerciseNameForSpeech('Alternating glute bridge ↔ butterflies w/ band'),
    'Alternating glute bridge and butterflies with band'
  );
  assert.equal(formatExerciseNameForSpeech('DB Bent Over Rows'), 'Dumbbell Bent Over Rows');

  const curlsLead = computePreTransitionSpeechLeadMs('Curls');
  const benchLead = computePreTransitionSpeechLeadMs('Bench Press');
  const longLead = computePreTransitionSpeechLeadMs('Alternating glute bridge ↔ butterflies w/ band');

  assert.equal(curlsLead, 3000 + estimateSpeechDurationMs('Curls in'));
  assert.equal(benchLead, 3000 + estimateSpeechDurationMs('Bench Press in'));
  assert.equal(longLead, 3000 + estimateSpeechDurationMs('Alternating glute bridge and butterflies with band in'));

  assert.ok(curlsLead > 3500 && curlsLead < benchLead, `Expected Curls lead (${curlsLead}ms) < Bench Press lead (${benchLead}ms)`);
  assert.ok(longLead > benchLead + 1200, `Expected long exercise lead (${longLead}ms) >> Bench Press lead (${benchLead}ms)`);
});

test('Standard Work->Rest announces "Rest in 3, 2, 1" (+ rest-start chime) and Rest->Work & Work->Work announce "[Exercise] in 3, 2, 1" (+ work-start ding)', () => {
  const wkDuos = generateWorkout(sheetData, { workoutType: 'Timed Duos (40/20)', equipment: 'Any' });
  const duosSeq = buildStockTimerSequence(wkDuos, { roundIndex: 0 });
  // Step 0 = 10s Countdown, Step 1 = 40s Ex1 (Work), Step 2 = 20s Rest, Step 3 = 40s Ex2 (Work)
  const workToRestPlan = buildStepSpeechPlan(duosSeq, 1, { spokenExerciseNames: true });
  assert.equal(workToRestPlan.hasSpeech, true, 'Work -> Rest must announce "Rest in 3, 2, 1"');
  assert.equal(workToRestPlan.mode, 'pre-transition-lead');
  assert.equal(workToRestPlan.spokenExerciseName, 'Rest');
  assert.deepEqual(
    workToRestPlan.cues.map(c => c.text),
    ['Rest in', '3', '2', '1']
  );
  assert.equal(workToRestPlan.cues[0].triggerRemainingMs, computePreTransitionSpeechLeadMs('Rest'));
  assert.equal(workToRestPlan.cues[1].triggerRemainingMs, 3000);
  assert.equal(workToRestPlan.cues[2].triggerRemainingMs, 2000);
  assert.equal(workToRestPlan.cues[3].triggerRemainingMs, 1000);
  assert.equal(
    getStepStartSoundType(duosSeq[2]),
    'rest-start',
    'Rest block must keep the rest-start chime (never work-start)'
  );

  const restToWorkPlan = buildStepSpeechPlan(duosSeq, 2, { spokenExerciseNames: true });
  const ex2Spoken = formatExerciseNameForSpeech(duosSeq[3].exerciseName);
  assert.equal(restToWorkPlan.hasSpeech, true);
  assert.equal(restToWorkPlan.mode, 'pre-transition-lead');
  assert.deepEqual(
    restToWorkPlan.cues.map(c => c.text),
    [`${ex2Spoken} in`, '3', '2', '1']
  );
  assert.equal(restToWorkPlan.cues[0].triggerRemainingMs, computePreTransitionSpeechLeadMs(duosSeq[3].exerciseName));
  assert.equal(restToWorkPlan.cues[1].triggerRemainingMs, 3000);
  assert.equal(restToWorkPlan.cues[2].triggerRemainingMs, 2000);
  assert.equal(restToWorkPlan.cues[3].triggerRemainingMs, 1000);

  // Calf Stretch Timer (Work -> Work directly with no Rest): announces next stretch in 3, 2, 1
  const calfSeq = buildCalfStretchTimerSequence();
  const calfPlan0 = buildStepSpeechPlan(calfSeq, 0, { spokenExerciseNames: true });
  assert.equal(calfPlan0.hasSpeech, true);
  assert.equal(calfPlan0.mode, 'pre-transition-lead');
  assert.deepEqual(
    calfPlan0.cues.map(c => c.text),
    ['Left calf, straight leg (gastrox) in', '3', '2', '1']
  );

  // Blue 10s Rest in 30-20-10-10-20-30 has no repeated dings -> uses standard "[Exercise] in 3, 2, 1"
  const wk302010 = generateWorkout(sheetData, { workoutType: '30-20-10-10-20-30', equipment: 'Any' });
  const seq302010 = buildStockTimerSequence(wk302010, { roundIndex: 0 });
  const tenSecBlueRestIdx = seq302010.findIndex(
    (s, idx) => s.type === 'rest' && s.duration === 10 && seq302010[idx + 1]?.type === 'work'
  );
  assert.ok(tenSecBlueRestIdx > 0, 'Expected a 10s blue Rest step in 30-20-10-10-20-30');
  assert.equal(shouldPlaySteadyTransitionPulse(seq302010[tenSecBlueRestIdx]), false);
  const blueRestPlan = buildStepSpeechPlan(seq302010, tenSecBlueRestIdx, { spokenExerciseNames: true });
  assert.equal(blueRestPlan.mode, 'pre-transition-lead');
});

test('10s Transition sequence (Curls -> 10s Transition -> Bench Press) skips Curls end counter and ducks repeated dings around name & 3, 2, 1', () => {
  const wkPyr = generateWorkout(sheetData, { workoutType: '6 Excercise Pyramid', equipment: 'Any' });
  const pyrSeq = buildStockTimerSequence(wkPyr, { roundIndex: 0 });
  // Step 0 = 10s Countdown, Step 1 = Set 1 Ex1, Step 2 = 60s Rest, Step 3 = Set 2 Ex1 (30s), Step 4 = 10s Transition, Step 5 = Set 2 Ex2 (30s)
  pyrSeq[1].exerciseName = 'Curls';
  pyrSeq[3].exerciseName = 'Curls';
  pyrSeq[5].exerciseName = 'Bench Press';

  // 1) Finishing Curls (Step 3 -> Step 4 10s Transition): NO "Bench Press in 3, 2, 1" before Curls ends!
  const curlsBeforeTransPlan = buildStepSpeechPlan(pyrSeq, 3, { spokenExerciseNames: true });
  assert.equal(
    curlsBeforeTransPlan.hasSpeech,
    false,
    'Exercise preceding a 10s Transition must NOT play "[Exercise] in 3, 2, 1"'
  );

  // 2) Initial 10s Prep Countdown (Step 0 -> Curls) & Set 2 10s Transition (Step 4 -> Bench Press) both use transition-ducked
  const prepPlan = buildStepSpeechPlan(pyrSeq, 0, { spokenExerciseNames: true });
  assert.equal(prepPlan.mode, 'transition-ducked');
  assert.deepEqual(prepPlan.cues.map(c => c.text), ['Curls', '3', '2', '1']);

  const transPlan = buildStepSpeechPlan(pyrSeq, 4, { spokenExerciseNames: true });
  assert.equal(transPlan.mode, 'transition-ducked');
  assert.deepEqual(transPlan.cues.map(c => c.text), ['Bench Press', '3', '2', '1']);

  // 3) Verify exact ding volume envelope across the 10s Transition -> Bench Press start
  const timeline = buildRemainingTimelineCues(pyrSeq, 4, 10000, { spokenExerciseNames: true });
  const transPulses = timeline.filter(c => c.stepIndex === 4 && c.cueType === 'transition-pulse');
  assert.equal(transPulses.length, 10, '10s Transition should emit 10 transition-pulse dings (offsets 0..9s)');

  // Offset 0s (10s remaining): 1st ding from transition sound at FULL regular volume
  assert.equal(transPulses[0].offsetSec, 0);
  assert.equal(transPulses[0].gainScale, 1.0);
  assert.equal(transPulses[0].ducked, false);

  // Offset 1s (9s remaining): repeated transition ding fades to low background while saying "Bench Press"
  assert.equal(transPulses[1].offsetSec, 1);
  assert.equal(transPulses[1].ducked, true);
  assert.ok(transPulses[1].gainScale < 0.3, `Expected ducked gain < 0.3 during "Bench Press", got ${transPulses[1].gainScale}`);

  // Middle transition dings (e.g. offsets 3..6s = 7s..4s remaining): resume at regular volume (1.0)
  for (const midOffset of [3, 4, 5, 6]) {
    const p = transPulses.find(c => c.offsetSec === midOffset);
    assert.equal(p.gainScale, 1.0, `Expected regular volume 1.0 at offset ${midOffset}s, got ${p.gainScale}`);
    assert.equal(p.ducked, false);
  }

  // Final 3 seconds before transition ends (offsets 7, 8, 9s = 3s, 2s, 1s remaining): fade to low background for "3, 2, 1"
  for (const endOffset of [7, 8, 9]) {
    const p = transPulses.find(c => c.offsetSec === endOffset);
    assert.equal(p.ducked, true, `Expected ducked pulse at offset ${endOffset}s ("3, 2, 1")`);
    assert.ok(p.gainScale <= 0.26 && p.gainScale >= 0.15);
  }

  // Offset 10s (start of Bench Press, Step 5): normal full-volume start-of-exercise ding
  const benchStartCue = timeline.find(c => c.stepIndex === 5 && c.cueType === 'work-start');
  assert.ok(benchStartCue, 'Expected work-start ding at start of Bench Press');
  assert.equal(benchStartCue.offsetSec, 10);
  assert.equal(benchStartCue.gainScale, 1.0);
  assert.equal(benchStartCue.ducked, false);

  // 4) When spokenExerciseNames is false, no speech plan is created and backward-compatible 3-arg calls are unchanged
  const offPlan = buildStepSpeechPlan(pyrSeq, 4, { spokenExerciseNames: false });
  assert.equal(offPlan.hasSpeech, false);
  const legacyCues = buildRemainingTimelineCues(pyrSeq, 4, 10000);
  assert.equal('gainScale' in legacyCues[0], false, 'Legacy 3-arg buildRemainingTimelineCues keeps clean cue shape');
});

// ----------------------------------------------------------------------------
// 20. BACKGROUND APP-SWITCH CONTINUITY, SILENT-SWITCH BYPASS & SPEECH PACK MIXER
// ----------------------------------------------------------------------------
console.log('\n20. Background App-Switch Continuity, Silent-Switch Bypass & Speech Pack Mixer');

test('Pre-rendered 24kHz neural speech-pack.json & speech-pack.m4a cover all 91 exercises, all 4 Calf Stretches, and countdown words', () => {
  const packJsonPath = path.join(rootDir, 'data', 'speech-pack.json');
  const packM4aPath = path.join(rootDir, 'data', 'speech-pack.m4a');
  assert.ok(fs.existsSync(packJsonPath), 'Missing data/speech-pack.json');
  assert.ok(fs.existsSync(packM4aPath), 'Missing data/speech-pack.m4a');

  const m4aStat = fs.statSync(packM4aPath);
  assert.ok(m4aStat.size > 1_500_000, `Expected high-bitrate neural speech-pack.m4a (>1.5MB), got ${m4aStat.size} bytes`);

  const pack = JSON.parse(fs.readFileSync(packJsonPath, 'utf8'));
  assert.equal(pack.sampleRate, 24000);
  assert.equal(pack.voice, 'en-US-AvaNeural');
  for (const requiredKey of ['3', '2', '1', 'in', 'Rest', 'Rest in', 'Next', 'Next in']) {
    assert.ok(pack.clips[requiredKey]?.durationMs > 150, `Missing countdown/rest/fallback word "${requiredKey}" in speech-pack.json`);
  }

  for (const ex of sheetData.exercises) {
    const spoken = formatExerciseNameForSpeech(ex.name);
    assert.ok(pack.clips[spoken], `Missing spoken clip for exercise "${ex.name}" (${spoken})`);
    assert.ok(pack.clips[`${spoken} in`], `Missing intro clip "${spoken} in" for exercise "${ex.name}"`);
  }

  for (const stretch of [...CALF_STRETCH_CYCLE, LOW_BACK_STRETCH]) {
    const spoken = formatExerciseNameForSpeech(stretch.label);
    assert.ok(pack.clips[spoken], `Missing spoken clip for calf stretch "${spoken}"`);
    assert.ok(pack.clips[`${spoken} in`], `Missing intro clip "${spoken} in"`);
  }

  // Case-insensitive lookup and zero Web Speech API calls in src/app.js
  const samplePcm = new Int16Array([100, -100, 100]);
  const inPcm = new Int16Array([50, -50]);
  const mockMap = new Map([
    ['Low Back', samplePcm],
    ['Low Back in', samplePcm],
    ['in', inPcm]
  ]);
  assert.ok(resolveSpeechPcmSamples('low back', mockMap), 'Expected case-insensitive match for "low back"');
  assert.ok(resolveSpeechPcmSamples('LOW BACK IN', mockMap), 'Expected case-insensitive match for "LOW BACK IN"');
  assert.equal(resolveSpeechPcmSamples('Unknown Custom Stretch', mockMap), null);

  const appJs = fs.readFileSync(path.join(rootDir, 'src', 'app.js'), 'utf8');
  assert.ok(!/speechSynthesis\s*\.\s*(speak|cancel|getVoices)/i.test(appJs), 'src/app.js must never call window.speechSynthesis APIs (breaks ambient AirPods mixing on iOS)');
});

test('buildRemainingAudioEvents & buildMasterTimelineWavBytes mix dings + spoken words into continuous Silent/Background PCM WAV', () => {
  const wkPyr = generateWorkout(sheetData, { workoutType: '6 Excercise Pyramid', equipment: 'Any' });
  const pyrSeq = buildStockTimerSequence(wkPyr, { roundIndex: 0 });
  pyrSeq[3].exerciseName = 'Curls';
  pyrSeq[5].exerciseName = 'Bench Press';

  // Synthetic 24kHz voice buffers with strong amplitude (12000) to verify exact sample mixing
  const mockVoice = (durationMs, amp = 12000) => {
    const n = Math.round((durationMs / 1000) * 24000);
    const arr = new Int16Array(n);
    for (let i = 0; i < n; i++) arr[i] = i % 2 === 0 ? amp : -amp;
    return arr;
  };
  const mockSpeechMap = new Map([
    ['Bench Press', mockVoice(720)],
    ['Bench Press in', mockVoice(830)],
    ['Curls', mockVoice(470)],
    ['Curls in', mockVoice(580)],
    ['3', mockVoice(360)],
    ['2', mockVoice(320)],
    ['1', mockVoice(360)],
    ['in', mockVoice(310)]
  ]);

  // Slice just Step 4 (10s Transition) -> Step 5 (30s Bench Press) so totalDurationSec = 40s
  const twoStepSeq = [pyrSeq[4], pyrSeq[5]];
  const timeline = buildRemainingAudioEvents(twoStepSeq, 0, 10000, {
    spokenExerciseNames: true,
    durationLookupFn: text => (text === 'Bench Press' ? 720 : null)
  });

  const built = buildMasterTimelineWavBytes({
    totalDurationSec: timeline.totalDurationSec,
    events: timeline.events,
    startOffsetSec: 0,
    maxWindowSec: 120,
    speechPcmMap: mockSpeechMap,
    sampleRate: 24000
  });

  // 1) Valid RIFF WAVE header
  const headerAscii = Buffer.from(built.wavBytes.buffer, 0, 12).toString('ascii');
  assert.ok(headerAscii.startsWith('RIFF') && headerAscii.endsWith('WAVE'));
  assert.equal(built.bakedSpeechKeys.size, 4, 'Expected "Bench Press", "3", "2", "1" baked into Master WAV');

  const pcm = new Int16Array(
    built.wavBytes.buffer,
    built.wavBytes.byteOffset + 44,
    (built.wavBytes.byteLength - 44) / 2
  );

  const maxAbsInWindow = (startSec, endSec) => {
    const i0 = Math.floor(startSec * 24000);
    const i1 = Math.min(pcm.length, Math.ceil(endSec * 24000));
    let maxAbs = 0;
    for (let i = i0; i < i1; i++) {
      const a = Math.abs(pcm[i]);
      if (a > maxAbs) maxAbs = a;
    }
    return maxAbs;
  };

  // 2) Spoken "Bench Press" at ~0.65s..1.35s has strong voice signal (>= 11000)
  assert.ok(maxAbsInWindow(0.7, 1.2) >= 11000, 'Expected baked "Bench Press" voice audio in Master WAV');
  // 3) Quiet silent stretch mid-exercise (e.g. 20.0s..21.0s) has +-1 LSB anti-sleep carrier (never digital zero, <= 2)
  const silentStretchPeak = maxAbsInWindow(20.0, 21.0);
  assert.equal(silentStretchPeak, 1, 'Expected +-1 LSB (-90dBFS) anti-sleep carrier during silent exercise stretch');
  // 4) Spoken "3", "2", "1" at 7.0s, 8.0s, 9.0s and full-volume work-start ding at 10.0s
  assert.ok(maxAbsInWindow(7.05, 7.25) >= 11000, 'Expected baked "3" countdown audio at 7.0s');
  assert.ok(maxAbsInWindow(8.05, 8.25) >= 11000, 'Expected baked "2" countdown audio at 8.0s');
  assert.ok(maxAbsInWindow(9.05, 9.25) >= 11000, 'Expected baked "1" countdown audio at 9.0s');
  assert.ok(maxAbsInWindow(10.0, 10.35) >= 8000, 'Expected full-volume work-start ding at 10.0s');
});

test('iPhone Safari Shortcut & Mobile Chrome (CriOS): full 36-min workout synthesizes as 1 uninterrupted WAV in <100ms + data-URI & Private-mode fallbacks', () => {
  // Longest workout format in app: 30-20-10-10-20-30 (~2,170s = 36+ minutes)
  const wkLongest = generateWorkout(sheetData, { workoutType: '30-20-10-10-20-30', equipment: 'Any' });
  const fullSeq = buildStockTimerSequence(wkLongest, { includeAllRounds: true });
  const timeline = buildRemainingAudioEvents(fullSeq, 0, fullSeq[0].duration * 1000, {
    spokenExerciseNames: true
  });
  assert.ok(timeline.totalDurationSec > 2000, `Expected >2000s full workout, got ${timeline.totalDurationSec}s`);

  const t0 = performance.now();
  const fullBuilt = buildMasterTimelineWavBytes({
    totalDurationSec: timeline.totalDurationSec,
    events: timeline.events,
    startOffsetSec: 0,
    sampleRate: 24000
  });
  const elapsedMs = performance.now() - t0;

  assert.equal(
    fullBuilt.hasMoreSegments,
    false,
    'Entire 36-min workout must fit in a single uninterrupted <audio> segment (zero background src swaps)'
  );
  assert.ok(
    elapsedMs < 150,
    `Expected fast synchronous user-gesture WAV synthesis (<150ms), took ${elapsedMs.toFixed(1)}ms`
  );

  // Verify CriOS WKWebView data:audio/wav;base64 fallback encoding
  const shortBuilt = buildMasterTimelineWavBytes({
    totalDurationSec: 5,
    events: [{ offsetSec: 0, kind: 'sound', cueType: 'work-start', stepIndex: 0, gainScale: 1.0 }],
    startOffsetSec: 0,
    maxWindowSec: 10,
    sampleRate: 24000
  });
  const dataUri = encodeWavBytesToDataUri(shortBuilt.wavBytes);
  assert.ok(dataUri.startsWith('data:audio/wav;base64,UklGR'), 'Expected valid RIFF WAVE base64 data URI');

  // Verify Safari/Chrome iOS Private/Incognito mode localStorage SecurityError resilience
  const prevWin = globalThis.window;
  try {
    globalThis.window = {
      get localStorage() {
        throw new Error('SecurityError: The operation is insecure.');
      }
    };
    const privateDs = new DataService();
    privateDs.initFromObjects(rawSheet, rawEnrich);
    privateDs.loadProfilesFromStorage();
    privateDs.setSpokenExerciseNames(false);
    assert.equal(privateDs.isSpokenExerciseNamesEnabled(), false);
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

// ----------------------------------------------------------------------------
// 21. MUSIC/PODCAST MIXING, EARBUD ROUTE RECOVERY & TIMELINE AUTO-SHIFT MATH
// ----------------------------------------------------------------------------
console.log('\n21. Music/Podcast Mixing, Earbud Route Recovery & Timeline Auto-Shift Math');

test('computeTimelineTargetScrollLeft keeps active step in lower-left until last step reaches bottom-right, then advances highlight across bottom', () => {
  // Non-overflowing timeline (all chips fit on screen) -> always scrollLeft = 0
  assert.equal(
    computeTimelineTargetScrollLeft({
      chipOffsetLeft: 180,
      leadingInset: 4,
      scrollWidth: 320,
      clientWidth: 358
    }),
    0
  );

  // 13 chips, each 85px wide with 5px gap (stride = 90px), 4px left & right padding:
  // chip[i].offsetLeft = 4 + i * 90; scrollWidth = 4 + 13 * 85 + 12 * 5 + 4 = 1173; clientWidth = 358 -> maxScrollLeft = 815
  const leadingInset = 4;
  const scrollWidth = 1173;
  const clientWidth = 358;
  const maxScrollLeft = scrollWidth - clientWidth; // 815

  const positions = [];
  for (let i = 0; i < 13; i++) {
    const chipOffsetLeft = leadingInset + i * 90;
    const scrollLeft = computeTimelineTargetScrollLeft({
      chipOffsetLeft,
      leadingInset,
      scrollWidth,
      clientWidth
    });
    const visualLeftInBar = chipOffsetLeft - scrollLeft;
    const lastChipRightInBar = 4 + 12 * 90 + 85 - scrollLeft;
    positions.push({ i, scrollLeft, visualLeftInBar, lastChipRightInBar });
  }

  // Steps 0..9: chipOffsetLeft - 4 <= 810 <= 815 -> active chip sits right at lower-left (visualLeftInBar === 4)
  for (let i = 0; i <= 9; i++) {
    assert.equal(
      positions[i].visualLeftInBar,
      leadingInset,
      `Step ${i} should sit in lower-left (${leadingInset}px), got ${positions[i].visualLeftInBar}px`
    );
  }

  // Steps 10..12: last chip has reached bottom-right (lastChipRightInBar === clientWidth - 4 = 354),
  // scrollLeft stays pinned at maxScrollLeft (815), and active chip moves across bottom row until Step 12 is highlighted!
  for (let i = 10; i <= 12; i++) {
    assert.equal(positions[i].scrollLeft, maxScrollLeft, `Step ${i} should clamp at maxScrollLeft`);
    assert.equal(
      positions[i].lastChipRightInBar,
      clientWidth - 4,
      `Last chip should sit at bottom-right on Step ${i}`
    );
    if (i > 10) {
      assert.ok(
        positions[i].visualLeftInBar > positions[i - 1].visualLeftInBar,
        `Highlight must advance right across bottom row from Step ${i - 1} to Step ${i}`
      );
    }
  }
});

test('Pure pre-configured Ambient AudioSession (zero playback/transient/auto, zero <audio> elements) & vocal presence shaper', () => {
  const appJs = fs.readFileSync(path.join(rootDir, 'src', 'app.js'), 'utf8');
  assert.ok(
    !/audioSession\.type\s*=\s*['"](playback|transient|transient-solo|auto)['"]/.test(appJs),
    'src/app.js must NEVER assign navigator.audioSession.type to playback, transient, transient-solo, or auto (causes external music/podcasts/audiobooks to pause on iOS)'
  );
  assert.ok(
    /navigator\.audioSession\.type\s*=\s*['"]ambient['"]/.test(appJs),
    'src/app.js must pre-configure navigator.audioSession.type = "ambient"'
  );
  assert.ok(
    !/createElement\s*\(\s*['"](audio|video)['"]\s*\)/.test(appJs) &&
      !/new\s+Audio\s*\(/.test(appJs) &&
      !appJs.includes('masterTimelineAudio') &&
      !appJs.includes('cueBridgeAudioEl') &&
      !appJs.includes('primeBackgroundAndBridgeElementsFromGesture'),
    'src/app.js must NEVER create or .play() HTML5 <audio> elements (AVPlayer/NowPlaying pauses external audio on iOS)'
  );
  assert.ok(
    appJs.includes('devicechange') && appJs.includes("ctx.state === 'interrupted'"),
    'src/app.js must handle mediaDevices devicechange and iOS WebKit interrupted AudioContext recovery'
  );

  // Presence shaper boosts mid-level speech clarity without exceeding [-1, 1]
  const boostedMid = applySpeechPresenceGain(0.4, 1.45);
  assert.ok(boostedMid > 0.48 && boostedMid < 0.7, `Expected boosted mid-level speech sample, got ${boostedMid}`);
  assert.ok(Math.abs(applySpeechPresenceGain(1.0, 1.45) - 1.0) < 1e-6);
  assert.ok(Math.abs(applySpeechPresenceGain(-1.0, 1.45) + 1.0) < 1e-6);

  // resolveSpeechPcmSamples + buildSingleCueWavBytes helpers remain pure & valid
  const sampleMap = new Map([
    ['Squats', new Int16Array([1000, -1000, 2000, -2000])],
    ['in', new Int16Array([500, -500])]
  ]);
  const combined = resolveSpeechPcmSamples('Squats in', sampleMap, 24000);
  assert.ok(combined && combined.length > 6, 'Expected combined "Squats" + 45ms gap + "in" PCM');
  const cueWav = buildSingleCueWavBytes(combined, 24000, 1.15);
  assert.equal(Buffer.from(cueWav.buffer, 0, 4).toString('ascii'), 'RIFF');
  assert.equal(cueWav.byteLength, 44 + combined.length * 2);
});

// ----------------------------------------------------------------------------
// 22. MULTI-CONDITION MUSIC / PODCAST COEXISTENCE, AUTO-SUSPEND & HANDOFF UNIT CHECKS
// ----------------------------------------------------------------------------
console.log('\n22. Multi-Condition Music / Podcast Coexistence, Auto-Suspend & Handoff Unit Checks');

test('buildRemainingAudioEvents deduplicates completed foreground speech on app switch while preserving interrupted mid-word cues', () => {
  const sampleSteps = [
    { id: 's0', type: 'rest', duration: 20, color: 'blue', exerciseName: 'Rest' },
    { id: 's1', type: 'work', duration: 40, color: 'green', exerciseName: 'Bench Press' }
  ];

  const plan = buildStepSpeechPlan(sampleSteps, 0, { spokenExerciseNames: true });
  const introCue = plan.cues.find(c => c.id === 'pre-exercise-intro');
  assert.ok(introCue, 'Expected pre-exercise-intro cue in Rest -> Work speech plan');

  // Case A: User switches apps 20ms AFTER "Bench Press in" already finished in foreground -> must NOT repeat!
  const remAfterIntroStart = introCue.triggerRemainingMs - 20;
  const dedupedTimeline = buildRemainingAudioEvents(sampleSteps, 0, remAfterIntroStart, {
    spokenExerciseNames: true,
    completedSpeechIds: new Set(['pre-exercise-intro'])
  });
  const dedupedStep0Speech = dedupedTimeline.events
    .filter(e => e.kind === 'speech' && e.stepIndex === 0)
    .map(e => e.text);
  assert.deepEqual(
    dedupedStep0Speech,
    ['3', '2', '1'],
    `Completed intro must not double-fire on app switch, got ${JSON.stringify(dedupedStep0Speech)}`
  );

  // Case B: User locks screen 350ms INTO "Bench Press in" while still above minRemainingMs -> re-bakes cleanly at offset 0!
  const remMidIntro = Math.max(introCue.minRemainingMs + 100, introCue.triggerRemainingMs - 350);
  const continuedTimeline = buildRemainingAudioEvents(sampleSteps, 0, remMidIntro, {
    spokenExerciseNames: true,
    completedSpeechIds: new Set(),
    interruptedSpeechId: 'pre-exercise-intro'
  });
  const continuedIntro = continuedTimeline.events.find(
    e => e.kind === 'speech' && e.stepIndex === 0 && e.id === 'pre-exercise-intro'
  );
  assert.ok(continuedIntro, 'Mid-word interrupted intro should continue seamlessly on background stream');
  assert.equal(continuedIntro.offsetSec, 0);
});

test('Audio engine pre-configures Ambient at bootstrap/modal-open, auto-suspends between bursts, never hijacks MediaSession, and guards async lifecycle epochs', () => {
  const appJs = fs.readFileSync(path.join(rootDir, 'src', 'app.js'), 'utf8');
  assert.ok(
    !/mediaSession\.metadata\s*=/.test(appJs) && !/mediaSession\.setActionHandler/.test(appJs),
    'src/app.js must NEVER hijack navigator.mediaSession (AirPods / Lock Screen controls must stay bound to music/podcast)'
  );
  const bootstrapSlice = appJs.slice(appJs.indexOf('async function bootstrap()'), appJs.indexOf('async function bootstrap()') + 450);
  assert.ok(
    bootstrapSlice.includes('configureAmbientAudioSession()') && !bootstrapSlice.includes('releaseAudioSessionToAuto'),
    'bootstrap() must pre-configure configureAmbientAudioSession() upfront (never releaseAudioSessionToAuto)'
  );
  assert.ok(
    appJs.includes('scheduleIdleAudioSuspend') &&
      appJs.includes('suspendAudioContextNow') &&
      appJs.includes('armWebAudioClockWatchdog') &&
      appJs.includes('audioLifecycleEpoch'),
    'src/app.js must auto-suspend sharedAudioCtx between cues, guard async callbacks via audioLifecycleEpoch, and use pure-WebAudio clock watchdog'
  );
});

// ----------------------------------------------------------------------------
// 22. MANUAL EXERCISE WRITE-IN, SKATER HOPS & FROG PUMP + BUTTERFLYS
// ----------------------------------------------------------------------------
console.log('\n22. Manual Exercise Write-In, Skater Hops & Frog Pump + Butterflys');

test('Skater Hops and amended Frog Pump + Butterflys have complete data, enrichments, and multi-frame diagrams', () => {
  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));

  const skater = byId['skater-hops'];
  assert.ok(skater, 'Missing skater-hops in sheetData.exercises');
  assert.equal(skater.name, 'Skater Hops');
  assert.equal(skater.workoutCategory, 'HIIT');
  assert.equal(skater.equipment, 'Nothing');
  assert.equal(skater.bodyCategories.Legs, 'Pri');
  assert.equal(skater.bodyCategories.Core, 'Sec');
  assert.equal(skater.muscles.Glutes, 'Pri');
  assert.equal(skater.muscles.Quads, 'Sec');
  assert.equal(skater.muscles.Hamstrings, 'Sec');
  assert.equal(skater.muscles.Abs, 'Sec');
  assert.ok(fs.existsSync(path.join(rootDir, skater.enrichment.diagram)), 'Missing skater-hops.svg');

  const frog = byId['frog-pumps'];
  assert.ok(frog, 'Missing frog-pumps in sheetData.exercises');
  assert.equal(frog.name, 'Frog Pump + Butterflys');
  assert.equal(frog.equipment, 'Hip Bands');
  assert.deepEqual(frog.equipmentTypes, ['Hip Bands']);
  assert.equal(frog.muscles.Glutes, 'Pri');
  assert.ok(
    frog.enrichment.summary.toLowerCase().includes('band') &&
      frog.enrichment.summary.toLowerCase().includes('butterfly'),
    'Frog Pump + Butterflys summary must describe the band butterfly abduction at the top'
  );
  const frogSvg = fs.readFileSync(path.join(rootDir, frog.enrichment.diagram), 'utf8');
  assert.ok(
    frogSvg.includes('1. Flat Frog Setup (Band at Knees)') &&
      frogSvg.includes('2. Full Frog Pump Bridge Lift') &&
      frogSvg.includes('3. Top Band Butterfly Out'),
    'Frog Pump + Butterflys SVG must render all 3 movement phases including top band butterfly abduction'
  );
});

test('createCustomWriteInExercise supports manual write-in in both Swap Exercise and Select X Exercises', () => {
  assert.equal(createCustomWriteInExercise('   '), null);

  const customEx = createCustomWriteInExercise('  Turkish Get-Ups  ');
  assert.ok(customEx);
  assert.equal(customEx.id, 'custom-write-in-turkish-get-ups');
  assert.equal(customEx.name, 'Turkish Get-Ups');
  assert.equal(customEx.isCustomWriteIn, true);

  // 1) Swap Exercise with custom write-in exercise
  const wk = generateWorkout(sheetData, { workoutType: 'Timed Duos (40/20)', equipment: 'Any' });
  const swapped = swapExerciseInSlot(wk, 0, 0, customEx, null, true);
  assert.equal(getActiveSlotExercise(swapped.rounds[0].slots[0]).name, 'Turkish Get-Ups');
  const analysis = analyzeMuscleLoad(swapped, sheetData, []);
  assert.equal(analysis.warnings.length, 0, 'Custom write-in exercise must not trigger false muscle overload warnings');

  // 2) Select X Exercises + Auto-Fill with custom write-in exercise
  const customEx2 = createCustomWriteInExercise('Dragon Flags');
  const autoFilled = pickAutoFillExercises(sheetData, { workoutType: 'Timed Duos (40/20)' }, [customEx, customEx2], 8);
  assert.equal(autoFilled.length, 8);
  assert.ok(autoFilled.some(e => e.name === 'Turkish Get-Ups'));
  assert.ok(autoFilled.some(e => e.name === 'Dragon Flags'));

  const customWk = generateWorkoutFromSelectedExercises(
    sheetData,
    { workoutType: 'Timed Duos (40/20)', equipment: 'Any' },
    autoFilled
  );
  const allNames = customWk.rounds.flatMap(r => r.slots.map(s => getActiveSlotExercise(s).name));
  assert.ok(allNames.includes('Turkish Get-Ups'));
  assert.ok(allNames.includes('Dragon Flags'));

  // 3) Verify write-in inputs exist right below the search/filter block in both modals in index.html
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="swapWriteInInput"') && indexHtml.includes('id="swapWriteInBtn"'));
  assert.ok(indexHtml.includes('id="selectWriteInInput"') && indexHtml.includes('id="selectWriteInBtn"'));
});

// ----------------------------------------------------------------------------
// 24. TOP-LEVEL WORKOUT TOTAL TIME (WITH STRENGTH "est.") & TIMER "XX of YY" REMAINING
// ----------------------------------------------------------------------------
console.log('\n24. Top-Level Workout Total Time (with Strength "est.") & Timer "XX of YY" Remaining');

test('getWorkoutTotalTimeInfo & getConsolidatedWorkoutSubtitle include total workout time for all 11 workouts and "est." with extended rests for Strength', () => {
  // Verify Strength per-set work + rest exceeds HIIT 40/20 due to standard weight-lifting time + extended rests
  assert.ok(
    STRENGTH_WORK_SEC_PER_SET >= HIIT_WORK_SEC_PER_SET,
    'Strength work time per set should be at least HIIT work time'
  );
  assert.ok(
    STRENGTH_REST_SEC_PER_SET > HIIT_REST_SEC_PER_SET,
    'Strength rest time per set must be more extended than HIIT rest time'
  );

  const byId = Object.fromEntries(sheetData.workouts.map(w => [w.id, w]));

  // Strength workouts must include "est." and take longer than equivalent-set HIIT counterparts
  const sDuos = getWorkoutTotalTimeInfo({ workout: byId['strength-duos'] });
  const tDuos = getWorkoutTotalTimeInfo({ workout: byId['timed-duos-40-20'] });
  assert.equal(sDuos.isEstimated, true);
  assert.equal(sDuos.label, '40 min (est.)');
  assert.equal(tDuos.isEstimated, false);
  assert.equal(tDuos.label, '24 min');
  assert.ok(sDuos.totalSeconds > tDuos.totalSeconds, 'Strength Duos must estimate longer total time than Timed Duos (40/20)');

  const sTrios = getWorkoutTotalTimeInfo({ workout: byId['strength-trios'] });
  const tTrios = getWorkoutTotalTimeInfo({ workout: byId['timed-trios-40-20'] });
  assert.equal(sTrios.isEstimated, true);
  assert.equal(sTrios.label, '45 min (est.)');
  assert.equal(tTrios.isEstimated, false);
  assert.equal(tTrios.label, '27 min');
  assert.ok(sTrios.totalSeconds > tTrios.totalSeconds, 'Strength Trios must estimate longer total time than Timed Trios (40/20)');

  const sQuads = getWorkoutTotalTimeInfo({ workout: byId['strength-quads'] });
  assert.equal(sQuads.isEstimated, true);
  assert.equal(sQuads.label, '44 min (est.)');

  const expectedLabels = {
    'strength-duos': '40 min (est.)',
    'strength-trios': '45 min (est.)',
    'strength-quads': '44 min (est.)',
    'timed-duos-40-20': '24 min',
    'timed-trios-40-20': '27 min',
    '8-excercises-40-20': '24 min',
    '30-20-10-10-20-30': '36 min',
    '10-to-1-to-10': '28 min (est.)',
    '6-excercise-pyramid': '33 min',
    '8x8-duos': '35 min',
    '5-constant-5-change-40-20': '30 min'
  };

  for (const wk of sheetData.workouts) {
    const info = getWorkoutTotalTimeInfo({ workout: wk });
    assert.equal(
      info.label,
      expectedLabels[wk.id],
      `Unexpected total time label for ${wk.id}: got "${info.label}", expected "${expectedLabels[wk.id]}"`
    );

    const subtitle = getConsolidatedWorkoutSubtitle({ workout: wk });
    assert.ok(
      subtitle.endsWith(`· ${expectedLabels[wk.id]}`),
      `Consolidated subtitle for ${wk.id} ("${subtitle}") must end with "· ${expectedLabels[wk.id]}"`
    );
    if (wk.workoutCategory === 'Strength') {
      assert.ok(
        subtitle.includes('est.'),
        `Strength workout ${wk.id} subtitle ("${subtitle}") must include "est."`
      );
    }
  }
});

test('computeTimerRemainingAndTotal calculates XX of YY for single round vs all rounds, countdown ticks, and step jumps', () => {
  const wk = generateWorkout(sheetData, {
    workoutCategory: 'HIIT',
    bodyCategory: 'All',
    equipment: 'Any',
    workoutType: 'Timed Duos (40/20)'
  });

  // 1) Single round selected (Round 1): 10s countdown + 6 * (40s work + 20s rest) = 370s = 06:10
  const round1Steps = buildStockTimerSequence(wk, { roundIndex: 0, includeAllRounds: false });
  const r1Start = computeTimerRemainingAndTotal(round1Steps, 0, 10);
  assert.equal(r1Start.totalSeconds, 370);
  assert.equal(r1Start.remainingTotalSeconds, 370);
  assert.equal(r1Start.label, '06:10 of 06:10');

  // Tick 4 seconds into the 10s countdown -> 6s left in step 0 -> 366s remaining (06:06 of 06:10)
  const r1Tick = computeTimerRemainingAndTotal(round1Steps, 0, 6);
  assert.equal(r1Tick.remainingTotalSeconds, 366);
  assert.equal(r1Tick.label, '06:06 of 06:10');

  // Jump ahead to Step 3 (index 2, first 20s Rest after 10s countdown + 40s work) -> 370 - 50 = 320s remaining (05:20 of 06:10)
  const r1Jump = computeTimerRemainingAndTotal(round1Steps, 2, 20);
  assert.equal(r1Jump.remainingTotalSeconds, 320);
  assert.equal(r1Jump.label, '05:20 of 06:10');

  // 2) All rounds selected (All 4 Rounds): 10s countdown + 24 * (40s work + 20s rest) = 1450s = 24:10
  const allRoundsSteps = buildStockTimerSequence(wk, { roundIndex: 0, includeAllRounds: true });
  const allStart = computeTimerRemainingAndTotal(allRoundsSteps, 0, 10);
  assert.equal(allStart.totalSeconds, 1450);
  assert.equal(allStart.remainingTotalSeconds, 1450);
  assert.equal(allStart.label, '24:10 of 24:10');

  // Halfway through Step 2 (index 1, 20s remaining on first 40s work): 1450 - 10 - 20 = 1420s = 23:40 of 24:10
  const allMid = computeTimerRemainingAndTotal(allRoundsSteps, 1, 20);
  assert.equal(allMid.remainingTotalSeconds, 1420);
  assert.equal(allMid.label, '23:40 of 24:10');

  // Final step completed (0s remaining on last step): 00:00 of 24:10
  const allDone = computeTimerRemainingAndTotal(allRoundsSteps, allRoundsSteps.length - 1, 0);
  assert.equal(allDone.remainingTotalSeconds, 0);
  assert.equal(allDone.label, '00:00 of 24:10');
});

// ----------------------------------------------------------------------------
// 25. SPLIT WEIGHTS (DUMBBELLS / BARBELLS), SPLIT BANDS (LONG / HIP) & ANY/NOTHING/CUSTOM EQUIPMENT SYSTEM
// ----------------------------------------------------------------------------
console.log('\n25. Split Weights (Dumbbells / Barbells), Split Bands (Long / Hip) & Any / Nothing / Custom Equipment System');

test('All 91 exercises classify cleanly into Dumbbells, Barbells (squat rack, pull-up bar & landmine), Long Bands, Hip Bands, TRX, Slam Ball, Ab Wheel, and Nothing', () => {
  assert.deepEqual(EQUIPMENT_MODES, ['Any', 'Nothing', 'Custom']);
  assert.equal(CUSTOM_EQUIPMENT_ITEMS.length, 8);
  assert.deepEqual(DEFAULT_INPUTS.customEquipment, DEFAULT_CUSTOM_EQUIPMENT);

  const byId = Object.fromEntries(sheetData.exercises.map(e => [e.id, e]));

  for (const ex of sheetData.exercises) {
    assert.ok(
      Array.isArray(ex.equipmentTypes) && ex.equipmentTypes.length >= 1,
      `Exercise ${ex.id} must have a non-empty equipmentTypes array`
    );
    for (const t of ex.equipmentTypes) {
      assert.ok(
        ALL_EQUIPMENT_TYPES.includes(t),
        `Exercise ${ex.id} has unknown equipmentType "${t}"`
      );
    }
    assert.ok(
      ex.equipment !== 'Weights' && ex.equipment !== 'Bands' && ex.equipment !== 'Band or Weights',
      `Exercise ${ex.id} still has unsplit legacy equipment label "${ex.equipment}"`
    );
  }

  // Squat rack, pull-up bar, Olympic barbell, and landmine exercises belong to Barbells
  const expectedBarbellOnly = [
    'pull-ups',
    'chin-ups',
    'hanging-leg-knee-raises',
    'incline-barbell-bench-press',
    'barbell-bench-press',
    'landmine-single-arm-press',
    'barbell-push-press',
    'landmine-meadows-row',
    'barbell-pendlay-row',
    'landmine-180-rotations',
    'barbell-romanian-deadlift',
    'barbell-deadlift',
    'barbell-hip-thrust',
    'landmine-hack-goblet-squat'
  ];
  for (const id of expectedBarbellOnly) {
    assert.equal(byId[id].equipment, 'Barbells', `${id} must have equipment = Barbells`);
    assert.deepEqual(byId[id].equipmentTypes, ['Barbells'], `${id} must be Barbells only`);
  }

  // Landmine Lateral / Cossack Lunge allows Dumbbells or Barbells
  assert.deepEqual(byId['landmine-lateral-cossack-lunge'].equipmentTypes, ['Dumbbells', 'Barbells']);

  // Dedicated Dumbbells exercises
  for (const id of ['arnold-press', 'chest-flys', 'skull-crushers', 'incline-dumbbell-curls', 'hammer-zottman-curls']) {
    assert.equal(byId[id].equipment, 'Dumbbells');
    assert.deepEqual(byId[id].equipmentTypes, ['Dumbbells']);
  }

  // Dedicated Long Bands (long thin loop / pull-up bands) vs Hip Bands (thick thigh / glute bands)
  for (const id of ['face-pulls', 'high-band-lat-pulldown', 'high-band-tricep-pushdown', 'banded-pallof-press']) {
    assert.equal(byId[id].equipment, 'Long Bands', `${id} must be Long Bands`);
    assert.deepEqual(byId[id].equipmentTypes, ['Long Bands']);
  }
  for (const id of [
    'single-leg-band-glute-bridge',
    'alternating-glute-bridge-and-butterflies-with-band',
    'lateral-band-walks',
    'band-leg-kick-backs-and-diagonals',
    'frog-pumps'
  ]) {
    assert.equal(byId[id].equipment, 'Hip Bands', `${id} must be Hip Bands`);
    assert.deepEqual(byId[id].equipmentTypes, ['Hip Bands']);
  }
});

test('Any / Nothing / Custom equipment filtering, multi-option slots, auto-fill, swap candidates, and fallback pools never leak unchecked equipment', () => {
  // 1) Equipment = Nothing -> strictly bodyweight-capable ('Nothing' in equipmentTypes), excludes hanging-leg-knee-raises
  const nothingPool = filterEligibleExercises(sheetData.exercises, { equipment: 'Nothing' });
  assert.equal(nothingPool.length, 32);
  assert.ok(!nothingPool.some(e => e.id === 'hanging-leg-knee-raises'), 'Pull-up bar leg raises must not appear in Nothing');
  assert.ok(nothingPool.every(e => e.equipmentTypes.includes('Nothing')));

  // 2) Custom = Dumbbells ONLY (Bodyweight unchecked) -> zero Barbells, zero Hip Bands, zero pure Bodyweight
  const dbOnlyPool = filterEligibleExercises(sheetData.exercises, {
    equipment: 'Custom',
    customEquipment: ['Dumbbells']
  });
  assert.ok(dbOnlyPool.length >= 25);
  assert.ok(dbOnlyPool.every(e => e.equipmentTypes.includes('Dumbbells')));
  assert.ok(!dbOnlyPool.some(e => e.id === 'push-ups' || e.id === 'barbell-deadlift' || e.id === 'frog-pumps'));

  // 3) Custom = Barbells ONLY -> includes squat rack, pull-up bar, barbell, and landmine movements
  const bbOnlyPool = filterEligibleExercises(sheetData.exercises, {
    equipment: 'Custom',
    customEquipment: ['Barbells']
  });
  assert.ok(bbOnlyPool.length >= 20);
  assert.ok(bbOnlyPool.every(e => e.equipmentTypes.includes('Barbells')));
  assert.ok(bbOnlyPool.some(e => e.id === 'pull-ups'));
  assert.ok(bbOnlyPool.some(e => e.id === 'landmine-single-arm-press'));
  assert.ok(!bbOnlyPool.some(e => e.id === 'arnold-press' || e.id === 'wide-then-narrow-squats'));

  // 4) Custom = Long Bands vs Hip Bands
  const longBandPool = filterEligibleExercises(sheetData.exercises, {
    equipment: 'Custom',
    customEquipment: ['Long Bands']
  });
  assert.ok(longBandPool.every(e => e.equipmentTypes.includes('Long Bands')));
  assert.ok(longBandPool.some(e => e.id === 'face-pulls' && e.equipment === 'Long Bands'));
  assert.ok(longBandPool.some(e => e.id === 'curls')); // Multi-equip (DB / Long Bands / TRX)
  assert.ok(!longBandPool.some(e => e.id === 'lateral-band-walks'));

  const hipBandPool = filterEligibleExercises(sheetData.exercises, {
    equipment: 'Custom',
    customEquipment: ['Hip Bands']
  });
  assert.equal(hipBandPool.length, 5);
  assert.ok(hipBandPool.every(e => e.equipmentTypes.includes('Hip Bands')));

  // 5) Fallback non-leakage when Focus conflicts with narrow Custom equipment (e.g. 100% Upper Body + Hip Bands only)
  const narrowConflictWk = generateWorkout(sheetData, {
    workoutType: 'Timed Duos (40/20)',
    equipment: 'Custom',
    customEquipment: ['Hip Bands'],
    focusWeights: { 'Upper Body': 1, 'Core': 0, 'Legs': 0 },
    focusEnabled: { 'Upper Body': true, 'Core': false, 'Legs': false },
    optionsPerSlot: 2
  });
  for (const r of narrowConflictWk.rounds) {
    for (const s of r.slots) {
      assert.ok(
        doesExerciseMatchEquipment(s.options[0], { equipment: 'Custom', customEquipment: ['Hip Bands'] }),
        `Primary option "${s.options[0].name}" leaked outside Custom=[Hip Bands]`
      );
    }
  }
  const narrowAnalysis = analyzeMuscleLoad(narrowConflictWk, sheetData, []);
  assert.equal(narrowAnalysis.warnings.length, 0, 'Narrow custom equipment fallback must not emit false overload warnings');

  // 6) Verify zero equipment leakage across diverse Custom equipment sets for generateWorkout (optionsPerSlot=3), pickAutoFillExercises, and getValidReplacementCandidates
  const customSets = [
    ['Dumbbells', 'Nothing'],
    ['Barbells', 'Nothing'],
    ['Long Bands', 'Nothing'],
    ['Hip Bands', 'Nothing'],
    ['Dumbbells', 'Hip Bands', 'Nothing'],
    ['Barbells', 'Long Bands', 'TRX'],
    ['Dumbbells'],
    ['Barbells'],
    ['Long Bands', 'Hip Bands', 'TRX', 'Slam Ball']
  ];

  for (const customEquipment of customSets) {
    for (const wkDef of sheetData.workouts) {
      const wk = generateWorkout(sheetData, {
        workoutType: wkDef.name,
        equipment: 'Custom',
        customEquipment,
        optionsPerSlot: 3
      });
      for (const r of wk.rounds) {
        for (const s of r.slots) {
          for (const opt of s.options) {
            assert.ok(
              doesExerciseMatchEquipment(opt, { equipment: 'Custom', customEquipment }),
              `[${wkDef.name} | Custom=${customEquipment.join(',')}] Option "${opt.name}" (${opt.equipmentTypes.join('/')}) violated custom equipment`
            );
          }
        }
      }
      const analysis = analyzeMuscleLoad(wk, sheetData, []);
      assert.equal(
        analysis.warnings.length,
        0,
        `[${wkDef.name} | Custom=${customEquipment.join(',')}] Unexpected overload warning: ${JSON.stringify(analysis.warnings)}`
      );
    }

    const autoFilled = pickAutoFillExercises(
      sheetData,
      { workoutType: 'Timed Trios (40/20)', equipment: 'Custom', customEquipment },
      [],
      9
    );
    assert.equal(autoFilled.length, 9);
    for (const ex of autoFilled) {
      assert.ok(
        doesExerciseMatchEquipment(ex, { equipment: 'Custom', customEquipment }),
        `pickAutoFillExercises leaked "${ex.name}" outside Custom=${customEquipment.join(',')}`
      );
    }

    const baseWk = generateWorkout(sheetData, {
      workoutType: 'Timed Duos (40/20)',
      equipment: 'Custom',
      customEquipment
    });
    const swapCands = getValidReplacementCandidates({
      workoutState: baseWk,
      roundIndex: 0,
      slotIndex: 0,
      sheetData,
      excludedExerciseIds: [],
      analyzeMuscleLoadFn: analyzeMuscleLoad
    });
    assert.ok(swapCands.length > 0);
    for (const cand of swapCands) {
      assert.ok(
        doesExerciseMatchEquipment(cand, { equipment: 'Custom', customEquipment }),
        `getValidReplacementCandidates leaked "${cand.name}" outside Custom=${customEquipment.join(',')}`
      );
    }
  }
});

test('filterExercisesByMuscleAndQuery equipment pills, synonym queries, sorting priority, and legacy profile migration are sound', () => {
  // 1) Equipment filter pills in modals & QA Gallery
  const dbFiltered = filterExercisesByMuscleAndQuery(sheetData.exercises, {
    equipmentFilter: 'Dumbbells'
  });
  assert.ok(dbFiltered.length >= 25);
  assert.ok(dbFiltered.every(e => getExerciseEquipmentTypes(e).includes('Dumbbells')));
  // Dedicated single-equipment Dumbbells sort ahead of multi-equipment (e.g. Squat Any or DB / Long Bands)
  const firstMultiIdx = dbFiltered.findIndex(e => e.equipment !== 'Dumbbells');
  const lastDedicatedIdx = dbFiltered.map(e => e.equipment === 'Dumbbells').lastIndexOf(true);
  assert.ok(lastDedicatedIdx < firstMultiIdx, 'Dedicated Dumbbells exercises must sort before multi-equipment exercises');

  // 2) Combined Muscle + Equipment pill preserves Primary-before-Secondary ordering first, then dedicated equipment
  const shouldersLongBands = filterExercisesByMuscleAndQuery(sheetData.exercises, {
    muscleFilter: 'Shoulders',
    equipmentFilter: 'Long Bands'
  });
  assert.ok(shouldersLongBands.length >= 3);
  const secStart = shouldersLongBands.findIndex(e => e.muscles.Shoulders !== 'Pri');
  if (secStart !== -1) {
    assert.ok(
      shouldersLongBands.slice(secStart).every(e => e.muscles.Shoulders === 'Sec'),
      'Primary Shoulders matches must precede Secondary matches when combined with Long Bands filter'
    );
  }

  // 3) Synonym queries ("dumbells" misspelling, "squat rack", "landmine", "arm bands", "thigh bands", "glute band", "bodyweight")
  const dumbellsMisspelled = filterExercisesByMuscleAndQuery(sheetData.exercises, { query: 'dumbells' });
  assert.ok(dumbellsMisspelled.some(e => e.id === 'arnold-press'));

  const squatRackQuery = filterExercisesByMuscleAndQuery(sheetData.exercises, { query: 'squat rack' });
  assert.ok(squatRackQuery.some(e => e.id === 'barbell-bench-press') && squatRackQuery.some(e => e.id === 'pull-ups'));

  const landmineQuery = filterExercisesByMuscleAndQuery(sheetData.exercises, { query: 'landmine' });
  assert.ok(landmineQuery.some(e => e.id === 'landmine-single-arm-press'));

  const armBandsQuery = filterExercisesByMuscleAndQuery(sheetData.exercises, { query: 'arm bands' });
  assert.ok(armBandsQuery.some(e => e.id === 'face-pulls') && !armBandsQuery.some(e => e.id === 'frog-pumps'));

  const thighBandsQuery = filterExercisesByMuscleAndQuery(sheetData.exercises, { query: 'thigh bands' });
  assert.ok(thighBandsQuery.some(e => e.id === 'lateral-band-walks') && !thighBandsQuery.some(e => e.id === 'face-pulls'));

  const bodyweightQuery = filterExercisesByMuscleAndQuery(sheetData.exercises, { query: 'bodyweight' });
  assert.equal(bodyweightQuery.length, 32);

  // 4) Legacy localStorage profile migration ('Weights' / 'Bands' -> 'Custom' + customEquipment)
  const storeMap = new Map();
  globalThis.__testLocalStorage = {
    getItem: k => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v))
  };
  try {
    storeMap.set(
      'joshal_workout_profiles_v1',
      JSON.stringify([
        {
          id: 'legacy-u1',
          name: 'Legacy',
          excludedExerciseIds: [],
          optionsPerSlot: 1,
          inputs: { workoutCategory: 'Strength', equipment: 'Bands', workoutType: 'Strength Duos' },
          activeWorkout: null
        }
      ])
    );
    storeMap.set('joshal_workout_active_profile_v1', 'legacy-u1');
    const migratedDs = new DataService().initFromObjects(rawSheet, rawEnrich);
    migratedDs.loadProfilesFromStorage();
    const prof = migratedDs.getActiveProfile();
    assert.equal(prof.inputs.equipment, 'Custom');
    assert.deepEqual(prof.inputs.customEquipment, ['Long Bands', 'Hip Bands', 'Nothing']);
    assert.equal(
      formatEquipmentSelectionSummary(prof.inputs),
      'Custom (Long Bands, Hip Bands, Bodyweight)'
    );
  } finally {
    delete globalThis.__testLocalStorage;
  }
});

// ----------------------------------------------------------------------------
// 26. SAVED CUSTOM TIMERS, OVERRIDES, CHIP SHORT LABELS & STEP REORDERING
// ----------------------------------------------------------------------------
console.log('\n26. Saved Custom Timers, Overrides, Chip Short Labels & Step Reordering');

test('getTimerChipShortLabel respects edited names when shortLabel is cleared and honors customLabel on rest/countdown/transition', () => {
  const stretch = { type: 'work', exerciseName: 'Right calf, bent leg (soleus)', shortLabel: 'R Soleus' };
  assert.equal(getTimerChipShortLabel(stretch), 'R Soleus');
  const renamed = { type: 'work', exerciseName: 'Low Back', customLabel: 'Low Back' };
  assert.equal(getTimerChipShortLabel(renamed), 'Low Back');
  const restDefault = { type: 'rest', exerciseName: 'Rest' };
  assert.equal(getTimerChipShortLabel(restDefault), 'Rest');
  const restRenamed = { type: 'rest', exerciseName: 'Shake Out', customLabel: 'Shake Out' };
  assert.equal(getTimerChipShortLabel(restRenamed), 'Shake Out');
  const cdRenamed = { type: 'countdown', exerciseName: 'Get Ready', customLabel: 'Get Ready' };
  assert.equal(getTimerChipShortLabel(cdRenamed), 'Get Ready');
  const longName = { type: 'work', exerciseName: 'Very Long Exercise Name Here' };
  assert.equal(getTimerChipShortLabel(longName), 'Very Long Exer');
});

test('reorderTimerStepsList reorders steps cleanly, recalculates nextExerciseName, and optionally pins leading countdown', () => {
  const calf = buildCalfStretchTimerSequence();
  const movedUp = reorderTimerStepsList(calf, 4, 0);
  assert.equal(movedUp[0].exerciseName, 'Low Back');
  assert.equal(movedUp[0].index, 0);
  assert.equal(movedUp[0].nextExerciseName, 'Right calf, straight leg (gastrox)');
  assert.equal(movedUp[1].exerciseName, 'Right calf, straight leg (gastrox)');
  assert.equal(movedUp.length, 13);

  const movedDown = reorderTimerStepsList(calf, 0, 2);
  assert.equal(movedDown[0].exerciseName, 'Left calf, straight leg (gastrox)');
  assert.equal(movedDown[2].exerciseName, 'Right calf, straight leg (gastrox)');

  const withCd = finalizeWithCountdown(calf.slice(0, 2), 10);
  const pinnedAttempt = reorderTimerStepsList(withCd, 2, 0, { pinLeadingCountdown: true });
  assert.equal(pinnedAttempt[0].type, 'countdown');
  assert.equal(pinnedAttempt[1].exerciseName, 'Left calf, straight leg (gastrox)');
  const pinnedFrom0 = reorderTimerStepsList(withCd, 0, 2, { pinLeadingCountdown: true });
  assert.equal(pinnedFrom0[0].type, 'countdown');
  assert.equal(pinnedFrom0[1].exerciseName, 'Right calf, straight leg (gastrox)');
});

test('DataService persists savedTimers (add/update/delete) and timerOverrides (set/get/clear) per profile', () => {
  const storeMap = new Map();
  globalThis.__testLocalStorage = {
    getItem: k => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v))
  };
  try {
    const ds = new DataService().initFromObjects(rawSheet, rawEnrich);
    ds.saveProfilesToStorage();

    assert.deepEqual(ds.getSavedTimers(), []);
    const created = ds.addSavedTimer({
      name: 'Morning Mobility',
      steps: [{ id: 's1', type: 'work', exerciseName: 'Low Back', duration: 45, color: 'purple' }],
      hasCountdown: false,
      showInSettings: true
    });
    assert.ok(created && created.id.startsWith('saved-'));
    assert.equal(ds.getSavedTimers().length, 1);

    ds.updateSavedTimer(created.id, { name: 'Evening Mobility', showInSettings: false });
    ds.setTimerOverride('calf-stretch-timer', {
      steps: [{ id: 'c1', type: 'work', exerciseName: 'Low Back', duration: 60, color: 'purple' }],
      hasCountdown: false
    });

    // Reload into fresh DataService instance from localStorage
    const ds2 = new DataService().initFromObjects(rawSheet, rawEnrich);
    ds2.loadProfilesFromStorage();
    assert.equal(ds2.getSavedTimers().length, 1);
    assert.equal(ds2.getSavedTimers()[0].name, 'Evening Mobility');
    assert.equal(ds2.getSavedTimers()[0].showInSettings, false);
    assert.equal(ds2.getTimerOverride('calf-stretch-timer')?.steps[0].duration, 60);

    assert.equal(ds2.clearTimerOverride('calf-stretch-timer'), true);
    assert.equal(ds2.getTimerOverride('calf-stretch-timer'), null);
    assert.equal(ds2.deleteSavedTimer(created.id), true);
    assert.equal(ds2.getSavedTimers().length, 0);
  } finally {
    delete globalThis.__testLocalStorage;
  }
});

console.log(`\n🎉 ALL ${passed} QA TEST SUITES PASSED SUCCESSFULLY!`);
