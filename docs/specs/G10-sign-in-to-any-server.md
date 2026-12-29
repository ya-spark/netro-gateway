# G10. Sign in to any server

An MCP server you add yourself can open its own sign-in page, with nothing to set up first.

- **Repo:** `netro-gateway`
- **Needs:** G03

## What it does

- Asks the server where to sign in, as the MCP rules describe, and registers with it if it allows that.
- If the server does not allow it, it asks the person for the details of an app they made there.
- A registration is used only with the sign-in service that gave it.

## Done when

- [ ] A server that needs a sign-in can be added by its address alone.
- [ ] If a server starts pointing to another sign-in service, the old keys are not sent there.
