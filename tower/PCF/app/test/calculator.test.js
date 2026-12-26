const assert = require('node:assert/strict');
const test = require('node:test');

const {
    computeEffectiveChronoField,
    computeLoadoutSubstats,
    cumulativeCost,
    levelValue,
} = require('../src/chrono-field-math');
const { extractSaveData } = require('../src/extract-save-data');
const { findCheapestInvestment, findCheapestPlan } = require('../src/planner');
const { decodeSaveFile } = require('../../../shared/decode-save-file');

const decodeText = (text) => decodeSaveFile(new TextEncoder().encode(text).buffer);

test('stone table lookups clamp levels and precompute cumulative costs', () => {
    assert.equal(levelValue('Duration', 0), 5);
    assert.equal(levelValue('Duration', 999), 40);
    assert.equal(cumulativeCost('Duration', 2), 19);
    assert.equal(cumulativeCost('Duration', -1), 0);
});

test('loadout substats accept both module arrays and indexed maps', () => {
    const modules = [{
        key: 'core-1',
        slots: [{
            slot: 1,
            unlocked: true,
            isChronoField: true,
            label: 'Chrono Field - Duration',
            displayValue: '+10s',
        }],
    }];
    const expected = { duration: 10, cooldown: 0, speedReduction: 0 };

    assert.deepEqual(computeLoadoutSubstats(modules, 'core-1', null, 0), expected);
    assert.deepEqual(computeLoadoutSubstats(new Map([['core-1', modules[0]]]), 'core-1', null, 0), expected);
});

test('effective stats report permanent uptime and its margin', () => {
    const result = computeEffectiveChronoField({
        levels: { duration: 35, cooldown: 12, speed: 11 },
        substats: { duration: 0, cooldown: 0, speedReduction: 0 },
        durationLabMaxed: true,
        runPerkActive: false,
        battleConditionActive: false,
    });

    assert.equal(result.permanent, true);
    assert.equal(result.marginSeconds, 10);
    assert.equal(result.speedReductionEff, 75);
});

test('planner returns a zero-cost plan when current levels meet the target', () => {
    const plan = findCheapestInvestment(
        { duration: 35, cooldown: 12, speed: 11 },
        [{
            substats: { duration: 0, cooldown: 0, speedReduction: 0 },
            durationLabMaxed: true,
            runPerkActive: false,
            battleConditionActive: false,
        }],
        75,
    );

    assert.equal(plan.additionalCost, 0);
});

test('save extraction reads the two required lab levels and Chrono Field levels directly', () => {
    const researchLevel = Array(234).fill(0);
    researchLevel[53] = 30;
    researchLevel[233] = 12;
    const ultimateWeaponLevel = Array(27).fill(0);
    ultimateWeaponLevel.splice(9, 3, 20, 8, 10);

    const data = extractSaveData({
        researchLevel,
        ultimateWeaponLevel,
        moduleEquipped: [],
        assistModuleSlots: [{}, {}, {}, { substatEfficiencyLevel: 7 }],
        inventory: [],
    });

    assert.deepEqual(data.levels, { duration: 20, speed: 8, cooldown: 10 });
    assert.equal(data.durationLabMaxed, true);
    assert.equal(data.assistCoreEfficiency, 0.2);
});

test('missing save arrays keep safe defaults and produce warnings', () => {
    const data = extractSaveData({});

    assert.deepEqual(data.levels, { duration: 0, speed: 0, cooldown: 0 });
    assert.equal(data.durationLabMaxed, false);
    assert.ok(data.warnings.some((warning) => warning.includes('stone levels')));
    assert.ok(data.warnings.some((warning) => warning.includes('Duration lab')));
});

test('save decoder normalizes the official JSON export', () => {
    const root = decodeText('\ufeff {"VersionNumber":1,"ResearchLevel":[1,2],"ModuleInventory":[{"Id":3}],"Extra":null}');

    assert.deepEqual(root, { versionNumber: 1, researchLevel: [1, 2], inventory: [{ id: 3 }], extra: null });
});

