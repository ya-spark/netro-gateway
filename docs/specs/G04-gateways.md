# G04. Gateways

Groups of tools, each with its own accounts.

- **Repo:** `netro-gateway`
- **Needs:** G03

## What it does

- A gateway has a name and a list of services, each with the account it uses there.
- Given the gateways an agent is linked to, it lists their tools and passes on calls.
- Tools get short names, because small AI models fail with long ones. Two with the same name get the gateway's name in front.
- Each account has its own connection. One that has not been used for a while is closed.

## Done when

- [x] With one service in two gateways, each reaches only its own account.
- [x] A tool outside the given gateways is refused, as if it did not exist.
- [x] A service that does not work leaves the others usable, and the problem is reported.
- [x] Changing an account applies to the next call.

## Decided while building

- When two tools want the same name, **both** get the gateway's name, not only the second. Today only the second does. If the first account then stops working, its plain name goes to the second account, and an email could be sent from the wrong one.
- The product keeps the list of gateways, and says which ones an agent has. This package only uses them.
