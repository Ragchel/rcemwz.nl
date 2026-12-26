/*
 * Reads the game's official External Tools Export (JSON) for both tower tools.
 *
 * Adapted from thetowersdk@0.13.0's `save-decoder` (MIT, see its LICENSE), which
 * pulls in all of zod (~400-560KB bundled) for the few checks below. Compare
 * with `dist/save/access/json.js` when upgrading the SDK in case the export changes.
 */
const EXPORT_REQUIRED_MESSAGE = 'Only the official in-game External Tools Export is supported. First tap your Player ID five times to create your first export and reveal the export controls. Then open Settings > Toggles > External Tools Export and choose Manual Export, then upload the exported JSON file. Attempting to bypass save-file encryption violates The Tower Terms of Service.';
const UNSAFE_KEYS = ['__proto__', 'prototype', 'constructor'];

const isNumberList = (value) => Array.isArray(value) && value.every((item) => Number.isFinite(item));
const isCollection = (value) => value !== null && typeof value === 'object';

const SAVE_FIELDS = {
    researchLevel: isNumberList,
    upgradeWorkshopLevel: isNumberList,
    battleHistory: isCollection,
    inventory: isCollection,
};

// The export capitalises field names; the tools expect them to start lowercase.
function normalize(value, depth = 0) {
    if (depth > 100) throw new Error('JSON save nesting exceeds 100 levels');
    if (Array.isArray(value)) return value.map((item) => normalize(item, depth + 1));
    if (!isCollection(value)) return value;

    const result = {};
    for (const [key, item] of Object.entries(value)) {
        const camel = key.charAt(0).toLowerCase() + key.slice(1);
        const name = depth === 0 && camel === 'moduleInventory' ? 'inventory' : camel;
        if (UNSAFE_KEYS.includes(name)) throw new Error(`Unsafe JSON save key: ${key}`);
        if (Object.hasOwn(result, name)) throw new Error(`Conflicting JSON save fields: ${name}`);
        result[name] = normalize(item, depth + 1);
    }
    return result;
}

function decodeSaveFile(buffer) {
    const bytes = new Uint8Array(buffer);
    // First byte after any BOM or whitespace: anything but { or [ is not JSON, such as a raw save file.
    const first = bytes.find((byte) => ![0xef, 0xbb, 0xbf, 9, 10, 13, 32].includes(byte));
    if (first !== 0x7b && first !== 0x5b) throw new Error(EXPORT_REQUIRED_MESSAGE);

    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const root = Array.isArray(parsed) ? {} : normalize(parsed);
    const present = Object.keys(SAVE_FIELDS).filter((name) => name in root);
    if (present.length === 0) throw new Error('JSON does not contain The Tower save data');

    const invalid = present.filter((name) => !SAVE_FIELDS[name](root[name]));
    if ('versionNumber' in root && !Number.isFinite(root.versionNumber)) invalid.push('versionNumber');
    if (invalid.length) throw new Error(`Unexpected data in save fields: ${invalid.join(', ')}`);
    return root;
}

module.exports = { decodeSaveFile };
