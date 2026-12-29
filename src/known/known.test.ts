import { expect, test } from 'vitest';
import { effectOf, readService, targets } from '../services.js';
import { gmail, googleCalendar, googleDrive, knownServices } from './index.js';

test.each(knownServices)('$name is described correctly', (service) => {
  expect(readService(service)).toEqual(service);
  expect(knownServices.filter(({ id }) => id === service.id)).toHaveLength(1);
});

test('who hears about it is known, or known to be unknown', () => {
  const call = (service: typeof gmail, tool: string, input: object) => [
    effectOf(service.tools![tool], input),
    targets(service.tools![tool], input),
  ];
  expect(call(gmail, 'send_message', { draftId: 'd', to: ['a@b.c'] })).toEqual([
    'send',
    { recipient: ['a@b.c'], message: ['d'] },
  ]);
  expect(call(googleCalendar, 'create_event', { summary: 'Lunch' })).toEqual(['change', {}]);
  expect(call(googleCalendar, 'create_event', { attendees: [{ email: 'a@b.c' }] })).toEqual([
    'send',
    { recipient: ['a@b.c'] },
  ]);
  expect(call(googleCalendar, 'update_event', { eventId: 'e' })).toEqual([
    'send',
    { message: ['e'] },
  ]);
  expect(call(googleDrive, 'share_file', { permissionId: 'anyoneWithLink' })).toEqual([
    'send',
    { message: ['anyoneWithLink'] },
  ]);
});
