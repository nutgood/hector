import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  calendarsIn,
  createCaldavClient,
  type DavFetch,
  eventsIn,
  eventsQuery,
} from '../../../../integrations/fastmail-calendar/caldav';
import { buildEvent, parseEvents, timeProperty } from '../../../../integrations/fastmail-calendar/ical';
import { hrefIn, multistatus, xmlText } from '../../../../integrations/fastmail-calendar/xml';
import { type FakeCaldav, SEEDED_EVENTS, startFakeCaldav } from '../../../../scripts/fake-caldav';

const USERNAME = 'alice@fastmail.test';
const PASSWORD = 'app-password-1234';
const BASE = 'https://caldav.fastmail.com';

const textCases: Record<string, { inner: string; text: string }> = {
  entities: { inner: ' Holidays &amp; Days &lt;off&gt; &#233;&#x20AC; ', text: 'Holidays & Days <off> é€' },
  cdata: { inner: '<![CDATA[BEGIN:VCALENDAR\r\n<raw> & more]]>', text: 'BEGIN:VCALENDAR\r\n<raw> & more' },
  'unknown entity is kept': { inner: '&nbsp;', text: '&nbsp;' },
};

for (const [name, tc] of Object.entries(textCases)) {
  test(`xmlText: ${name}`, () => {
    expect(xmlText(tc.inner)).toBe(tc.text);
  });
}

test('multistatus reads hrefs and only successful propstats, whatever the namespace prefix', () => {
  const xml = `<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:response>
    <D:href>/dav/principals/user/a%40b/</D:href>
    <D:propstat>
      <D:prop><D:current-user-principal><D:href>/dav/principals/user/a@b/</D:href></D:current-user-principal></D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
    <D:propstat>
      <D:prop><C:calendar-home-set><D:href>/should-not-appear/</D:href></C:calendar-home-set></D:prop>
      <D:status>HTTP/1.1 404 Not Found</D:status>
    </D:propstat>
  </D:response>
  <response xmlns="DAV:"><href>/plain/</href><propstat><prop><displayname>Plain</displayname></prop><status>HTTP/1.1 200 OK</status></propstat></response>
</D:multistatus>`;
  const responses = multistatus(xml);
  expect(responses.map((response) => response.href)).toEqual(['/dav/principals/user/a%40b/', '/plain/']);
  expect(hrefIn(responses[0]?.prop ?? '', 'current-user-principal')).toBe('/dav/principals/user/a@b/');
  expect(hrefIn(responses[0]?.prop ?? '', 'calendar-home-set')).toBeUndefined();
  expect(responses[1]?.prop).toContain('Plain');
});

