export async function runWithConcurrency<TInput, TResult>(
  inputs: TInput[],
  concurrency: number,
  handler: (input: TInput) => Promise<TResult>,
): Promise<Array<TResult | Error>> {
  const limit = Math.max(1, Math.min(concurrency, 10));
  const results: Array<TResult | Error> = new Array(inputs.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(limit, inputs.length) },
    async () => {
      while (true) {
        const current = nextIndex;
        nextIndex += 1;
        if (current >= inputs.length) return;
        try {
          results[current] = await handler(inputs[current]);
        } catch (error) {
          results[current] =
            error instanceof Error ? error : new Error(String(error));
        }
      }
    },
  );
  await Promise.all(workers);
  return results;
}
