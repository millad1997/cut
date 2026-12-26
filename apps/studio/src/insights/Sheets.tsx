/** The dialogs of these pages. They are opened by name, so the editor's lane and the pages share them. */
import { AddCurve } from './AddCurve.tsx';
import { AddNumbers } from './AddNumbers.tsx';
import { AttachSheet, PostForm } from './PostForm.tsx';
import { useInsights } from './state.ts';
import { TrialPlanSheet } from './TrialPlan.tsx';
import { Versions } from './Versions.tsx';

export function Sheets() {
  const sheet = useInsights((s) => s.sheet), open = useInsights((s) => s.open), close = () => open(null);
  if (!sheet) return null;
  switch (sheet.kind) {
    case 'numbers': return <AddNumbers key={sheet.postId ?? 'all'} sheet={sheet} onClose={close} />;
    case 'curve': return <AddCurve sheet={sheet} onClose={close} />;
    case 'post': return <PostForm key={sheet.postId ?? sheet.cutId ?? 'new'} sheet={sheet} onClose={close} />;
    case 'attach': return <AttachSheet postId={sheet.postId} onClose={close} />;
    case 'trial': return <TrialPlanSheet projectId={sheet.projectId} onClose={close} />;
    case 'versions': return <Versions key={sheet.cutId} sheet={sheet} onClose={close} />;
  }
}
