# G06. Google

Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks and Contacts, through Google's own servers.

- **Repo:** `netro-gateway`
- **Needs:** G02

## What it does

- Describes each service, with the access it asks for and the facts of every tool.
- One key file from Google works for all of them.
- `npm run check-services` compares the descriptions with Google's real lists of tools. It needs no account, and names each tool that is new, gone or changed.

## Done when

- [x] Every tool on Google's lists is described, and the comparison finds no difference.
- [x] Inviting someone to an event or sharing a file counts as sending to that person.

## Not checked here

Signing in with a real Google account needs a person. That is tried in `netrobot`, after G09.

## Decided while building

- Making an event of your own is a change. With guests it is sending, because Google emails them. The product asks `effectOf` for each call.
- Changing or answering an event always counts as sending, because its guests are told and the call does not name them.
- Changing what others may do with a file in Drive asks every time that no rule covers it.
