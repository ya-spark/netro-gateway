import type { ReactNode } from 'react';

const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <a href={to} target="_blank" rel="noreferrer">
    {children}
  </a>
);

const google = (
  <ol>
    <li>
      Open{' '}
      <Out to="https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true">
        Google’s key page
      </Out>{' '}
      with the account you want to connect, on the computer that runs this.
    </li>
    <li>Choose a project, or make a new one. Any name is fine.</li>
    <li>
      Keep <b>Desktop app</b> selected, accept the terms and press <b>Continue</b>.
    </li>
    <li>
      Press <b>Download JSON</b>. Google shows the secret only this once.
    </li>
    <li>
      Choose that file here under <b>Key file</b>. Google’s sign-in then opens by itself. If it says
      it has not checked this app, that is the key you just made, and you can go on.
    </li>
  </ol>
);

const github = (
  <ol>
    <li>
      Open{' '}
      <Out to="https://github.com/settings/personal-access-tokens/new">GitHub’s token page</Out>,
      give it a name and choose when it ends.
    </li>
    <li>
      Under <b>Repository access</b>, pick only the repositories your agents may use.
    </li>
    <li>
      Under <b>Permissions</b>, allow <b>Contents</b>, <b>Issues</b> and <b>Pull requests</b>.
      Choose <b>Read-only</b> if your agents should only read.
    </li>
    <li>
      Press <b>Generate token</b>, copy it and paste it here.
    </li>
  </ol>
);

const n8n = (
  <ol>
    <li>
      In n8n, open <b>Settings</b>, <b>Instance-level MCP</b>, and press <b>Enable MCP access</b>.
    </li>
    <li>Pick there the workflows your agents may use. Each has to be published first.</li>
    <li>Add n8n here with the address you open it at, then connect it in its own gateway above.</li>
  </ol>
);

/** The steps to get what a service needs. All Google services share one key. */
export const guide = (id: string): ReactNode =>
  id === 'gmail' || id.startsWith('google-')
    ? google
    : id === 'github'
      ? github
      : id === 'n8n'
        ? n8n
        : null;
