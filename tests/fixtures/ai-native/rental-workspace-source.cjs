'use strict';
/** 同仓 Rental 的离线用例共享一个源码加载器，保留同一份 ALS、错误类和公共合同。
 * 只读当前包正式出口，不替换依赖独立发行包的历史验证，不创建 Client。 */
const path = require('node:path');
const { createControllerSourceLoader } = require('../../../scripts/controller-sources.cjs');
const loader = createControllerSourceLoader(path.resolve(__dirname, '../../..'));
function loadRental(name) {
  return loader.load(loader.resolveSource(__filename, name, true));
}
module.exports = { loadRental };
