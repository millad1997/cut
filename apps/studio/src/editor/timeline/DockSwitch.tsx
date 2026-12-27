import { Segmented } from '../../ui/index.tsx';
import { useEd } from '../state.ts';

/** What the lower part of the window shows: the cut, the curves of one clip's movement, or the nodes of its effects. */
export function DockSwitch() {
  const { dock, set } = useEd('dock', 'set');
  return <Segmented size="sm" label="Lower part of the window" value={dock} onChange={(v) => set({ dock: v })} options={[{ value: 'cut', label: 'Timeline' }, { value: 'curves', label: 'Curves', title: 'Movement of the selected clip as curves' }, { value: 'nodes', label: 'Nodes', title: 'Effects of the selected clip as connected nodes' }]} />;
}
