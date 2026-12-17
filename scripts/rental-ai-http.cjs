'use strict';
/** 同次 AI 编译模块的 HTTP 装配预检。生产者与候选核对器复用原处理器审定，
 * 只记录实际模块和路由元数据的摘要；不启动应用、Client 或模型，不证明数据及执行就绪。 */
const { createHash } = require('node:crypto');
const rentalAiHttpPolicyFile = 'apps/rental-api/dist-ai/ai-http-policy.js';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function describeRentalAiHttpPolicy(compiled, moduleBytes) {
  const controllers = compiled?.RENTAL_AI_CONTROLLERS;
  if (!Array.isArray(controllers) || controllers.length === 0 || new Set(controllers).size !== controllers.length
    || controllers.some(controller => typeof controller !== 'function' || !controller.name)
    || typeof compiled.createRentalAiHttpPolicy !== 'function'
    || !(moduleBytes instanceof Uint8Array) || moduleBytes.byteLength === 0)
    throw Error('候选缺少同次编译的 Rental AI HTTP 清单与实际模块字节');
  const policy = compiled.createRentalAiHttpPolicy();
  if (typeof policy?.assertReviewed !== 'function' || !Array.isArray(policy.routes))
    throw Error('固定 AI HTTP 模块没有提供原处理器审定入口');
  // 使用原 Nest 元数据和审定记录；pending 保持原错误，不能靠模块存在或类型通过补成功。
  policy.assertReviewed();
  // 与 ai-app.module/ai-assembly 使用同一选择器。AI 还会继承原员工上传处理器，
  // 仅按 Controller 清单过滤会漏掉该接点，也不会发现原历史/收据选择器的装配错误。
  const selectors = {};
  for (const [key, name, methods] of [
    ['ai', 'rentalAiRouteSelector', ['isHandler', 'isRoute']],
    ['continuation', 'rentalAiDeploymentContinuationSelector', ['isRoute', 'isTaskHistoryRoute']],
    ['receipt', 'rentalAiOriginalReceiptSelector', ['isRoute']],
    ['management', 'rentalAiPlatformManagementSelector', ['isRoute']],
  ]) {
    if (typeof compiled[name] !== 'function') throw Error('固定 AI HTTP 缺少实际启动选择器：' + name);
    const selector = compiled[name](policy);
    if (methods.some(method => typeof selector?.[method] !== 'function'))
      throw Error('固定 AI HTTP 选择器没有提供原路由接点：' + name);
    selectors[key] = selector;
  }
  const routes = policy.routes.filter(route => selectors.ai.isHandler(route.controller, route.handler));
  if (controllers.some(controller => !routes.some(route => route.controller === controller)))
    throw Error('固定 AI HTTP 清单中有未登记真实处理器的 Controller');
  const names = [...new Set(routes.map(route => route.controller))].map(controller => controller.name);
  if (names.some(name => typeof name !== 'string' || !name) || new Set(names).size !== names.length)
    throw Error('固定 AI HTTP Controller 名称缺失或重复，无法核定装配记录');
  const inspections = compiled.RENTAL_AI_INSPECTION_OPERATIONS;
  if (!Array.isArray(inspections) || new Set(inspections).size !== inspections.length
    || inspections.some(operation => typeof operation !== 'string' || !operation))
    throw Error('固定 AI HTTP 缺少原检查操作的实际发布选择');
  const entries = routes.map(route => {
    if (typeof route.handler !== 'function' || typeof route.handlerName !== 'string' || !route.handlerName
      || typeof route.method !== 'string' || !route.method || typeof route.path !== 'string' || !route.path.startsWith('/')
      || !['buffered-read', 'audited-read', 'maintained-read', 'transactional-write', 'disabled-feature'].includes(route.review?.kind))
      throw Error('固定 AI HTTP 记录未对应已审定的真实处理器');
    const request = { method: route.method, url: route.path };
    const selection = { continuation: selectors.continuation.isRoute(request),
      taskHistory: selectors.continuation.isTaskHistoryRoute(request),
      originalReceipt: selectors.receipt.isRoute(request), platformManagement: selectors.management.isRoute(request) };
    if (Object.values(selection).some(value => typeof value !== 'boolean') || !selectors.ai.isRoute(request))
      throw Error('固定 AI HTTP 选择器没有命中原实际处理器');
    return { controller: route.controller.name, handler: route.handlerName, method: route.method,
      path: route.path, access: route.review.kind, ...selection };
  });
  return Object.freeze({ format: 'rental-ai-http-policy-1', module: rentalAiHttpPolicyFile,
    moduleSha256: hash(moduleBytes), controllers: Object.freeze(names), routes: entries.length,
    routesSha256: hash(JSON.stringify(entries)), inspectionOperations: Object.freeze([...inspections]) });
}

module.exports = { rentalAiHttpPolicyFile, describeRentalAiHttpPolicy };
