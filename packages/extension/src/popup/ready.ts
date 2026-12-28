// First page of the demo window. Loading it also starts the service worker.
void chrome.runtime.sendMessage({ t: 'popup', do: 'state' }).catch(() => {});
export {};
