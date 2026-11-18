import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../UI/assets/css/styles.css', import.meta.url), 'utf8');

test('file list has a bottom shadow', () => {
    const rule = css.slice(css.indexOf('.file-list::after'));
    assert.ok(rule.includes('position: sticky'));
    assert.ok(rule.includes('bottom: 0'));
    assert.ok(rule.includes('linear-gradient'));
    assert.ok(rule.includes('pointer-events: none'));
});
