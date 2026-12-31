# G16. Over the network

Agents that are not ours can connect to a gateway over the network. Our own products keep using it as a library.

- **Repo:** `netro-gateway`
- **Needs:** G11

## What it does

- `listen` opens a port and answers as an MCP server over HTTP. It is off until the product calls it.
- Each agent has its own key. The key is for one gateway, and for the tools chosen for it.
- When a service wants a person to say yes, the product asks its own person. The other agent cannot say it for them.
- Only the same computer can connect, unless the product gives the names it is reached by, and a certificate.

## Not in it

- **NetroBot.** It uses only the library, and does not listen on the network.
- Something that runs this for other agents, with a place to manage their keys. What that is has not been decided.

## Done when

- [x] Two agents with different keys see different tools, and a tool that was not chosen cannot be called.
- [x] A client from another maker connects, lists the tools and uses one.
- [x] Without a key, nothing of the request is read.
- [x] Listening for other computers without a certificate is refused, unless the product says that it means it.

## Decided while building

- A choice names the service, the account and the tool, and not the name an agent sees. So it never moves to another account.
- A key without a choice of tools works as in G11: only what we know just reads.
- To change the tools of an agent, cancel its key and make another.
