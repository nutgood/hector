export interface IcalTime {
  value: string;
  allDay: boolean;
  tzid?: string;
  iso?: string;
}

export interface IcalEvent {
  uid?: string;
  title: string;
  start?: IcalTime;
  end?: IcalTime;
  location?: string;
  description?: string;
  recurrence?: string;
}

interface Property {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  return text
    .replace(/\r?\n[ \t]/g, '')
    .split(/\r?\n/)
    .filter((line) => line !== '');
}

function valueStart(line: string): number {
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') quoted = !quoted;
    else if (char === ':' && !quoted) return index;
  }
  return -1;
}

function parseProperty(line: string): Property | null {
  const colon = valueStart(line);
  if (colon === -1) return null;
  const [name = '', ...rawParams] = line.slice(0, colon).split(';');
  const params: Record<string, string> = {};
  for (const param of rawParams) {
    const equals = param.indexOf('=');
    if (equals === -1) continue;
    params[param.slice(0, equals).toUpperCase()] = param.slice(equals + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

export function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_whole, char: string) => (char === 'n' || char === 'N' ? '\n' : char));
}

export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

const DATE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;

export function parseTime(property: Property): IcalTime {
  const { value, params } = property;
  const date = DATE.exec(value);
  if (date !== null) return { value, allDay: true, iso: `${date[1]}-${date[2]}-${date[3]}` };
  const time = DATE_TIME.exec(value);
  const tzid = params.TZID;
  const result: IcalTime = { value, allDay: false };
  if (tzid !== undefined) result.tzid = tzid;
  if (time !== null) {
    const [, year, month, day, hour, minute, second, utc] = time;
    result.iso = `${year}-${month}-${day}T${hour}:${minute}:${second}${utc === 'Z' ? 'Z' : ''}`;
  }
  return result;
}

function eventFrom(properties: Property[]): IcalEvent {
  const event: IcalEvent = { title: '' };
  for (const property of properties) {
    if (property.name === 'UID') event.uid = property.value;
    else if (property.name === 'SUMMARY') event.title = unescapeText(property.value);
    else if (property.name === 'DTSTART') event.start = parseTime(property);
    else if (property.name === 'DTEND') event.end = parseTime(property);
    else if (property.name === 'LOCATION') event.location = unescapeText(property.value);
    else if (property.name === 'DESCRIPTION') event.description = unescapeText(property.value);
    else if (property.name === 'RRULE') event.recurrence = property.value;
  }
  return event;
}

export function parseEvents(text: string): IcalEvent[] {
  const events: IcalEvent[] = [];
  let current: Property[] | null = null;
  let nested = 0;
  for (const line of unfold(text)) {
    const property = parseProperty(line);
    if (property === null) continue;
    if (property.name === 'BEGIN') {
      if (current === null && property.value.toUpperCase() === 'VEVENT') current = [];
      else if (current !== null) nested += 1;
    } else if (property.name === 'END') {
      if (current !== null && nested > 0) nested -= 1;
      else if (current !== null && property.value.toUpperCase() === 'VEVENT') {
        events.push(eventFrom(current));
        current = null;
      }
    } else if (current !== null && nested === 0) {
      current.push(property);
    }
  }
  return events;
}

function fold(line: string): string {
  const parts: string[] = [];
  for (let index = 0; index < line.length; index += 73) parts.push(line.slice(index, index + 73));
  return parts.join('\r\n ');
}

export function utcStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function timeProperty(name: string, input: string): string {
  if (ISO_DATE.test(input)) return `${name};VALUE=DATE:${input.replace(/-/g, '')}`;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) throw new Error(`${name === 'DTSTART' ? 'start' : 'end'} is not an ISO date`);
  return `${name}:${utcStamp(date)}`;
}

export interface NewEvent {
  uid: string;
  title: string;
  start: string;
  end: string;
  location?: string | undefined;
  description?: string | undefined;
  now: Date;
}

export function buildEvent(event: NewEvent): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Hector//fastmail-calendar//EN',
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `DTSTAMP:${utcStamp(event.now)}`,
    timeProperty('DTSTART', event.start),
    timeProperty('DTEND', event.end),
    `SUMMARY:${escapeText(event.title)}`,
  ];
  if (event.location !== undefined) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.description !== undefined) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
