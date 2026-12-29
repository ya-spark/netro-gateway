import { z } from 'zod';
import { GatewayFailure } from './failure.js';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** "delete" can be undone, such as moving to a bin. "erase" deletes for good. */
export const effects = [
  'read',
  'draft',
  'change',
  'send',
  'post',
  'spend',
  'delete',
  'erase',
  'run',
] as const;
export type Effect = (typeof effects)[number];

const text = z.string().trim().min(1, 'cannot be empty');
const names = z.array(text);
const web = z.url({ protocol: /^https?$/ });
const page = z.url({ protocol: /^https$/ });

const facts = z.strictObject({
  effect: z.enum(effects),
  /** What it does instead when nobody else is named in `recipients`, such as an event of one's own. */
  alone: z.enum(effects).optional(),
  /** Gives back what others wrote, who may have hidden instructions in it. */
  untrusted: z.boolean().optional(),
  /** Which one of many things it is about, such as a workflow, so that a rule can be kept to it. */
  about: z
    .strictObject({
      /** What such a thing is called, such as "workflow". */
      kind: text,
      /** The argument with its id. */
      from: text,
      /** How to find its name: a tool that only reads, and takes the id in the same argument. */
      look: z.strictObject({
        tool: text,
        input: z.record(z.string(), z.json()).optional(),
        /** Where the name is in what it gives back. */
        at: names.min(1),
      }),
    })
    .optional(),
  /** Which arguments say who something goes to, so that a rule can be kept to them. */
  recipients: z
    .strictObject({
      from: names,
      /** Without these, others are chosen by the tool. */
      needs: names.optional(),
      /** With any of these, others are chosen by the tool. */
      unless: names.optional(),
      /** What says which message it is, when the tool chooses. */
      other: names.optional(),
    })
    .optional(),
});

const oauth = z.strictObject({
  authorizeUrl: web,
  tokenUrl: web,
  revokeUrl: web.optional(),
  scopes: names.min(1),
  params: z.record(z.string(), z.string()).optional(),
  /** Services with the same word here use one key file, such as every Google one. */
  client: text.optional(),
  /** Where the person makes their key file. */
  setupUrl: page.optional(),
});

const key = z.strictObject({
  /** The header of a web server, or the environment variable of a command. */
  name: text,
  /** Comes before the key, such as "Bearer ". */
  prefix: z.string().optional(),
  /** Where the person makes their key. */
  setupUrl: page.optional(),
});

const service = z.strictObject({
  /** Such as "google-calendar". Never changes. */
  id: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'can use only small letters, numbers and dashes'),
  name: text,
  description: text,
  server: z.union([
    z.strictObject({
      url: web,
      /** For a product that cannot pass on the service's questions. */
      urlWithoutQuestions: web.optional(),
      headers: z.record(z.string(), z.string()).optional(),
    }),
    z.strictObject({ command: text, args: z.array(z.string()).optional() }),
  ]),
  signIn: z
    .union([
      z.strictObject({ oauth }),
      z.strictObject({ key }),
      /** The server itself says where to sign in. For one on the web that a person adds. */
      z.strictObject({
        ask: z.literal(true),
        /** Asks for these only. Otherwise it is everything the server names. */
        scopes: names.min(1).optional(),
      }),
    ])
    .optional(),
  /**
   * What each tool does. Only what we checked ourselves, or what the person said, belongs here,
   * and never what the server says about itself.
   */
  tools: z.record(z.string(), facts).optional(),
  /** Leaves out every tool that is not in `tools`, for a server that has far too many. */
  onlyThese: z.boolean().optional(),
});

export type ToolFacts = z.infer<typeof facts>;
export type Service = z.infer<typeof service>;

/** Checks a description, and says in plain words everything that is wrong with it. */
export function readService(value: unknown): Service {
  const result = service.safeParse(value);
  if (result.success) return result.data;
  const problems = result.error.issues.map(({ path, message }) =>
    path.length > 0 ? `"${path.join('.')}": ${message}` : message,
  );
  throw new GatewayFailure('invalid', problems.join('\n'));
}

/**
 * Who a call goes to, as far as its arguments say: `recipient` lists them. If the tool chooses
 * others itself, `message` is there too, and a rule about people cannot cover the call. What the
 * call is about is there under its kind, such as `workflow`.
 */
export function targets(facts: ToolFacts | undefined, input: unknown): Record<string, string[]> {
  const spec = facts?.recipients;
  const given = (typeof input === 'object' && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  const { about } = facts ?? {};
  const id = about && given[about.from];
  const thing = about && { [about.kind]: [typeof id === 'string' && id !== '' ? id : 'unknown'] };
  if (!spec) return { ...thing };
  const isSet = (name: string) => {
    const value = given[name];
    return Array.isArray(value) ? value.length > 0 : Boolean(value);
  };
  const recipient = [...new Set(spec.from.flatMap((name) => people(given[name])))].sort();
  const some = { ...thing, ...(recipient.length > 0 && { recipient }) };
  const chosenByTool =
    // Someone is named in a way we cannot read.
    spec.from.some(
      (name) => isSet(name) && people(given[name]).length < [given[name]].flat().length,
    ) ||
    (spec.needs ?? []).some((name) => !isSet(name)) ||
    (spec.unless ?? []).some(isSet);
  if (!chosenByTool) return { ...some };
  const message = (spec.other ?? [])
    .map((name) => given[name])
    .filter((value) => typeof value === 'string');
  return { ...some, message: message.length > 0 ? message : ['unknown'] };
}

/** What this one call does. A tool nobody has checked counts as the most dangerous kind. */
export function effectOf(facts: ToolFacts | undefined, input: unknown): Effect {
  if (!facts) return 'erase';
  const isAlone = facts.alone && Object.keys(targets(facts, input)).length === 0;
  return isAlone ? facts.alone! : facts.effect;
}

/** A person is an address, or something with one in `email`. */
function people(value: unknown): string[] {
  return [value].flat().flatMap((one) => {
    const address = typeof one === 'object' && one !== null && 'email' in one ? one.email : one;
    return typeof address === 'string' && address.trim() !== ''
      ? [address.trim().toLowerCase()]
      : [];
  });
}
