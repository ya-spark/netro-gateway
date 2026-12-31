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
  readonly sessions: Sessions;
  private readonly passwords = new Passwords();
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

  /** Whether the password is still the one that everyone knows. */
  async isStandard(): Promise<boolean> {
    return (await this.place.get()) === undefined;
  }

  check(given: { username?: string; password: string }) {
    return this.passwords.check(this.place, given);
  }

  /** Everyone is signed out, so that the new password is needed everywhere. */
  async setPassword(password: string): Promise<void> {
    await this.passwords.set(this.place, password).catch((error: unknown) => {
      if (error instanceof PasswordRefused) throw new GatewayFailure('invalid', error.message);
      throw error;
    });
    await this.sessions.endAll(userId);
  }

  /** For someone whose password was checked. */
  newSession(mustChange = false): Promise<string> {
    return this.sessions.create(userId, mustChange);
  }
}
