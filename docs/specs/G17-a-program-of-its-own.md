# G17. A program of its own

Netro Gateway runs without any product, so that any agent can connect to it.

- **Repo:** `netro-gateway`
- **Needs:** G16

## What it does

- `netro-gateway` connects accounts, makes a key for each agent with the tools it may use, and lets agents connect until it is stopped.
- It has the services described in this package, n8n, and any MCP server on the web.
- A question from a service is asked in the window that runs it. Where nobody can answer, the answer is no.
- What other commands change counts at once for a program that is running, such as a key that is removed.

## Not in it

- A screen in the browser, and starting it together with the computer.
- MCP servers that are a command on this computer.
- Sharing accounts with NetroBot. Each has its own.

## Done when

- [x] An agent connects with a key, and uses only what was chosen for it.
- [x] A removed key and a disconnected account stop working while the program runs.
- [x] Keys are encrypted, and what does not connect is not kept.
- [ ] Gmail and GitHub work with real accounts.

## Decided while building

- Each key is a file of its own, so that two commands at once do not undo each other's work.
- The main key is a file beside the others, as in NetroBot. It protects a copy of the other files, and not against someone who can read the whole folder.
- What a service or an agent says is shown without control characters, so that it cannot change what you read before you say yes.
