# G18. The same pages everywhere

Connecting accounts, grouping tools and adding servers looks and works the same in NetroBot and in the program of G17.

- **Repo:** `netro-gateway`, `netrobot`
- **Needs:** G17

## What it does

- The Gateways page of NetroBot moved here, as React components. NetroBot's menu opens them.
- The program opens them in a browser on the same computer. There they also have the agents that connect over the network, with their keys and tools.
- The pages ask whoever shows them for data. So each program keeps its own accounts, and the words and steps are written once.

## Done when

- [x] NetroBot shows the pages from this repo, and has no copy of its own.
- [x] An agent's tools can be changed without giving it another key.
- [x] Another website, or another person's program, cannot use the pages of the program.

## Decided while building

- Whoever has the pages can use every account and run code. So they open only on the same computer, also when agents connect from others, and need a key that is new at each start. G20 replaced that key with a password.
