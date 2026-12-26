const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" });

/**
 * A deadline for an email. We don't know where the person is, so this names the time zone.
 * The seconds are left off, never rounded up, so someone who acts by this time is always in time.
 */
export function utcTime(deadline: Date): string {
  return `${DAY.format(deadline)} at ${TIME.format(deadline)} UTC (Coordinated Universal Time)`;
}
