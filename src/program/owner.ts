import { randomBytes } from 'node:crypto';
import {
  type PasswordPlace,
  PasswordRefused,
  Passwords,
  type SavedPassword,
  type SavedSession,
  Sessions,
} from '#auth';
import { GatewayFailure } from '../failure.js';
import type { Keep } from '../sign-ins.js';

const passwordPlace = 'netro:password';
const sessionPlace = 'netro:sessions';

/** The one person who sets this up. */
const userId = 'owner';

/** Lets the person into the pages, with their password. */
export class Owner {
  /** New at each start, and shown only in the window that started it. */
  readonly first = randomBytes(9).toString('base64url');
  readonly sessions: Sessions;
  private readonly passwords = new Passwords({ first: this.first });
  private readonly place: PasswordPlace;

  constructor(keep: Keep) {
    this.place = {
      async get() {
        const saved = await keep.get(passwordPlace, userId);
        return saved === undefined ? undefined : (JSON.parse(saved) as SavedPassword);
      },
      set: (value) => keep.set(passwordPlace, userId, JSON.stringify(value)),
    };
    const get = async (id: string) => {
      const saved = await keep.get(sessionPlace, id);
      return saved === undefined ? undefined : (JSON.parse(saved) as SavedSession);
    };
    const deleteWhere = async (isOver: (session: SavedSession) => boolean) => {
      for (const id of await keep.names(sessionPlace)) {
        const session = await get(id);
        if (session && isOver(session)) await keep.delete(sessionPlace, id);
      }
    };
    this.sessions = new Sessions({
      async add(session) {
        const now = new Date().toISOString();
        await deleteWhere(({ expires }) => expires <= now);
        await keep.set(sessionPlace, session.id, JSON.stringify(session));
      },
      get,
      delete: (id) => keep.delete(sessionPlace, id),
      deleteAll: (id) => deleteWhere((session) => session.userId === id),
    });
  }

  async hasPassword(): Promise<boolean> {
    return (await this.place.get()) !== undefined;
  }

  async signIn(password: string) {
    const result = await this.passwords.check(this.place, password);
    if (!result.ok) return result;
    return { ok: true as const, token: await this.sessions.create(userId, result.mustChange) };
  }

  /** Everyone is signed out, so that the new password is needed everywhere. */
  async setPassword(password: string): Promise<void> {
    await this.passwords.set(this.place, password).catch((error: unknown) => {
      if (error instanceof PasswordRefused) throw new GatewayFailure('invalid', error.message);
      throw error;
    });
    await this.sessions.endAll(userId);
  }

  /** Signs in the one who has just chosen a password. */
  newSession(): Promise<string> {
    return this.sessions.create(userId, false);
  }
}
