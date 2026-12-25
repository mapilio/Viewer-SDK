import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DetectionsLayer } from '@mapilio/viewer';
import { MapilioViewer } from '@mapilio/viewer/react';

export default function Street({ next }) {
  const [state, setState] = useState('server');
  const [opened, setOpened] = useState(false);
  useEffect(() => setState('hydrated'), []);
  const open = (viewer) => {
    viewer.addOverlay(new DetectionsLayer());
    setOpened(true);
  };

  return (
    <main data-state={state} data-opened={opened}>
      <MapilioViewer className="street" style={{ height: 300 }} onReady={open}>
        <a href="/street">Street photo</a>
      </MapilioViewer>
      <Link href={next}>
        <a>Next page</a>
      </Link>
    </main>
  );
}
