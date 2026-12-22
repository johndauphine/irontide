/** Entry point: builds the engine, starts every system and shows the menu. */
import { Engine } from './core/engine.js';
import { createLogger } from './core/logger.js';

const log = createLogger('main');
const engine = new Engine(document.getElementById('game'), document.getElementById('ui'));

engine.start().catch((error) => {
  log.error('startup failed', error);
  engine.events.emit('engine:failed', { error });
});
