export const KIND_DEFAULT_LABEL = {
  read: 'Reading files…',
  agent: 'Thinking…',
  run: 'Running command…',
  edit: 'Editing files…',
  browser: 'Checking browser…',
  preview: 'Rendering preview…',
  action: 'Working…',
  unknown: 'Working…',
};

export function deriveProcessStage(task, { sending = false, stopping = false } = {}) {
  const events = Array.isArray(task?.events) ? task.events : [];
  const steps = Array.isArray(task?.goal?.steps) ? task.goal.steps : [];
  const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'completed').length;

  if (stopping) {
    return {
      label: 'Stopping…',
      orbState: 'working',
      stepIndex: doneCount,
      stepTotal: steps.length,
      events,
    };
  }

  const activeEvent = [...events].reverse().find((e) => e.state === 'running') || events[events.length - 1];
  const fallbackActivity = !activeEvent && Array.isArray(task?.activities) ? task.activities[task.activities.length - 1] : null;
  const label =
    activeEvent?.display?.label ||
    KIND_DEFAULT_LABEL[activeEvent?.kind] ||
    KIND_DEFAULT_LABEL[fallbackActivity?.kind] ||
    (sending ? 'Thinking…' : 'Ready');

  const orbState =
    task?.state === 'failed'
      ? 'error'
      : activeEvent || fallbackActivity
        ? 'working'
        : sending
          ? 'thinking'
          : 'idle';

  return {
    label,
    orbState,
    stepIndex: doneCount,
    stepTotal: steps.length,
    events,
  };
}