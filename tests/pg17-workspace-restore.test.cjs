'use strict';
const test = require('node:test');
const verifyRestore = require('./helpers/pg17-workspace-restore.cjs');

test('零 Core、Rental 及三 Core 的 PG17 新装、增量和独占恢复', () => verifyRestore());
