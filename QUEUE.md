# Queue

The work for Netro Gateway, in order. Take the first queued item whose needs are done. The [plan](docs/PLAN.md) has the reasons.

- **Repo** says where the code goes.
- **Numbers** start with G, so they never mix with the other queues. They never change, so a new item gets the next free number.
- **Status** is one of: Queued, In progress, In review, Done.

## 1. The same as today, in its own repo

Everything the Gateways page does now, as a library any product can use.

| Item | What it adds | Repo | Needs | Status |
| --- | --- | --- | --- | --- |
| [G01 Project skeleton](docs/specs/G01-project-skeleton.md) | One package, with checks on Windows and Linux | netro-gateway | None | Done |
| [G02 Services and connections](docs/specs/G02-services-and-connections.md) | Describe a service, connect to its MCP server and use its tools | netro-gateway | G01 | Done |
| [G03 Signing in](docs/specs/G03-signing-in.md) | Accounts with a pasted key, or through the service's own sign-in page | netro-gateway | G02 | Done |
| [G04 Gateways](docs/specs/G04-gateways.md) | Groups of tools, each with its own accounts | netro-gateway | G03 | Done |

## 2. What products need next

| Item | What it adds | Repo | Needs | Status |
| --- | --- | --- | --- | --- |
| [G05 Questions from a service](docs/specs/G05-questions-from-a-service.md) | Passes on a question such as "Send this email?", and the person's answer | netro-gateway | G02 | Done |
| [G06 Google](docs/specs/G06-google.md) | Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks and Contacts, checked against the real servers | netro-gateway | G02 | Done |
| [G07 GitHub](docs/specs/G07-github.md) | Issues, pull requests and code. Netro Code needs it for C15 | netro-gateway | G03 | Done |
| [G08 The runtime uses it](docs/specs/G08-the-runtime-uses-it.md) | The runtime's own copy is removed | netro-runtime | G04, G05 | Done |
| G09 New services in NetroBot | The Gateways page offers the services from this repo | netrobot | G06, G08 | Done |

## 3. Easier and more open

| Item | What it adds | Repo | Needs | Status |
| --- | --- | --- | --- | --- |
| [G10 Sign in to any server](docs/specs/G10-sign-in-to-any-server.md) | An MCP server you add yourself can open its own sign-in page, with nothing to set up first | netro-gateway | G03 | Done |
| [G11 For other AI apps](docs/specs/G11-for-other-ai-apps.md) | Another app can use a gateway with its own key, for reading only at first | netro-gateway | G04 | Done |
| G12 Sign in to your own servers in NetroBot | A server you add on the Gateways page can open its own sign-in page. | netro-runtime, netrobot | G09, G10 | Done |
| G13 Questions on the screen | When a service wants something filled in during a call, you see the question. | netro-runtime, netrobot | G08 | Done |
| [G14 Other gateways](docs/specs/G14-other-gateways.md) | n8n can be used beside our own gateway, and adding another one takes a short description | netro-gateway, netro-runtime, netrobot | G10 | Done |
| G15 Names in questions | When an agent asks to run a workflow, you see its name and not only its ID, and can allow just that one for next time | netro-gateway, netro-runtime, netrobot | G14 | Done |
| [G16 Over the network](docs/specs/G16-over-the-network.md) | Other agents can connect over the network, each with its own key and only the tools chosen for it | netro-gateway | G11 | Done |
| [G17 A program of its own](docs/specs/G17-a-program-of-its-own.md) | Runs without any product, so that other agents can connect to it | netro-gateway | G16 | Done |
| [G18 The same pages everywhere](docs/specs/G18-the-same-pages-everywhere.md) | One set of pages for accounts, tools and agents, for the program and for NetroBot | netro-gateway, netrobot | G17 | Done |
| [G19 Your own tools in Python](docs/specs/G19-your-own-tools-in-python.md) | Write a tool on the pages, test it and deploy it to a gateway | netro-gateway, netrobot | G18 | Done |
| [G20 Signing in to the pages](docs/specs/G20-signing-in-to-the-pages.md) | The program has a user with a password, with the same sign-in code as NetroBot | netro-gateway, netrobot | G18 | Done |

## Later

Slack, Notion and other services, an app address so that services recognise Netro, files and prompts from MCP servers as well as tools, and sharing a described service with the community.
