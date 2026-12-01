const instanceOptionWriteQueues = new Map<string, Promise<void>>();

export function serializeInstanceMcOptionsWrite<T>(
  instanceId: string,
  write: () => Promise<T>
): Promise<T> {
  const previous = instanceOptionWriteQueues.get(instanceId) ?? Promise.resolve();
  const result = previous.then(write, write);
  const queued = result.then(
    () => undefined,
    () => undefined
  );
  instanceOptionWriteQueues.set(instanceId, queued);
  void queued.then(() => {
    if (instanceOptionWriteQueues.get(instanceId) === queued) {
      instanceOptionWriteQueues.delete(instanceId);
    }
  });
  return result;
}
