const assert = require('node:assert/strict');
const test = require('node:test');
const { initPlotter } = require('../src/orbit-plotter');

test('workshop range caps at 79 and overrides mid-battle buys at the cap', t => {
  function element() {
    return {
      value: '0', checked: false, style: {}, children: [],
      set innerHTML(html) { this.html = html; this.children = []; },
      appendChild(child) { this.children.push(child); },
      addEventListener(type, handler) { this[type] = handler; },
      setAttribute() {}, querySelector() { return null; }
    };
  }
  const fields = {};
  const field = id => fields[id] ??= element();
  global.document = {
    getElementById: field, createElement: element, createElementNS: element,
    querySelectorAll: () => [field('wsLevel')]
  };
  t.after(() => { delete global.document; });
  initPlotter();
  function range() {
    return field('readoutGrid').children.find(item => item.html.includes('Attack range')).html;
  }
  assert.match(range(), />30\.0m</);
  const level = field('wsLevel');
  level.value = '78';
  level.input();
  assert.match(range(), />69\.0m</);
  assert.equal(field('midBattleWrap').style.display, '');
  field('midBattle').checked = true;
  for (const value of ['79', '100']) {
    level.value = value;
    level.input();
    assert.match(range(), />69\.5m</);
    assert.equal(field('midBattle').checked, false);
    assert.equal(field('midBattleWrap').style.display, 'none');
  }
});
