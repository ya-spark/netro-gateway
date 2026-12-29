# G07. GitHub

Issues, pull requests and code, through GitHub's own server. Netro Code needs it to open pull requests (C15).

- **Repo:** `netro-gateway`
- **Needs:** G03

## What it does

- The person pastes a GitHub token, and limits it to the repos they choose.
- Merging, deleting and anything others will see is described as such, so the person is asked.

## Done when

- [x] Every tool of the parts we switch on is described.
- [x] Text from issues, pull requests and files is marked as written by others.

## Decided while building

- GitHub's server has over sixty tools. We ask for 29 of them, with its `X-MCP-Tools` header. There is no tool to delete a repo or a file, or to make a repo.
- The names were compared with GitHub's own program, version 2.4.2, which has the same tools. The web server itself needs a token, so `npm run check-services` skips it.
- Everything that others can see asks first, such as a comment, a push or a review. So does a merge.

## Not checked here

Using it with a real token. That is tried with the first product that has it.
