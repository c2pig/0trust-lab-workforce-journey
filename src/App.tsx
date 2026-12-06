import { useState } from 'react';
import { LabLeaseGuard } from '@c2pig/lab-shell';
import { WorkforceLabPage } from './pages/WorkforceLabPage';
import { LabBriefModal } from './components/workforce/LabBriefModal';
import { resetBrowserFallbackSession } from './engine/workforceJourneyClient';

export default function App() {
  const [showLabBrief, setShowLabBrief] = useState(false);
  const [leaseEpoch, setLeaseEpoch] = useState(0);

  return (
    <>
      <LabLeaseGuard
        labSlug="workforce-journey"
        labTitle="Workforce Identity Lifecycle"
        onLeaseEnded={() => {
          resetBrowserFallbackSession();
          setLeaseEpoch((prev) => prev + 1);
        }}
        onOpenLabFlow={() => setShowLabBrief(true)}
      >
        <WorkforceLabPage
          key={leaseEpoch}
          onBackHome={() => {
            window.location.href =
              window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
                ? 'http://localhost:5173/'
                : 'https://0trust.dev/';
          }}
          onOpenLabFlow={() => setShowLabBrief(true)}
        />
      </LabLeaseGuard>

      <LabBriefModal open={showLabBrief} onClose={() => setShowLabBrief(false)} />
    </>
  );
}
