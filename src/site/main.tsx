import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AgentKeys, GatewayPages, PythonTools } from '../pages/index.js';
import { guide } from './guides.js';
import './style.css';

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
    <GatewayPages ended={ended} note={note} guide={guide}>
      <PythonTools />
      <AgentKeys />
    </GatewayPages>
  );
}

createRoot(document.getElementById('root')!).render(<Site />);
