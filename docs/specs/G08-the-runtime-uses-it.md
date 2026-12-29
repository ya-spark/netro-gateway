# G08. The runtime uses it

The runtime gets connections, sign-ins and gateways from here, and its own copy is removed.

- **Repo:** `netro-runtime`, agreed with the work going on there first
- **Needs:** G04, G05

## What it does

- The runtime's gateways plugin becomes a thin layer on this package.
- Permissions, approvals and the activity log stay in the runtime, and every call still goes through them.
- A service's question is shown together with our own approval, so the person is not asked twice in two different ways.

## Done when

- [ ] Gateways and accounts saved by today's version keep working.
- [ ] The runtime's own tests for gateways and permissions pass unchanged.
