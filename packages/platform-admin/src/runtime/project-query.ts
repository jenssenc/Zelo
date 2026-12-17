/** Keep React Query's property tracking when a platform hook adds fields.
 * Spreading the observer eagerly subscribes every consumer to fetch progress,
 * timestamps and even the render-time promise. Only read what callers use. */
export function projectQuery<Q extends object, P extends object>(query: Q, fields: P) {
  const result = { ...fields };
  for (const key of Object.keys(query)) {
    if (!Object.prototype.hasOwnProperty.call(fields, key)) {
      Object.defineProperty(result, key, {
        enumerable: true, configurable: true, get: () => query[key as keyof Q]
      });
    }
  }
  return result as Q extends unknown ? Omit<Q, keyof P> & P : never;
}
