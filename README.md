# Netro Gateway

Connects agents to services such as Gmail and GitHub, over [MCP](https://modelcontextprotocol.io). Netro Assistant, Netro Agents and Netro Code all use it.

- [Vision](docs/VISION.md): what it is and what it is not
- [Plan](docs/PLAN.md): what is decided, how it fits together and what is still open
- [Queue](QUEUE.md): the work, in order

## Use it

```ts
import { Gateways, SignIns } from '@netro-gateway/core';

const services = () => [notes];
const signIns = new SignIns({ keep, services });
const gateways = new Gateways({ services, signIns, questions: true });

const accountId = await signIns.addKey('notes', 'the key you pasted');
const work = { id: '1', name: 'Work', services: [{ serviceId: 'notes', accountId }] };

const tools = await gateways.tools([work]);
// Decide whether the call is allowed first. This package does not.
await gateways.call(tools[0], { text: 'Hello' }, { ask });
```

- `notes` describes a service, checked by `readService`. [`services.ts`](src/services.ts) has everything it can say.
- `keep` stores the keys, and must encrypt them.
- `ask` shows the person a question from the service, and gives back the answer.

Other AI apps can use a gateway through `offer`, which answers web requests as an MCP server. Each app has a key from `AppKeys`. The product decides whether to listen at all.

## Work on it

You need Node.js 24 or newer.

```sh
npm ci
npm run check
```

`npm run check-services` compares the services we describe in [`src/known`](src/known) with the real servers. It needs the internet, but no account.

`npm pack` builds `netro-gateway-core-<version>.tgz`, which other Netro repos keep in `vendor/` while this repo is private.
