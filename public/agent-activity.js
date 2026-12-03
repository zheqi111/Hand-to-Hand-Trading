export function setActivity(state, message) {
  const status = document.getElementById('agent-activity');
  status.closest('.activity-panel').dataset.state = state;
  if (status.textContent !== message) status.textContent = message;
}

// Let the browser paint the current stage before starting a synchronous calculation.
export const nextPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
