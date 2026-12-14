export const CONFIG = Object.freeze({
  // Set this to the HTTPS URL printed by `npm run worker:deploy`.
  workerUrl: "https://miskolc-programok-proxy.satanadam.workers.dev",
  requestConcurrency: 4,
  sourceConcurrency: 3,
  cacheMinutes: 5,
  maxDetailPages: 48,
});
