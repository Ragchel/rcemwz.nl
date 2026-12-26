const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { initPlotter } = require('../src/orbit-plotter');

/* Just enough of the DOM to load an export and read back what the page shows. */
class FakeElement {
    constructor() {
        Object.assign(this, { children: [], listeners: {}, style: {}, currentValue: '', html: '' });
    }

    get value() { return this.currentValue; }
    set value(value) { this.currentValue = String(value); }
    get options() { return this.children; }
    get innerHTML() { return this.html; }
    set innerHTML(html) { this.html = html; this.children = []; }

    appendChild(child) { child.parent = this; this.children.push(child); }
    remove() { this.parent.children = this.parent.children.filter((child) => child !== this); }
    querySelector(selector) {
        const value = selector.match(/^option\[value="(.*)"\]$/)?.[1];
        return this.children.find((child) => child.value === value) ?? null;
    }
    setAttribute() {}
    addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
}

/** Starts the plotter on the ids and default values of the real page, then loads `save`. */
async function openExport(save) {
    const page = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
    const elements = new Map();
    for (const [tag] of page.matchAll(/<\w+[^>]*\bid="[^"]+"[^>]*>/g)) {
        const element = new FakeElement();
        element.value = tag.match(/\bvalue="([^"]*)"/)?.[1] ?? '';
        element.checked = /\schecked\b/.test(tag);
        elements.set(tag.match(/\bid="([^"]+)"/)[1], element);
    }
    global.document = {
        getElementById: (id) => elements.get(id) ?? null,
        createElement: () => new FakeElement(),
        createElementNS: () => new FakeElement(),
        querySelectorAll: () => [],
    };

    initPlotter();
    const file = { name: 'tool_export.json', arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(save)).buffer };
    elements.get('fileInput').listeners.change[0]({ target: { files: [file] } });
    await new Promise(setImmediate);
    assert.equal(elements.get('loadStatus').textContent, 'Loaded tool_export.json.');
    return (id) => elements.get(id);
}

const workshopRow = (stats) => Array.from({ length: 17 }, (_, index) => stats[index] ?? 0);
const armorModule = (guid, infoIndex, effects = []) => ({
    guid, infoIndex, level: 100, currentRarity: 6, effects, effectLocked: effects.map(() => false),
});

/* Made-up export: two workshop presets, with the second one in use. */
function makeExport(changes = {}) {
    return {
        researchLevel: Array(240).fill(0),
        workshopPresetName: ['Farm', 'Tournament'],
        presetUpgradeWorkshopLevel: [...workshopRow({ 4: 10 }), ...workshopRow({ 4: 60 })],
        presetUpgradeWorkshopDefenseLevel: [...workshopRow({ 9: 1 }), ...workshopRow({ 9: 3 })],
        currentWorkshopPreset: 1,
        presetName: ['Cards'],
        currentPreset: 0,
        modulePresets: [{ presetName: 'Modules', primaryModuleGuids: [], assistModuleGuids: [] }],
        currentModulePreset: 0,
        globalPresets: [
            { presetName: 'Farm', workshopIndex: 0, cardsIndex: 0, modulesIndex: 0 },
            { presetName: 'Tournament', workshopIndex: 1, cardsIndex: 0, modulesIndex: 0 },
        ],
        moduleEquipped: [],
        assistModuleSlots: [],
        inventory: [],
        ...changes,
    };
}

test('the preset in use fills in the workshop levels', async () => {
    const $ = await openExport(makeExport());

    assert.equal($('presetSelect').value, '1');
    assert.equal($('wsLevel').value, '60');
    assert.equal($('wsOrbLevel').value, '3');
});

test('workshop, module and vault orbs add up', async () => {
    const $ = await openExport(makeExport({
        moduleEquipped: [null, armorModule('armor', 50, [120])],
        vault: { upgradesLevel: { 280: 1 } },
    }));

    assert.equal($('primaryArmorOrbs').checked, true);
    assert.equal($('vaultOrbNode').checked, true);
    assert.equal($('wsOrbTotal').textContent, '6 orbs');
});

test('the live setup wins over the renamed global presets', async () => {
    const $ = await openExport(makeExport({
        globalPresets: [
            { presetName: 'Farm', workshopIndex: 0, cardsIndex: 0, modulesIndex: 0 },
            { presetName: 'Preset 2', workshopIndex: 1, cardsIndex: 0, modulesIndex: 0 },
        ],
    }));

    assert.equal($('presetSelect').value, 'custom');
    assert.equal($('wsLevel').value, '60');
});

test('text from the export never becomes HTML', async () => {
    const guid = '"><img src=x onerror=alert(1)>';
    const $ = await openExport(makeExport({ moduleEquipped: [null, armorModule(guid, 50)] }));

    assert.equal($('modulePrimarySelect').options[0].value, guid);
    for (const id of ['modulePrimarySelect', 'moduleAssistSelect', 'modDetailPrimary', 'modDetailAssist']) {
        assert.doesNotMatch($(id).innerHTML, /<img/);
    }
});

test('assist modules count at the efficiency in the export', async () => {
    const researchLevel = Array(240).fill(0);
    researchLevel[231] = 9;
    const $ = await openExport(makeExport({
        researchLevel,
        assistModuleSlots: [{ type: 1, unlocked: true, substatEfficiencyLevel: 40, equippedModule: armorModule('assist', 50, [120, 143]) }],
    }));

    assert.equal($('assistArmorOrbsEff').value, '50');
    assert.equal($('wsOrbTotal').textContent, '4 orbs');
    assert.equal($('modMineRadius').value, '0.50');
});
