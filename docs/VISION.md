# Vision

Netro Gateway connects agents to services. You connect an account once, choose which agents may use it, and it works the same in every Netro product.

It is one part of Netro. The [vision for all of Netro](https://github.com/ya-spark/netro-platform/blob/main/docs/VISION.md) is in `netro-platform`.

## Who it is for

- **People who use Netro** see it as the Gateways page. They connect Gmail or GitHub there, and decide which agents can use it.
- **Developers** can add any MCP server, or describe a new service without writing code.
- **Other AI apps and agents** can use a gateway you have already set up, over the network. Each has its own key, and only the tools you choose for it.

## What it does

- Connects to any MCP server, on the web or on your computer.
- Comes with services that are ready to connect, with Google and GitHub first.
- Signs in to them, and keeps each account's keys encrypted and away from the AI.
- Groups tools into gateways. Personal and work can each have their own Gmail account, and one service can be in many gateways.
- Tells the product what each tool does: whether it only reads, sends something to others or deletes for good. The product uses that to decide when to ask you.
- Passes on the questions a service asks. Google, for example, wants a person to confirm before it sends an email.

## What it is not

- **Not a place where permissions are decided.** The runtime does that, so there is one set of rules. The gateway tells it what a tool does, and never lets a call through that was not asked for.
- **Not a server you have to run.** It is a library inside the product. Offering a gateway to other apps is an option that is off until you turn it on.
- **Not our own copy of every service.** When a service has an official MCP server, we use that one.
- **Not tied to one product.** It knows nothing about Netro Assistant or Netro Code.

## What we hold to

- **A claim is not a fact.** What a server says about its own tools is never enough to skip asking you. Only what we have checked, or what you said yourself, counts.
- **An account stays in its gateway.** An agent that is not linked to a gateway cannot reach it, or learn that it exists.
- **One broken service does not stop the others.**
- **You can always leave.** Disconnecting forgets the keys, and tells the service to cancel them where it can.
