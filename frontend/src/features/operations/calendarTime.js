export function partsInZone(value, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(value instanceof Date ? value : new Date(value));
  return Object.fromEntries(
    parts
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value: part }) => [type, Number(part)]),
  );
}

export function dateKeyInZone(value, timeZone) {
  const parts = partsInZone(value, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function zonedDateTimeToInstant(
  { year, month, day, hour = 0, minute = 0, second = 0 },
  timeZone,
) {
  const wanted = Date.UTC(year, month - 1, day, hour, minute, second);
  let candidate = new Date(wanted);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const actual = partsInZone(candidate, timeZone);
    const represented = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const difference = wanted - represented;
    if (!difference) break;
    candidate = new Date(candidate.getTime() + difference);
  }
  return candidate;
}

export function dateFromKeyInZone(key, timeZone) {
  const [year, month, day] = key.split('-').map(Number);
  return zonedDateTimeToInstant({ year, month, day }, timeZone);
}

export function addCalendarDays(value, amount, timeZone) {
  const [year, month, day] = dateKeyInZone(value, timeZone)
    .split('-')
    .map(Number);
  const normalized = new Date(Date.UTC(year, month - 1, day + amount));
  return dateFromKeyInZone(
    `${normalized.getUTCFullYear()}-${String(normalized.getUTCMonth() + 1).padStart(2, '0')}-${String(normalized.getUTCDate()).padStart(2, '0')}`,
    timeZone,
  );
}

export function startOfDayInZone(value, timeZone) {
  return dateFromKeyInZone(dateKeyInZone(value, timeZone), timeZone);
}

export function weekdayInZone(value, timeZone) {
  const key = dateKeyInZone(value, timeZone);
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function minutesInZone(value, timeZone) {
  const parts = partsInZone(value, timeZone);
  return parts.hour * 60 + parts.minute;
}

export function localInputInZone(value, timeZone) {
  const parts = partsInZone(value, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

export function formatInZone(value, options, timeZone) {
  return new Intl.DateTimeFormat(undefined, {
    ...options,
    timeZone,
  }).format(value instanceof Date ? value : new Date(value));
}