test('calendarsIn keeps only calendars, relative to the home set, with a name fallback', () => {
  const home = new URL(`${BASE}/dav/calendars/user/${USERNAME}/`);
  const xml = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
<d:response><d:href>${home.pathname}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>${home.pathname}work/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Work</d:displayname></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>${home.pathname}b5c1%20x/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar /></d:resourcetype><d:displayname/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>${home.pathname}inbox/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:schedule-inbox/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>`;
  expect(calendarsIn(xml, home)).toEqual([
    { name: 'Work', calendarUrl: 'work/' },
    { name: 'b5c1 x', calendarUrl: 'b5c1%20x/' },
  ]);
});

const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Paris',
  'BEGIN:STANDARD',
  'DTSTART:19701025T030000',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'UID:one',
  'DTSTART:20261210T090000Z',
  'DTEND:20261210T093000Z',
  'SUMMARY:Stand\\, up; with a very long title that is folded over more than one line by the',
  '  server',
  'LOCATION:Room 1',
  'BEGIN:VALARM',
  'DESCRIPTION:alarm',
  'END:VALARM',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:two',
  'DTSTART;TZID="Europe/Paris":20261211T190000',
  'DTEND;TZID=Europe/Paris:20261211T210000',
  'SUMMARY:Dinner',
  'DESCRIPTION:line one\\nline two',
  'RRULE:FREQ=WEEKLY',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:three',
  'DTSTART;VALUE=DATE:20261224',
  'DTEND;VALUE=DATE:20261225',
  'SUMMARY:Day off',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

test('parseEvents reads UTC, TZID and all-day events, unfolds lines and skips alarms', () => {
  expect(parseEvents(ICS)).toEqual([
    {
      uid: 'one',
      title: 'Stand, up; with a very long title that is folded over more than one line by the server',
      start: { value: '20261210T090000Z', allDay: false, iso: '2026-12-10T09:00:00Z' },
      end: { value: '20261210T093000Z', allDay: false, iso: '2026-12-10T09:30:00Z' },
      location: 'Room 1',
    },
    {
      uid: 'two',
      title: 'Dinner',
      start: { value: '20261211T190000', allDay: false, tzid: 'Europe/Paris', iso: '2026-12-11T19:00:00' },
      end: { value: '20261211T210000', allDay: false, tzid: 'Europe/Paris', iso: '2026-12-11T21:00:00' },
      description: 'line one\nline two',
      recurrence: 'FREQ=WEEKLY',
    },
    {
      uid: 'three',
      title: 'Day off',
      start: { value: '20261224', allDay: true, iso: '2026-12-24' },
      end: { value: '20261225', allDay: true, iso: '2026-12-25' },
    },
  ]);
});

test('eventsIn reads escaped and CDATA calendar-data', () => {
  const escaped = ICS.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const xml = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
<d:response><d:href>/a.ics</d:href><d:propstat><d:prop><c:calendar-data>${escaped}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>/b.ics</d:href><d:propstat><d:prop><c:calendar-data><![CDATA[${ICS}]]></c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>`;
  expect(eventsIn(xml).map((event) => event.uid)).toEqual(['one', 'two', 'three', 'one', 'two', 'three']);
});

test('buildEvent escapes, folds and round-trips through parseEvents', () => {
  const title = `Lunch, with "everyone"; ${'long '.repeat(20)}end`;
  const ics = buildEvent({
    uid: 'u-1',
    title,
    start: '2026-12-10T12:00:00+01:00',
    end: '2026-12-10T13:00:00+01:00',
    location: 'Café\nBack room',
    now: new Date('2026-12-08T10:00:00Z'),
  });
  expect(ics.split('\r\n').every((line) => line.length <= 75)).toBe(true);
  expect(ics).toContain('DTSTAMP:20261208T100000Z');
  expect(parseEvents(ics)).toEqual([
    {
      uid: 'u-1',
      title,
      start: { value: '20261210T110000Z', allDay: false, iso: '2026-12-10T11:00:00Z' },
      end: { value: '20261210T120000Z', allDay: false, iso: '2026-12-10T12:00:00Z' },
      location: 'Café\nBack room',
    },
  ]);
});

const timeCases: Record<string, { input: string; line: string }> = {
  'all-day date': { input: '2026-12-24', line: 'DTSTART;VALUE=DATE:20261224' },
  'utc date-time': { input: '2026-12-24T09:30:00Z', line: 'DTSTART:20261224T093000Z' },
  'offset date-time': { input: '2026-12-24T09:30:00-05:00', line: 'DTSTART:20261224T143000Z' },
};

for (const [name, tc] of Object.entries(timeCases)) {
  test(`timeProperty: ${name}`, () => {
    expect(timeProperty('DTSTART', tc.input)).toBe(tc.line);
  });
}

test('timeProperty refuses a non-date', () => {
  expect(() => timeProperty('DTEND', 'tomorrow')).toThrow('end is not an ISO date');
});

test('eventsQuery filters VEVENTs by a UTC time-range and expands recurrences', () => {
  const query = eventsQuery(new Date('2026-12-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'));
  expect(query).toContain('<c:time-range start="20261201T000000Z" end="20270101T000000Z"/>');
  expect(query).toContain('<c:expand start="20261201T000000Z" end="20270101T000000Z"/>');
  expect(query).toContain('<c:comp-filter name="VEVENT">');
});

