# G02. Services and connections

Describe a service, connect to its MCP server and use its tools.

- **Repo:** `netro-gateway`
- **Needs:** G01

## What it does

- A service is a small piece of data: its name, its server, how to sign in, and what each tool does. No code is needed to add one.
- The server is a web address or a command on this computer.
- Each tool comes with its facts. For a tool we have not described, it says so, and the product treats it as the most dangerous kind.
- A command gets only the few environment variables it needs, and never the product's own keys.
- A web server cannot send the connection on to another address.

## Done when

- [ ] It lists and calls the tools of a server on the web and of a command.
- [ ] What a server claims about its own tools never becomes a fact.
- [ ] A redirect is refused, so keys never go to another address.
- [ ] A server that stops, hangs or is over its limit gives a clear error.
