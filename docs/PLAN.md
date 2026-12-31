# Netro Gateway plan

Last updated: 30 December 2026

## Agreed

- Netro Gateway has its own repo, `netro-gateway`, and grows out of the Gateways page in `netrobot`.
- Netro Assistant, Netro Agents and Netro Code all use it. It grows alongside `netrobot` and `netro-code`, with what those two need.
- The repo stays private for now.

The rest is a proposal, which is followed until Yaseen decides otherwise.

## How it fits together

```mermaid
flowchart TD
    bot["netrobot: Gateways page"] --> rt["netro-runtime: permissions, approvals, activity log"]
    code["netro-code: pull requests"] --> rt
    rt --> gw
    subgraph gw["netro-gateway"]
        groups["Gateways: which tools and which account"] --> signin["Sign-ins"]
        groups --> connect["Connections, over MCP"]
        list["Services we have described"] --> groups
    end
    connect --> web["On the web: Google, GitHub"]
    connect --> local["On your computer: any MCP server"]
```

Arrows go one way. The gateway never imports anything from the runtime or a product.

| Word | Meaning |
| --- | --- |
| Service | Something to connect to, and how: its MCP server, how to sign in, and what each tool does |
| Account | One sign-in to a service. A person can have several |
| Gateway | A named group of services, each with one account. Agents are linked to gateways |
| Tool facts | What we checked about a tool: its effect, who it sends to, and whether it returns text written by others |

There are two ways to use it:

- **As a library**, in the same process. This is what NetroBot does by default.
- **As a program of its own**, `netro-gateway`, which agents connect to over the network, as an MCP server over HTTP. It is for agents that are not ours, and NetroBot can use it too, like any MCP server. It has its own accounts.

The pages for managing it are the same in both. They are in this repo, and each program shows them with its own data.

## Who does what

| Part | Netro Gateway | The runtime or product |
| --- | --- | --- |
| Connecting to MCP servers | Yes | |
| Signing in, and renewing a sign-in | Yes | Shows the page, and receives the browser when it comes back |
| Keeping keys | Decides what to keep | Stores it, encrypted |
| Which agent has which gateway | | Yes |
| Allow, ask or deny | Says what the tool does | Decides, and asks the person |
| Activity log | | Yes |

## Where it comes from

Today this work is done in three places, which are in both `netrobot` and `netro-runtime`:

| Today | Becomes |
| --- | --- |
| `packages/core/src/mcp-tools.ts` | Connections |
| `packages/core/src/services/connections.ts`, the part that signs in | Sign-ins |
| `plugins/gateways/builtin` | Gateways |

They keep working where they are. When this repo can do the same, the runtime switches over in one change, and saved gateways and accounts keep working. That is agreed with the work on `netro-runtime` first.

## Found while planning

- **Google wants a person to confirm some actions.** Its servers have two addresses. The full one asks the app to confirm with the person. The other is for apps that cannot do that, and leaves out sending, replying to and forwarding email, and deleting events. `netrobot` uses the full address but cannot answer the question. So sending email may fail there, which has to be tried with a real account. Item G05 is built for this.
- **Google's lists of tools can be read without signing in.** So we can check our descriptions against the real servers, without an account.
- **Google needs a key made by each person.** Its servers do not let an app register itself.
- **Apps are meant to identify themselves with a web address** in the current MCP rules. Registering with each service still works, but is on its way out. The address must be public, so it waits until Netro has a website.

Sources: [Google's guide](https://developers.google.com/workspace/guides/configure-mcp-servers), [MCP on registering an app](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration.md), and Google's servers themselves, on 30 December 2026.

## Tech stack

The same as `netro-runtime`: TypeScript on Node.js 24, Vitest, ESLint, Prettier, and checks on Windows and Linux. MCP comes from the official library, version 2. It is one package.

## Risks

| Risk | What we do |
| --- | --- |
| A service changes its tools, and our description is out of date | A tool we have not described is treated as the most dangerous kind, so the person is asked every time. A command compares our descriptions with the real servers |
| Two versions of the same code, here and in the runtime | The switch (G08) comes as early as possible, before more services are added to products |
| A hidden instruction in an email or issue tricks an agent | Each tool that returns text written by others is marked, and the runtime reads that text without tools |
| Another app misuses a gateway | It is off by default, needs a key for each app, and offers only tools that read, unless the person chooses others for that app. Other computers need a certificate |

## Still open

1. **When does `netro-gateway` become public?** `netrobot` is public, and will need it. Suggested: together with `netro-runtime`.
2. **Which services come after Google and GitHub?** Suggested: Slack and Notion, once someone needs them.
