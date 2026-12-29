# G05. Questions from a service

Some services ask the person before they act. The gateway passes the question on, and the answer back.

- **Repo:** `netro-gateway`
- **Needs:** G02

## Why

Google's servers confirm sending an email, sharing a file and deleting an event. An app that cannot pass on the question cannot use these.

## What it does

- The product gives a function that shows a question to the person. It gets the service's name, the message and the fields to fill in.
- Without that function, the gateway tells the service that it cannot ask, and uses the service's address for such apps if it has one.
- The question comes from the service, so the product shows it as the service's words. It never counts as permission for anything else.
- A question that asks for a password or key is refused.

## Done when

- [x] A tool that asks first works with a yes, and does nothing with a no.
- [x] Without a way to ask, the service is told so, and the tool gives a clear error.
- [x] While a person is thinking, the call does not run out of time.

## Decided while building

- Google already uses the newest MCP rules, in which it is always clear which call a question belongs to.
- With the older rules it is not. If several calls run at once, or we gave up on one, the question is refused, because a yes could go to the wrong call.
