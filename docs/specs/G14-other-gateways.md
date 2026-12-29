# G14. Other gateways

An agent can use our own gateway, another one such as n8n, or both at once.

- **Repo:** `netro-gateway`, `netro-runtime`, `netrobot`
- **Needs:** G10

## What it does

- Another gateway is an MCP server at an address that differs from person to person. Its description says what follows the address, which tools to offer, what each one does, and what to ask for when signing in. See [`others.ts`](../../src/others.ts).
- n8n is the first. Its address, such as `http://localhost:5678`, is enough. The agent can find workflows, read what they do, run them and see what came of it. Running one asks the person, because a workflow can do anything. n8n's other sixty tools, which build workflows, are left out.
- The address of one "MCP Server Trigger" in n8n works too. Its tools are its maker's own, so none of them is checked.
- In NetroBot each one becomes a gateway of its own on the Gateways page. An agent can have several, so both can be used in one task.
- A gateway that is not described here can still be added by its address, as any MCP server.

## Not in it

Building workflows from a chat, and starting NetroBot from an n8n workflow.

## Done when

- [ ] An agent runs a workflow of a real n8n and uses a tool of our own gateway in the same task.
- [ ] Signing in through n8n's own page works, and asks for only what is needed.
- [ ] A test adds another gateway with a description alone.
