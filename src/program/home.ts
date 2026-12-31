import { join } from 'node:path';
import { GatewayFailure } from '../failure.js';
import { type Gateway, Gateways } from '../gateways.js';
import { knownServices } from '../known/index.js';
import { AppKeys } from '../offer.js';
import { oldPythonServiceId, pythonServiceId, PythonTools } from '../python/tools.js';
import type { Service } from '../services.js';
import { type Keep, SignIns } from '../sign-ins.js';
import { Book, keepInFolder, type Setup } from './folder.js';
import { Owner } from './owner.js';

export interface HomeOptions {
  folder: string;
  /** The file that runs the tools in Python, for tests. */
  toolsServer?: string | undefined;
  onProblem: (serviceId: string, message: string) => void;
}

/** Everything of one person's gateway, in one folder. */
export class Home {
  readonly signIns: SignIns;
  readonly keys: AppKeys;
  readonly owner: Owner;
  readonly gateways: Gateways;
  private mine: Service[] = [];
  private seen: Map<string, string> | undefined;

  private constructor(
    private readonly options: HomeOptions,
    readonly keep: Keep,
    readonly book: Book,
    readonly python: PythonTools,
  ) {
    const services = () => this.services();
    this.signIns = new SignIns({ keep, services, name: 'Netro Gateway' });
    this.keys = new AppKeys(keep);
    this.owner = new Owner(keep);
    this.gateways = new Gateways({
      services,
      signIns: this.signIns,
      questions: true,
      onProblem: options.onProblem,
    });
  }

  static async open(options: HomeOptions): Promise<Home> {
    const { folder } = options;
    const home = new Home(
      options,
      await keepInFolder(folder),
      new Book(folder),
      new PythonTools(join(folder, 'tools')),
    );
    const added = await home.python.addFirst();
    await home.refresh();
    await home.split();
    const [first] = home.setup.gateways;
    if (added !== undefined && first) await home.link(first.id, pythonServiceId(added));
    return home;
  }

  /**
   * Older versions had one service with every tool in Python. Whoever had that gets each of those
   * tools instead, once.
   */
  private async split(): Promise<void> {
    const isOld = ({ serviceId }: { serviceId: string }) => serviceId === oldPythonServiceId;
    if (!this.setup.gateways.some(({ services }) => services.some(isOld))) return;
    for (const { id, tools } of await this.keys.list()) {
      if (!tools?.some(isOld)) continue;
      const next = tools.map((one) =>
        isOld(one) ? { ...one, serviceId: pythonServiceId(one.tool) } : one,
      );
      await this.keys.change(id, next);
    }
    // Last, so that it is all done again if this did not get to the end.
    const mine = this.mine.map(({ id }) => ({ serviceId: id }));
    await this.change((setup) => ({
      ...setup,
      gateways: setup.gateways.map((one) => ({
        ...one,
        services: one.services.flatMap((link) => (isOld(link) ? mine : [link])),
      })),
    }));
  }

  get setup(): Setup {
    return this.book.current;
  }

  services(): Service[] {
    return [...knownServices, ...this.mine, ...this.setup.services];
  }

  /** Takes over what another command, or a person on the pages, has changed. */
  async refresh(): Promise<void> {
    await this.book.read();
    this.mine = await this.python.services(this.options.toolsServer);
    const now = new Map(this.services().map((one) => [one.id, JSON.stringify(one)]));
    const { seen } = this;
    this.seen = now;
    for (const [id, one] of seen ?? []) if (now.get(id) !== one) await this.gateways.close(id);
  }

  gateway(id: string): Gateway {
    const found = this.setup.gateways.find((one) => one.id === id);
    if (!found) throw new GatewayFailure('not_found', 'That gateway is no longer there.');
    return found;
  }

  service(id: string): Service {
    const found = this.services().find((one) => one.id === id);
    if (!found) throw new GatewayFailure('not_found', 'That service is no longer there.');
    return found;
  }

  /** Changes the gateways, and forgets the accounts that none of them has any more. */
  async change(how: (setup: Setup) => Setup): Promise<void> {
    let before: Setup | undefined;
    await this.book.change((setup) => how((before = setup)));
    const accounts = ({ gateways }: Setup) =>
      gateways.flatMap(({ services }) =>
        services.flatMap(({ serviceId, accountId }) =>
          accountId === undefined ? [] : [{ serviceId, accountId }],
        ),
      );
    const left = new Set(accounts(this.setup).map(({ accountId }) => accountId));
    for (const { serviceId, accountId } of accounts(before!)) {
      if (left.has(accountId)) continue;
      await this.gateways.close(serviceId, accountId);
      await this.signIns.forget(serviceId, accountId);
    }
    await this.refresh();
  }

  /** Uses an account for a service in a gateway, instead of the one before. */
  async link(gatewayId: string, serviceId: string, accountId?: string): Promise<void> {
    const link = { serviceId, ...(accountId !== undefined && { accountId }) };
    await this.change((setup) => ({
      ...setup,
      gateways: setup.gateways.map((one) =>
        one.id === gatewayId
          ? {
              ...one,
              services: one.services.some((other) => other.serviceId === serviceId)
                ? one.services.map((other) => (other.serviceId === serviceId ? link : other))
                : [...one.services, link],
            }
          : one,
      ),
    }));
  }

  /** Takes a service that the person added out of everything. */
  async remove(serviceId: string): Promise<void> {
    // First from the gateways, while its description can still be used to cancel the sign-ins.
    await this.change((setup) => ({
      ...setup,
      gateways: setup.gateways.map((one) => ({
        ...one,
        services: one.services.filter((other) => other.serviceId !== serviceId),
      })),
    }));
    await this.change(({ others: { [serviceId]: _, ...others }, ...setup }) => ({
      ...setup,
      others,
      services: setup.services.filter(({ id }) => id !== serviceId),
    }));
    for (const name of await this.keep.names(serviceId)) await this.keep.delete(serviceId, name);
  }
}
