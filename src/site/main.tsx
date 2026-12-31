import { ChangePassword, SignInGate, signOut } from '@netro-auth/core/pages';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AgentKeys, GatewayPages } from '../pages/index.js';
import { guide } from './guides.js';
import './style.css';

const name = 'Netro Gateway';
const forgot = 'Forgot it? Run "netro-gateway reset-password" on this computer. Nothing is lost.';
const note =
  'A gateway is a set of tools and accounts. Connect what you need, then add the agents that may use it.';

/** What follows "#/gateways/" in the address. */
const parts = () => location.hash.split('/').slice(2).filter(Boolean);

function Site() {
  const [path, setPath] = useState(parts);
  useEffect(() => {
    const changed = () => setPath(parts());
    addEventListener('hashchange', changed);
    return () => removeEventListener('hashchange', changed);
  }, []);
  return (
    <>
      <header>
        <a href="#/gateways">
          <b>{name}</b>
        </a>
        <button type="button" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      <main>
        <GatewayPages path={path} note={note} guide={guide}>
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
