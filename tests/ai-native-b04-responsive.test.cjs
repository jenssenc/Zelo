'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), { readArchivedFeature } = require('./fixtures/ai-native/b04-render.cjs');
const css = readArchivedFeature('responsive.css');
test('responsive layer has narrow layout, visible focus and reduced-motion rules', () => { assert.ok(css.includes('@media (max-width: 720px)')); assert.ok(css.includes(':focus-visible')); assert.ok(css.includes('prefers-reduced-motion')); assert.ok(css.includes('aria-live')); });
test('responsive panel stays feature-local and does not register a route', () => { const source = readArchivedFeature('ResponsiveAiPanel.tsx'); assert.ok(source.includes('ai-native-panel')); assert.equal(source.includes('fetch('), false); assert.equal(source.includes('localStorage'), false); });
