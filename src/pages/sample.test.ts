import { expect, test } from 'vitest';
import { website } from '../python/website.js';
import { sampleInput } from './sample.js';

const sample = (code: string) => JSON.parse(sampleInput(code)) as unknown;

test('the tool that is there from the start can be tried at once', () => {
  expect(sample(website.code)).toEqual({
    url: 'https://example.com',
    start: 0,
    javascript: false,
  });
});

test('each input gets a value that fits its name and kind', () => {
  const code = `from typing import Annotated, Literal, Optional

def helper(ignored: str): ...

async def run(
    city: Annotated[str, "Where, such as (Paris, France)"],  # a note, with a comma
    unit: Literal["celsius", "fahrenheit"],
    emails: list[str],
    count: int,
    ratio: float | None,
    sure: Optional[bool],
    more: dict[str, int],
    anything,
    *,
    greeting: str = "Hi, there",
    loud: bool = False,
    until: str | None = None,
) -> str:
    """Does much."""
`;
  expect(sample(code)).toEqual({
    city: 'Sydney',
    unit: 'celsius',
    emails: ['ada@example.com'],
    count: 1,
    ratio: 1.5,
    sure: true,
    more: {},
    anything: 'Some text',
    greeting: 'Hi, there',
    loud: false,
  });
});

test('code that is not finished does no harm', () => {
  expect(sampleInput('')).toBe('{}');
  expect(sampleInput('def run():\n    return 1')).toBe('{}');
  expect(sample('def run(name: str, times: in')).toMatchObject({ name: 'Ada' });
  expect(sample('def run(name: str = "Ad')).toEqual({});
});
