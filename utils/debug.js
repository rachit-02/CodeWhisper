// CodeWhisper debug logging.
// Set CW_DEBUG to true while developing to see what CodeWhisper reads from
// the page, which voice it picks, Run/Submit results and cache hits in the
// console. Real problems are always reported with console.warn.
const CW_DEBUG = false;

function cwDebug(...args) {
  if (CW_DEBUG) console.log('[CodeWhisper]', ...args);
}
