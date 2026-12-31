# G20. Signing in to the pages

Whoever sets up the program signs in to its pages, as in NetroBot, and with the same code.

- **Repo:** `netro-gateway`, `netrobot`, and one that both take the sign-in from
- **Needs:** G18

## What it does

- There is one user, `netro`. The password is also `netro`, or what `NETRO_PASSWORD` says, until the person changes it on the pages. Nobody has to.
- After five wrong passwords, each further one has to wait longer.
- `netro-gateway reset-password` takes a new password and signs everyone out.
- The checks, the sessions and the forms are in the package `@netro-auth/core`, a built copy of which is in `vendor`. NetroBot uses it too, so a change there reaches both.

## Not in it

- Several users. NetroBot has one as well.
- Opening the pages from another computer.
- Signing in to both at once. Each has its own password.

## Done when

- [x] Without the password, the pages show and do nothing.
- [x] NetroBot has no copy of this code, and passwords chosen before still work there.

## Decided while building

- The first password was a random one in the window that runs `start`. On a server nobody sees that window, so it is a standard one now. That is safe only because the pages open on the same computer and nowhere else.
