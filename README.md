# Netro Gateway

Connects agents to services such as Gmail and GitHub, over [MCP](https://modelcontextprotocol.io). Any product that has agents can use it.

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

## Add another gateway

Someone else's gateway, such as n8n, can be used beside ours. Each person has their own address for it, so it is described and not connected here.

1. Describe it in `src/known`, like [`n8n.ts`](src/known/n8n.ts): its name, an example address, and the ways into it. For each way, list the tools to offer and what each one does.
2. Add it to `otherGateways` in [`src/known/index.ts`](src/known/index.ts). The tests check it.
3. Products show everything in that list, so they need no code for it. They only take the new version of this package. NetroBot can also show steps for it, from a section with its name in `docs/keys.md`.

## Work on it

You need Node.js 24 or newer.

```sh
npm ci
npm run check
```

`npm run check-services` compares the services we describe in [`src/known`](src/known) with the real servers. It needs the internet, but no account.

`npm pack` builds `netro-gateway-core-<version>.tgz`, which other repos keep in `vendor/`. This file and everything else in it can be read by anyone, so the package is not made if it names a product that is not public.

Copyright (c) 2026 Yaseen M. All rights reserved.
