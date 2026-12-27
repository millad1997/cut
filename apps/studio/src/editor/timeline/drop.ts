/** Where a thing dragged in from a panel would land on the timeline. The timeline answers; panels only ask. */
export interface DropSpot { frame: number; /** Null below the last track. */ trackId: string | null }
type Target = (clientX: number, clientY: number) => DropSpot | null;
let target: Target | null = null;
export function setDropTarget(t: Target): () => void { target = t; return () => { if (target === t) target = null; }; }
export const dropSpot: Target = (x, y) => target?.(x, y) ?? null;
