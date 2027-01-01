const EDGE_LIGHT_TURN_MS = 2_800;
const EDGE_LIGHT_STEPS = 56;

/** Moves `progress` from 0 to 1 in steps, once per turn, until the returned function runs. */
export function startEdgeLightSteps(progress: { setValue(value: number): void }): () => void {
  let step = 0;
  const timer = setInterval(() => {
    step = (step + 1) % EDGE_LIGHT_STEPS;
    progress.setValue(step / EDGE_LIGHT_STEPS);
  }, EDGE_LIGHT_TURN_MS / EDGE_LIGHT_STEPS);
  return () => clearInterval(timer);
}