let fake: FakeCaldav;

beforeAll(() => {
  fake = startFakeCaldav({ username: USERNAME, password: PASSWORD });
});

afterAll(async () => {
  await fake.stop();
});

function clientFor(password: string) {
  const basic = Buffer.from(`${USERNAME}:${password}`).toString('base64');
  const davFetch: DavFetch = (url, request) => {
    const target = new URL(url);
    expect(target.origin).toBe(BASE);
    return fetch(`${fake.origin}${target.pathname}${target.search}`, {
      method: request.method,
      headers: { ...request.headers, authorization: request.headers.authorization?.replace('{{basic}}', basic) ?? '' },
      body: request.body ?? null,
      redirect: 'manual',
    });
  };
  return createCaldavClient(BASE, davFetch, 'Basic {{basic}}');
}

test('the client discovers calendars through the well-known redirect, principal and home set', async () => {
  expect(await clientFor(PASSWORD).listCalendars()).toEqual([
    { name: 'Personal', calendarUrl: 'personal/' },
    { name: 'Holidays & Days off', calendarUrl: 'holidays/' },
  ]);
});

test('the client lists events in range across calendars, sorted by start', async () => {
  const events = await clientFor(PASSWORD).listEvents({ from: '2026-12-01', to: '2026-12-20' });
  expect(events.map((event) => [event.title, event.calendar])).toEqual([
    [SEEDED_EVENTS.standup, 'Personal'],
    [SEEDED_EVENTS.dinner, 'Personal'],
  ]);
  expect(events[0]?.location).toBe('Kitchen, upstairs');
  expect(events[1]?.description).toBe('Bring the long\ntable');
  const holidays = await clientFor(PASSWORD).listEvents({
    calendarUrl: 'holidays/',
    from: '2026-12-01',
    to: '2027-01-01',
  });
  expect(holidays.map((event) => [event.title, event.start?.iso])).toEqual([[SEEDED_EVENTS.holiday, '2026-12-24']]);
});

test('the client creates an event with PUT and If-None-Match, and lists it afterwards', async () => {
  const client = clientFor(PASSWORD);
  const created = await client.createEvent({
    calendarUrl: 'personal/',
    title: 'Dentist',
    start: '2026-12-15T08:00:00Z',
    end: '2026-12-15T08:30:00Z',
    location: undefined,
    description: undefined,
    now: new Date('2026-12-08T00:00:00Z'),
    uid: 'dentist-1',
  });
  expect(created).toMatchObject({ uid: 'dentist-1', calendarUrl: 'personal/', title: 'Dentist' });
  expect(fake.requests.at(-1)).toEqual({
    method: 'PUT',
    path: `/dav/calendars/user/${USERNAME}/personal/dentist-1.ics`,
  });
  const events = await client.listEvents({ calendarUrl: 'personal/', from: '2026-12-15', to: '2026-12-16' });
  expect(events.map((event) => event.title)).toEqual(['Dentist']);
});

const refusalCases: Record<string, { run: () => Promise<unknown>; error: string }> = {
  'wrong password': { run: () => clientFor('wrong').listCalendars(), error: 'refused with 401' },
  'range backwards': {
    run: () => clientFor(PASSWORD).listEvents({ from: '2026-12-20', to: '2026-12-01' }),
    error: 'to must be after from',
  },
  'calendar on another host': {
    run: () =>
      clientFor(PASSWORD).listEvents({ calendarUrl: 'https://evil.example/x/', from: '2026-12-01', to: '2026-12-02' }),
    error: 'calendarUrl must be on the CalDAV server',
  },
};

for (const [name, tc] of Object.entries(refusalCases)) {
  test(`the client refuses: ${name}`, async () => {
    await expect(tc.run()).rejects.toThrow(tc.error);
  });
}
