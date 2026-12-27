/**
 * Run tasks with a bounded number in flight.
 *
 * The reminder job sends over a thousand emails in one invocation the week
 * before Election Day. Sequentially that is ~250ms of network per message,
 * which overruns the serverless execution limit; unbounded it would hammer the
 * provider and exhaust the database pool. Ten at a time turns a four-minute run
 * into about thirty seconds.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0

  async function run(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await worker(items[index], index)
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return results
}
