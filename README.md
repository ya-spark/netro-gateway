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

## Run it on its own

It is also a program, for agents that connect over the network. It has its own accounts, apart from those of any product.

```sh
npm run build && npm link

netro-gateway start
```

It shows two addresses. One opens your pages. The first time, sign in with the username `netro` and the password `netro`, and choose your own. There you connect accounts, write tools and add agents. Each agent gets a key, which is shown once. The other is for the agents. An agent connects to `http://127.0.0.1:8750/mcp`, over MCP, and sends `Authorization: Bearer <key>`. `netro-gateway help` has the commands for doing the same without the pages.

- **Questions:** when a service asks for a yes, such as Google before it sends an email, the window that runs `start` asks you. Without such a window, the answer is no.
- **Your own tools:** open a gateway, press **Add custom tool**, write a function called `run` in Python, test it beside the code with the sample input that is filled in, and press **Deploy**. Each of your tools is a row of its own in the gateway, like any other, so you can switch it on in one gateway and off in another. `read_website` is there from the start: it takes an address and gives back the important content of the page as text. A page that needs JavaScript is read where the service `netro-browser` runs next to the gateway, as in our deploy. It opens only websites on the internet, never this computer or its network. The code can do anything you can on the computer, so it is not a cage.
- **Your pages** open only on this computer, and only with your password. You stay signed in for 30 days. You can change the password at the end of the page. If you forget it, `netro-gateway reset-password` takes a new one and signs everyone out. Agents do not use it, they have their own keys.
- **Where it is kept:** in `.netro-gateway` in your home folder. Keys are encrypted, but the main key is beside them, so do not share that folder.
- **NetroBot** uses the library and shows the same pages, so it needs none of this. To use this program from it as well, add it there under **Add an MCP server** with the address above, and give it the key as `Authorization=Bearer <key>`.

## Let other agents connect to a product

A product can do the same with the accounts it already has. It decides whether to listen at all.

```ts
import { AppKeys, listen } from '@netro-gateway/core';

const keys = new AppKeys(keep);
// Let the person choose from `gateways.tools([work])`. The key is shown only now.
const { app, key } = await keys.add('My other agent', work.id, chosenTools);

const listening = await listen({
  gateways,
  keys,
  gateway: async (id) => (id === work.id ? work : undefined),
  ask: (app, question, signal) => askThePerson(app, question, signal),
  onCall: (app, tool, input, problem) => log(app, tool, input, problem),
  port: 8750,
});
```

The other agent connects to `listening.url`, such as `http://127.0.0.1:8750/mcp`, and sends `Authorization: Bearer <key>`.

- **Tools:** a key gives only the tools chosen for it. Without a choice, it gives those we know just read.
- **Questions:** some services want a person to say yes, as Google does before it sends an email. Only `ask` can say it, so without `ask` the email is not sent.
- **Other computers:** only this computer can connect, unless you give a `host`, the `hosts` it is reached by, and a certificate in `tls`. `plain` leaves out the certificate, for a network that is itself encrypted.
- **Cancelling:** `keys.cancel(app.id)` works at once.

A product that has a web server of its own can give requests to `offer` instead.

## Add another gateway

Someone else's gateway, such as n8n, can be used beside ours. Each person has their own address for it, so it is described and not connected here.

1. Describe it in `src/known`, like [`n8n.ts`](src/known/n8n.ts): its name, an example address, and the ways into it. For each way, list the tools to offer and what each one does.
2. Add it to `otherGateways` in [`src/known/index.ts`](src/known/index.ts). The tests check it.
3. Products show everything in that list, so they need no code for it. They only take the new version of this package. NetroBot can also show steps for it, from a section with its name in `docs/keys.md`.

## Show the pages in a product

`@netro-gateway/core/pages` has the pages as React components: `GatewayPages` and `AgentKeys`. The product answers the addresses in [`views.ts`](src/pages/views.ts), and brings the styles. The program in [`src/program`](src/program) does so for its own, with the page in [`src/site`](src/site).

## Work on it

You need Node.js 24 or newer.

```sh
npm ci
npm run check
```

`npm run check-services` compares the services we describe in [`src/known`](src/known) with the real servers. It needs the internet, but no account.

`npm pack` builds `netro-gateway-core-<version>.tgz`, which other repos keep in `vendor/`. This file and everything else in it can be read by anyone, so the package is not made if it names a product that is not public.

Copyright (c) 2026 Yaseen M. All rights reserved.
