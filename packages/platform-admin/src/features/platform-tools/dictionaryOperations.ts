/** 仅保留当前标签、企业及成员的未决定位；内容相同或暂未找到均不能证明上次写入是否成功。 */
export type DictionaryOperation = { code: string; operationId: string };

export function dictionaryOperations(tenantId: string, userId: string) {
  const key = `zelo.dictionary.pending:${JSON.stringify([tenantId, userId])}`;
  function read(): DictionaryOperation[] {
    const entries: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(entries) || entries.some(entry => !entry || typeof entry.code !== "string" || !entry.code
      || typeof entry.operationId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(entry.operationId)))
      throw new Error("Invalid dictionary operation reference");
    return entries;
  }
  return {
    read,
    begin(code: string) {
      const entries = read();
      if (entries.some(entry => entry.code === code)) throw new Error("Pending dictionary operation");
      const operation = { code, operationId: crypto.randomUUID() };
      sessionStorage.setItem(key, JSON.stringify([...entries, operation]));
      return operation;
    },
    finish({ code, operationId }: DictionaryOperation) {
      const entries = read().filter(entry => entry.code !== code || entry.operationId !== operationId);
      if (entries.length) sessionStorage.setItem(key, JSON.stringify(entries));
      else sessionStorage.removeItem(key);
      return entries;
    }
  };
}
