import { ChangePassword, SignInGate, signOut } from '@netro-auth/core/pages';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AgentKeys, GatewayPages, PythonTools } from '../pages/index.js';
import { guide } from './guides.js';
import './style.css';

const name = 'Netro Gateway';
const forgot = 'Forgot it? Run "netro-gateway reset-password" on this computer. Nothing is lost.';
const note =
  'A gateway is a set of tools and accounts. Connect what you need, then add the agents that may use it.';

/** A sign-in puts how it ended at the end of the address. */
const ending = () => /^#\/gateways\/([\w-]+)$/.exec(location.hash)?.[1];

function Site() {
  const [ended, setEnded] = useState(ending);
  useEffect(() => {
    const changed = () => setEnded(ending());
    addEventListener('hashchange', changed);
    return () => removeEventListener('hashchange', changed);
  }, []);
  return (
    <>
      <header>
        <b>{name}</b>
        <button type="button" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      <main>
        <GatewayPages ended={ended} note={note} guide={guide}>
          <PythonTools />
          <AgentKeys />
          <ChangePassword />
        </GatewayPages>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <SignInGate brand={name} forgot={forgot}>
    <Site />
  </SignInGate>,
);
