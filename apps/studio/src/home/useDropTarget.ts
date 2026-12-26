import { useEffect, useRef, useState, type DragEvent } from 'react';
import { filesFromDrop, hasFiles, type Picked } from '../lib/files.ts';
import { toastError } from '../state/ui.ts';

/** True while files are dragged anywhere over the window. Also stops a missed drop from replacing the page. */
export function useFileDrag(): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const enter = (e: globalThis.DragEvent) => { if (hasFiles(e)) { depth++; setOver(true); } };
    const leave = (e: globalThis.DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const stop = (e: globalThis.DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: globalThis.DragEvent) => { stop(e); depth = 0; setOver(false); };
    addEventListener('dragenter', enter); addEventListener('dragleave', leave); addEventListener('dragover', stop); addEventListener('drop', drop);
    return () => { removeEventListener('dragenter', enter); removeEventListener('dragleave', leave); removeEventListener('dragover', stop); removeEventListener('drop', drop); };
  }, []);
  return over;
}

export function useDropTarget(onPicked: (p: Picked) => void) {
  const [hot, setHot] = useState(false);
  const depth = useRef(0);
  return {
    hot,
    handlers: {
      onDragEnter: (e: DragEvent) => { if (hasFiles(e)) { depth.current++; setHot(true); } },
      onDragLeave: (e: DragEvent) => { if (hasFiles(e) && --depth.current <= 0) { depth.current = 0; setHot(false); } },
      onDragOver: (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } },
      onDrop: (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0; setHot(false);
        filesFromDrop(e.dataTransfer).then(onPicked).catch((err) => toastError(err, 'Those files could not be read.'));
      },
    },
  };
}
