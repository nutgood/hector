import { buildEvent, type IcalEvent, parseEvents, utcStamp } from './ical';
import { elements, firstElement, hasElement, hrefIn, multistatus, xmlText } from './xml';

export interface DavRequest {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

export type DavFetch = (url: string, request: DavRequest) => Promise<Response>;

export interface Calendar {
  name: string;
  calendarUrl: string;
}

export interface CalendarEvent extends IcalEvent {
  calendar: string;
}

export interface CreatedEvent {
  uid: string;
  calendarUrl: string;
  title: string;
  start: string;
  end: string;
}

const EGRESS_ERROR_HEADER = 'x-hector-egress-error';
const MAX_REDIRECTS = 5;
const XML_HEADERS = { 'content-type': 'application/xml; charset=utf-8' };

const PRINCIPAL_QUERY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>';
const HOME_QUERY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">' +
  '<d:prop><c:calendar-home-set/></d:prop></d:propfind>';
const CALENDARS_QUERY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">' +
  '<d:prop><d:resourcetype/><d:displayname/></d:prop></d:propfind>';

export function eventsQuery(from: Date, to: Date): string {
  const range = `start="${utcStamp(from)}" end="${utcStamp(to)}"`;
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">' +
    `<d:prop><c:calendar-data><c:expand ${range}/></c:calendar-data></d:prop>` +
    '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">' +
    `<c:time-range ${range}/>` +
    '</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>'
  );
}

export function calendarsIn(xml: string, home: URL): Calendar[] {
  return multistatus(xml).flatMap(({ href, prop }) => {
    const resourceType = firstElement(prop, 'resourcetype') ?? '';
    if (!hasElement(resourceType, 'calendar')) return [];
    const url = new URL(href, home);
    const segments = url.pathname.split('/').filter((segment) => segment !== '');
    const name = xmlText(firstElement(prop, 'displayname') ?? '') || decodeURIComponent(segments.at(-1) ?? href);
    const relative = url.pathname.startsWith(home.pathname) ? url.pathname.slice(home.pathname.length) : url.pathname;
    return [{ name, calendarUrl: relative }];
  });
}

export function eventsIn(xml: string): IcalEvent[] {
  return multistatus(xml).flatMap(({ prop }) =>
    elements(prop, 'calendar-data').flatMap((data) => parseEvents(xmlText(data))),
  );
}

function parseRange(value: string, label: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} is not an ISO date or date-time`);
  return date;
}

function sortKey(event: IcalEvent): string {
  return event.start?.iso ?? event.start?.value ?? '';
}

export function createCaldavClient(base: string, request: DavFetch, authorization: string) {
  async function send(url: string, method: string, extra: Record<string, string>, body?: string) {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await request(current, {
        method,
        headers: { authorization, ...extra },
        ...(body === undefined ? {} : { body }),
      });
      const refused = response.headers.get(EGRESS_ERROR_HEADER);
      if (refused !== null) throw new Error(`the egress proxy refused the request: ${refused}`);
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location !== null) {
        current = new URL(location, current).href;
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error(`CalDAV ${method} was refused with ${response.status}; the app password may be wrong`);
      }
      if (!response.ok) throw new Error(`CalDAV ${method} ${new URL(current).pathname} failed with ${response.status}`);
      return { url: new URL(current), text: await response.text() };
    }
    throw new Error('CalDAV redirected too many times');
  }

  const propfind = (url: string, depth: '0' | '1', body: string) =>
    send(url, 'PROPFIND', { ...XML_HEADERS, depth }, body);

  async function home(): Promise<URL> {
    const discovery = await propfind(new URL('/.well-known/caldav', base).href, '0', PRINCIPAL_QUERY);
    const principal = multistatus(discovery.text)
      .map(({ prop }) => hrefIn(prop, 'current-user-principal'))
      .find((href) => href !== undefined);
    if (principal === undefined) throw new Error('CalDAV did not report a current-user-principal');
    const principalUrl = new URL(principal, discovery.url).href;
    const found = await propfind(principalUrl, '0', HOME_QUERY);
    const homeHref = multistatus(found.text)
      .map(({ prop }) => hrefIn(prop, 'calendar-home-set'))
      .find((href) => href !== undefined);
    if (homeHref === undefined) throw new Error('CalDAV did not report a calendar-home-set');
    return new URL(homeHref, found.url);
  }

  async function calendars(homeUrl: URL): Promise<Calendar[]> {
    const listed = await propfind(homeUrl.href, '1', CALENDARS_QUERY);
    return calendarsIn(listed.text, homeUrl);
  }

  function calendarHref(homeUrl: URL, calendarUrl: string): string {
    const resolved = new URL(calendarUrl, homeUrl);
    if (resolved.origin !== homeUrl.origin) throw new Error('calendarUrl must be on the CalDAV server');
    return resolved.pathname.endsWith('/') ? resolved.href : `${resolved.href}/`;
  }

  return {
    async listCalendars(): Promise<Calendar[]> {
      return calendars(await home());
    },

    async listEvents(input: { calendarUrl?: string | undefined; from: string; to: string }): Promise<CalendarEvent[]> {
      const from = parseRange(input.from, 'from');
      const to = parseRange(input.to, 'to');
      if (to <= from) throw new Error('to must be after from');
      const homeUrl = await home();
      const targets =
        input.calendarUrl === undefined
          ? await calendars(homeUrl)
          : [{ name: input.calendarUrl, calendarUrl: input.calendarUrl }];
      const events: CalendarEvent[] = [];
      for (const target of targets) {
        const found = await send(
          calendarHref(homeUrl, target.calendarUrl),
          'REPORT',
          { ...XML_HEADERS, depth: '1' },
          eventsQuery(from, to),
        );
        for (const event of eventsIn(found.text)) events.push({ ...event, calendar: target.name });
      }
      return events.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    },

    async createEvent(input: {
      calendarUrl: string;
      title: string;
      start: string;
      end: string;
      location?: string | undefined;
      description?: string | undefined;
      now: Date;
      uid: string;
    }): Promise<CreatedEvent> {
      const homeUrl = await home();
      const target = new URL(`${encodeURIComponent(input.uid)}.ics`, calendarHref(homeUrl, input.calendarUrl));
      await send(
        target.href,
        'PUT',
        { 'content-type': 'text/calendar; charset=utf-8', 'if-none-match': '*' },
        buildEvent(input),
      );
      return {
        uid: input.uid,
        calendarUrl: input.calendarUrl,
        title: input.title,
        start: input.start,
        end: input.end,
      };
    },
  };
}
