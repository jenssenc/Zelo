import { CrmError } from "./contracts";

/** 同一授权谓词下，非空短页或空首页已经给出精确总数。越界空页仍须查询。 */
export async function pageTotal(
  { offset, limit }: { offset: number; limit: number },
  rowCount: number,
  readCount: () => Promise<Array<{ count: number | bigint }>>,
  errorMessage: string
): Promise<number> {
  if (rowCount < limit && (offset === 0 || rowCount > 0)) return offset + rowCount;
  const counts = await readCount();
  const count = counts[0]?.count;
  if (counts.length !== 1 || (typeof count !== "number" && typeof count !== "bigint")
    || !Number.isSafeInteger(Number(count)) || count < 0) throw new CrmError("state_conflict", errorMessage);
  return Number(count);
}
