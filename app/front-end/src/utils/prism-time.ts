const dateOptions = { year: 'numeric', month: 'short', day: 'numeric', timeZoneName: 'short' } as const;
const clockOptions = { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' } as const;
const timestampOptions = { ...dateOptions, ...clockOptions, fractionalSecondDigits: 3 } as const;
const clock = new Intl.DateTimeFormat(undefined, clockOptions);
const timestamp = new Intl.DateTimeFormat(undefined, { ...dateOptions, ...clockOptions });
const preciseTimestamp = new Intl.DateTimeFormat(undefined, timestampOptions);
export const prismDateAndZone = new Intl.DateTimeFormat(undefined, dateOptions);

export function formatPrismTime(ms: number) {
  return clock.format(Math.round(ms));
}

export function formatAnchorTimestamp(date: Date) {
  return (date.getMilliseconds() ? preciseTimestamp : timestamp).format(date);
}
