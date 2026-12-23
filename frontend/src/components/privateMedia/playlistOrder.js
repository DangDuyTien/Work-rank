/** Swap visible neighbours by identity, leaving filtered-out rows at their original positions. */
export function reorderedItemIds(items, firstId, secondId) {
  if (firstId == null || secondId == null || firstId === secondId) return null;
  const ids = items.map((item) => item.id);
  const from = ids.indexOf(firstId);
  const to = ids.indexOf(secondId);
  if (from < 0 || to < 0) return null;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids;
}
