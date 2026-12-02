export function isFollowSourceActive(sourceId, sources) {
  if (!Array.isArray(sources) || !sources.length) return true;
  const entry = sources.find((source) => source?.id === sourceId);
  if (!entry) return true;
  return entry.enabled !== false;
}
