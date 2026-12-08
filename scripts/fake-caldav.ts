export interface FakeCaldavOptions {
  username: string;
  password: string;
  port?: number;
  hostname?: string;
}

export interface FakeCaldav {
  origin: string;
  requests: { method: string; path: string }[];
  stored(calendar: string): string[];
  stop(): Promise<void>;
}

interface Calendar {
  name: string;
  events: Map<string, string>;
}

export const SEEDED_EVENTS = {
  standup: 'Smoke standup',
  dinner: 'Family dinner',
  holiday: 'Day off',
};

function seedCalendars(): Map<string, Calendar> {
  const event = (uid: string, lines: string[]) =>
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//fake//EN',
      'BEGIN:VEVENT',
      `UID:${uid}`,
      ...lines,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n');
  const personal = new Map([
    [
      'standup.ics',
      event('standup', [
        'DTSTART:20261210T090000Z',
        'DTEND:20261210T093000Z',
        `SUMMARY:${SEEDED_EVENTS.standup}`,
        'LOCATION:Kitchen\\, upstairs',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'DESCRIPTION:alarm text',
        'TRIGGER:-PT10M',
        'END:VALARM',
      ]),
    ],
    [
      'dinner.ics',
      event('dinner', [
        'DTSTART;TZID=Europe/Paris:20261211T190000',
        'DTEND;TZID=Europe/Paris:20261211T210000',
        `SUMMARY:${SEEDED_EVENTS.dinner}`,
        'DESCRIPTION:Bring the long\\n',
        ' table',
      ]),
    ],
  ]);
  const holidays = new Map([
    [
      'off.ics',
      event('off', ['DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261225', `SUMMARY:${SEEDED_EVENTS.holiday}`]),
    ],
  ]);
  return new Map([
    ['personal', { name: 'Personal', events: personal }],
    ['holidays', { name: 'Holidays & Days off', events: holidays }],
  ]);
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function multistatus(responses: string[]): Response {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">' +
    responses.join('') +
    '</d:multistatus>';
  return new Response(body, { status: 207, headers: { 'content-type': 'application/xml; charset=utf-8' } });
}

function response(href: string, prop: string, missing = ''): string {
  const notFound =
    missing === ''
      ? ''
      : `<d:propstat><d:prop>${missing}</d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>`;
  return `<d:response><d:href>${escapeXml(href)}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>${notFound}</d:response>`;
}

function stamp(value: string): number {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(value);
  if (match === null) return Number.NaN;
  const [, year, month, day, hour = '00', minute = '00', second = '00'] = match;
  return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
}

function eventTime(ics: string, name: string): number {
  const match = new RegExp(`^${name}[^:\\r\\n]*:(\\S+)`, 'm').exec(ics);
  return match?.[1] === undefined ? Number.NaN : stamp(match[1]);
}

function inRange(ics: string, body: string): boolean {
  const range = /time-range[^>]*start="(\w+)"[^>]*end="(\w+)"/.exec(body);
  if (range?.[1] === undefined || range[2] === undefined) return true;
  const start = eventTime(ics, 'DTSTART');
  const end = eventTime(ics, 'DTEND');
  return start < stamp(range[2]) && (Number.isNaN(end) ? start : end) > stamp(range[1]);
}

export function startFakeCaldav(opts: FakeCaldavOptions): FakeCaldav {
  const calendars = seedCalendars();
  const requests: FakeCaldav['requests'] = [];
  const expected = `Basic ${Buffer.from(`${opts.username}:${opts.password}`).toString('base64')}`;
  const principal = `/dav/principals/user/${opts.username}/`;
  const home = `/dav/calendars/user/${opts.username}/`;

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = decodeURIComponent(url.pathname);
    const body = await req.text();
    requests.push({ method: req.method, path });
    if (req.method === 'GET' && path === '/healthz') return Response.json({ ok: true });
    if (req.headers.get('authorization') !== expected) {
      return new Response('unauthorized', { status: 401, headers: { 'www-authenticate': 'Basic realm="fake"' } });
    }
    if (req.method === 'PROPFIND' && path === '/.well-known/caldav') {
      return new Response(null, { status: 301, headers: { location: '/dav/' } });
    }
    if (req.method === 'PROPFIND' && path === '/dav/') {
      return multistatus([
        response(
          '/dav/',
          `<d:current-user-principal><d:href>${escapeXml(principal)}</d:href></d:current-user-principal>`,
        ),
      ]);
    }
    if (req.method === 'PROPFIND' && path === principal) {
      return multistatus([
        response(
          principal,
          `<cal:calendar-home-set><d:href>${escapeXml(home)}</d:href></cal:calendar-home-set>`,
          '<d:displayname/>',
        ),
      ]);
    }
    if (req.method === 'PROPFIND' && path === home) {
      const collections = [...calendars].map(([id, calendar]) =>
        response(
          `${home}${id}/`,
          `<d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>${escapeXml(calendar.name)}</d:displayname>`,
        ),
      );
      return multistatus([
        response(home, '<d:resourcetype><d:collection/></d:resourcetype>', '<d:displayname/>'),
        ...collections,
        response(`${home}inbox/`, '<d:resourcetype><d:collection/><cal:schedule-inbox/></d:resourcetype>'),
      ]);
    }
    const [calendarId, file, ...rest] = path.startsWith(home) ? path.slice(home.length).split('/') : [];
    const calendar = calendarId === undefined ? undefined : calendars.get(calendarId);
    if (calendar === undefined || rest.length > 0) return new Response('not found', { status: 404 });
    if (req.method === 'REPORT' && file === '') {
      const matching = [...calendar.events].filter(([, ics]) => inRange(ics, body));
      return multistatus(
        matching.map(([name, ics]) =>
          response(
            `${home}${calendarId}/${name}`,
            `<d:getetag>"${name}"</d:getetag><cal:calendar-data>${escapeXml(ics)}</cal:calendar-data>`,
          ),
        ),
      );
    }
    if (req.method === 'PUT' && file !== undefined && file.endsWith('.ics')) {
      if (req.headers.get('if-none-match') === '*' && calendar.events.has(file)) {
        return new Response('exists', { status: 412 });
      }
      if (!body.includes('BEGIN:VEVENT')) return new Response('not a calendar object', { status: 415 });
      calendar.events.set(file, body);
      return new Response(null, { status: 201 });
    }
    return new Response('not found', { status: 404 });
  }

  const server = Bun.serve({ hostname: opts.hostname ?? '127.0.0.1', port: opts.port ?? 0, fetch: handle });
  return {
    origin: `http://${opts.hostname ?? '127.0.0.1'}:${server.port}`,
    requests,
    stored: (calendarId) => [...(calendars.get(calendarId)?.events.values() ?? [])],
    stop: async () => {
      await server.stop(true);
    },
  };
}

if (import.meta.main) {
  const username = process.env.CALDAV_USERNAME;
  const password = process.env.CALDAV_PASSWORD;
  if (username === undefined || password === undefined)
    throw new Error('CALDAV_USERNAME and CALDAV_PASSWORD are required');
  const fake = startFakeCaldav({ username, password, hostname: '0.0.0.0', port: Number(process.env.PORT ?? '8080') });
  console.log(`fake caldav listening on ${fake.origin}`);
}
