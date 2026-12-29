import { expect, test } from 'vitest';
import { effectOf, readService, targets, type ToolFacts } from './services.js';

const mail = {
  id: 'mail',
  name: 'Mail',
  description: 'Reads mail.',
  server: { url: 'https://mail.example.com/mcp' },
};

test('a description says everything that is wrong with it', () => {
  expect(readService(mail)).toEqual(mail);
  const wrong = { ...mail, id: 'My mail', tools: { send: { effect: 'sends' } }, extra: 1 };
  expect(() => readService(wrong)).toThrow(/"id".*\n.*"tools.send.effect".*\n.*extra/s);
});

const reply: ToolFacts = {
  effect: 'send',
  recipients: { from: ['to', 'cc'], needs: ['to'], unless: ['all'], other: ['messageId'] },
};

test('who a call goes to is read from its arguments', () => {
  expect(targets(reply, { to: ['Sam@example.com '], cc: 'al@example.com' })).toEqual({
    recipient: ['al@example.com', 'sam@example.com'],
  });
  expect(targets({ effect: 'read' }, { to: 'sam@example.com' })).toEqual({});
  const invite: ToolFacts = { effect: 'send', recipients: { from: ['attendees'] } };
  expect(targets(invite, { attendees: [{ email: 'sam@example.com' }] })).toEqual({
    recipient: ['sam@example.com'],
  });
});

test('when the tool chooses who it goes to, no rule about people can cover it', () => {
  expect(targets(reply, { messageId: 'm1' })).toEqual({ message: ['m1'] });
  expect(targets(reply, { to: 'sam@example.com', all: true })).toEqual({
    recipient: ['sam@example.com'],
    message: ['unknown'],
  });
  // One of two is written in a way we do not know.
  expect(targets(reply, { to: 'sam@example.com', cc: [{ name: 'Al' }] })).toEqual({
    recipient: ['sam@example.com'],
    message: ['unknown'],
  });
  expect(targets(reply, { to: ['sam@example.com', { name: 'Al' }] })).toHaveProperty('message');
});

test('an event of your own is a change, and one with guests is sent to them', () => {
  const event: ToolFacts = { effect: 'send', alone: 'change', recipients: { from: ['guests'] } };
  expect(effectOf(event, { guests: [] })).toBe('change');
  expect(effectOf(event, { guests: ['sam@example.com'] })).toBe('send');
  expect(effectOf(event, { guests: [{ name: 'Sam' }] })).toBe('send');
  expect(effectOf(undefined, {})).toBe('erase');
});
