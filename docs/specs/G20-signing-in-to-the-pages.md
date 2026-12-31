# G20. Signing in to the pages

Whoever sets up the program signs in to its pages, as in NetroBot, and with the same code.

- **Repo:** `netro-gateway`, `netrobot`, and one that both take the sign-in from
- **Needs:** G18

## What it does

- There is one user, the owner, with a password. The first password is shown in the window that runs `start`, and only serves to choose another.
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

- The first password is a new one at each start, and not one that everybody knows. Another user of the computer could otherwise be first.
