type LineChannelRow = {
  id: unknown;
  company_id: unknown;
  status: unknown;
};

export function resolveLineSupportChannel(
  rows: readonly LineChannelRow[]
): { channelId: number; companyId: number } | null {
  if (rows.length !== 1 || rows[0].status !== "active") return null;

  const channelId = Number(rows[0].id);
  const companyId = Number(rows[0].company_id);
  if (
    !Number.isSafeInteger(channelId) ||
    channelId <= 0 ||
    !Number.isSafeInteger(companyId) ||
    companyId <= 0
  ) {
    return null;
  }

  return { channelId, companyId };
}
