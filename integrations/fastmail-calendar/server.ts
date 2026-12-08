import { createCaldavClient } from './caldav';
import { egressFetch } from './hector-egress';
import { serveTools } from './hector-mcp';

const CALDAV_BASE = 'https://caldav.fastmail.com';
const SECRET = 'fastmail-app-password';

const caldav = createCaldavClient(CALDAV_BASE, egressFetch, `Basic {{basic:${SECRET}}}`);

function text(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${key} is required`);
  return value;
}

function optionalText(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

const string = { type: 'string' };
const isoDate = { type: 'string', description: 'ISO date (2026-12-24) or date-time (2026-12-24T09:00:00Z)' };

await serveTools({ name: 'fastmail-calendar', version: '1.0.0' }, [
  {
    name: 'calendars_list',
    description: 'List the Fastmail calendars with their name and calendarUrl.',
    inputSchema: { type: 'object', properties: {} },
    async call() {
      return JSON.stringify({ calendars: await caldav.listCalendars() }, null, 2);
    },
  },
  {
    name: 'events_list',
    description: 'List events between from and to, in one calendar (calendarUrl from calendars_list) or all of them.',
    inputSchema: {
      type: 'object',
      properties: { calendarUrl: string, from: isoDate, to: isoDate },
      required: ['from', 'to'],
    },
    async call(input) {
      const events = await caldav.listEvents({
        calendarUrl: optionalText(input, 'calendarUrl'),
        from: text(input, 'from'),
        to: text(input, 'to'),
      });
      return JSON.stringify({ events }, null, 2);
    },
  },
  {
    name: 'event_create',
    description: 'Create an event. Dates without a time make an all-day event; the end date is exclusive.',
    inputSchema: {
      type: 'object',
      properties: {
        calendarUrl: string,
        title: string,
        start: isoDate,
        end: isoDate,
        location: string,
        description: string,
      },
      required: ['calendarUrl', 'title', 'start', 'end'],
    },
    async call(input) {
      const created = await caldav.createEvent({
        calendarUrl: text(input, 'calendarUrl'),
        title: text(input, 'title'),
        start: text(input, 'start'),
        end: text(input, 'end'),
        location: optionalText(input, 'location'),
        description: optionalText(input, 'description'),
        now: new Date(),
        uid: crypto.randomUUID(),
      });
      return JSON.stringify({ created }, null, 2);
    },
  },
]);
