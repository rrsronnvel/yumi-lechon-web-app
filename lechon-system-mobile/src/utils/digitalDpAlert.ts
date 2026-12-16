interface StaffDigitalDpStatus {
  latestStaffPaymentLogId?: number | null;
  latestUnverifiedStaffPaymentLogId?: number | null;
}

const sessions = new WeakMap<object, { token: string; seen: Map<string, number> }>();

// Share the cursor between observers of the same session. The server watermark
// includes remitted records so clearing the banner never rewinds the cursor.
export function claimNewStaffDigitalDp(
  queryClient: object,
  token: string | null,
  environment: string,
  status: StaffDigitalDpStatus | undefined,
): boolean {
  if (!token) {
    sessions.delete(queryClient);
    return false;
  }
  if (status?.latestStaffPaymentLogId === undefined) return false;

  let session = sessions.get(queryClient);
  if (session?.token !== token) {
    session = { token, seen: new Map() };
    sessions.set(queryClient, session);
  }

  const latest = status.latestStaffPaymentLogId ?? 0;
  const previous = session.seen.get(environment);
  session.seen.set(environment, Math.max(previous ?? 0, latest));
  return previous !== undefined && (status.latestUnverifiedStaffPaymentLogId ?? 0) > previous;
}