test('save decoder rejects files that are not a usable export', () => {
    assert.throws(() => decodeText(''), /External Tools Export/);
    assert.throws(() => decodeText('TDS1binary'), /External Tools Export/);
    assert.throws(() => decodeText('{"ResearchLevel":'), SyntaxError);
    assert.throws(() => decodeText('[]'), /does not contain The Tower save data/);
    assert.throws(() => decodeText('{"Other":1}'), /does not contain The Tower save data/);
    assert.throws(() => decodeText('{"ResearchLevel":[1,"2"]}'), /save fields: researchLevel/);
    assert.throws(() => decodeText('{"ResearchLevel":[1e999]}'), /save fields: researchLevel/);
    assert.throws(() => decodeText('{"Inventory":null}'), /save fields: inventory/);
    assert.throws(() => decodeText('{"Inventory":[],"VersionNumber":"1"}'), /save fields: versionNumber/);
    assert.throws(() => decodeText('{"Inventory":[],"__proto__":{}}'), /Unsafe JSON save key/);
    assert.throws(() => decodeText('{"Inventory":[],"ModuleInventory":[]}'), /Conflicting JSON save fields/);
    assert.throws(() => decodeText(`{"Inventory":${'['.repeat(101)}${']'.repeat(101)}}`), /nesting exceeds/);
});

function planFor(slots, eligibleSlotNumbers, target) {
    return findCheapestPlan({
        currentLevels: { duration: 35, cooldown: 12, speed: 11 },
        coreModules: [{ key: 'core', slots }],
        assistEfficiencyStoneLevel: 0,
        assistEfficiencyLabLevel: 0,
        loadouts: [{ primaryKey: 'core', assistKey: 'none', durationLabMaxed: true, runPerkActive: false, battleConditionActive: false }],
        eligibleSlots: eligibleSlotNumbers.map((slotNumber) => ({ moduleKey: 'core', slotNumber })),
        fixedOverrides: new Map(),
        target,
    });
}

const speedSlot = (slot) => ({ slot, unlocked: true, isChronoField: true, label: 'Chrono Field - Speed Reduction', displayValue: '+3%' });
const junkSlot = (slot) => ({ slot, unlocked: true, isChronoField: false, label: 'Health', displayValue: '+1x' });

test('planner may reroll a slot into a better version of the stat it already has', () => {
    const plan = planFor([speedSlot(1)], [1], 80);

    assert.equal(plan.additionalCost, 0);
    assert.deepEqual(plan.assignment.map((item) => [item.slotNumber, item.stat]), [[1, 'speedReduction']]);
});

test('planner never leaves the same stat on a module twice', () => {
    // Slot 1 stays: slot 2 may not become a second Speed Reduction.
    assert.equal(planFor([speedSlot(1), junkSlot(2)], [2], 80)?.assignment.length ?? 0, 0);

    // Six changeable slots take the greedy path, which drops picks it does not need.
    const slots = [speedSlot(1), ...[2, 3, 4, 5, 6].map(junkSlot)];
    const plan = planFor(slots, [1, 2, 3, 4, 5, 6], 80);
    const replaced = new Set(plan.assignment.map((item) => item.slotNumber));
    const speedCount = plan.assignment.filter((item) => item.stat === 'speedReduction').length + (replaced.has(1) ? 0 : 1);
    assert.equal(speedCount, 1);
});

test('core modules carry their own id, so slot marks follow the module', () => {
    const module = (guid) => ({ guid, infoIndex: 31, level: 100, currentRarity: 6, effects: [200], effectLocked: [true] });
    const { coreModules } = extractSaveData({
        moduleEquipped: [null, null, null, module('worn')],
        inventory: [module('spare')],
    });

    assert.deepEqual(coreModules.map((item) => item.guid), ['worn', 'spare']);
});
