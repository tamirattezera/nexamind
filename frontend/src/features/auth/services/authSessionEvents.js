const listeners = new Set();

export function subscribeToAuthSessionEvents(listener) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export function emitAuthSessionEvent(event) {
  listeners.forEach((listener) => listener(event));
}
