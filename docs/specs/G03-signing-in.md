# G03. Signing in

Accounts with a pasted key, or through the service's own sign-in page.

- **Repo:** `netro-gateway`
- **Needs:** G02

## What it does

- The product gives it a place to keep things, which has to be encrypted. The gateway has no files of its own.
- For a service with a key, the person pastes it.
- For one with a sign-in page, the person first adds the key file they made with the service. The gateway makes the address of the page, and takes the answer.
- A sign-in that has run out is renewed when it is needed. Two calls at once renew it only once.
- Disconnecting forgets the keys, and cancels them with the service where it can.

## Done when

- [ ] An answer is accepted only for a sign-in that was started here, only once and only for ten minutes.
- [ ] Two calls at the same moment renew a sign-in once.
- [ ] No key appears in an error or a log.
- [ ] Accounts saved by today's `netrobot` can be read.
