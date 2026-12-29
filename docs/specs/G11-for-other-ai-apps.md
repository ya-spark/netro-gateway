# G11. For other AI apps

Another AI app on your computer can use a gateway you have already set up.

- **Repo:** `netro-gateway`
- **Needs:** G04

## What it does

- Offers one gateway as an MCP server. It is off until the person turns it on.
- Each app has its own key, which can be cancelled at any time.
- Only tools that we know just read are offered. The product can allow more, and then decides on each call.

## Done when

- [x] A cancelled key stops working at once.
- [x] A tool that does more than read is not listed and cannot be called, unless the product allows it.
- [x] A web page open in the browser cannot reach it.

## Decided while building

- This package answers the requests. Listening on a port, and the screen for the keys, belong to the product, and are not built yet.
- A tool that is not offered is refused in the same words as one that does not exist.
- Only a fingerprint of each key is kept, so a key is shown once.
- What a service sends back can hold instructions from others. The other app has to deal with that itself, so the screen should say so.
