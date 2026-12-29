# G08. The runtime uses it

The runtime gets connections, sign-ins and gateways from here, and its own copy is removed.

- **Repo:** `netro-runtime`, agreed with the work going on there first
- **Needs:** G04, G05

## What it does

- The runtime connects, signs in and names tools with this package. It keeps one copy of each service for each account, so it does not use `Gateways` from here.
- Permissions, approvals and the activity log stay in the runtime, and every call still goes through them.
- If a service asks "are you sure?", the answer is yes when a person has just allowed that very call, once. A rule alone is not enough. A question with something to fill in gets a no (see G13).

## Done when

- [x] Gateways and accounts saved by today's version keep working.
- [x] The runtime's own tests for gateways and permissions pass. Tests were added, and none was changed to fit.
