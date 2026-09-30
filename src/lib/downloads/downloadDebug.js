const PREFIX = "[download]";

function payload(event, details) {
  return { t: Date.now(), event, ...details };
}

export function downloadLog(event, details = {}) {
  console.info(PREFIX, event, payload(event, details));
}

export function downloadWarn(event, details = {}) {
  console.warn(PREFIX, event, payload(event, details));
}

export function downloadError(event, error, details = {}) {
  console.error(PREFIX, event, payload(event, {
    message: error?.message || String(error),
    name: error?.name || "",
    stack: error?.stack || "",
    ...details,
  }));
}
