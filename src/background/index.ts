import { browser } from '../platform/index.js';
import { log } from '../shared/log.js';
import { registerHandler, startRpcServer } from './rpc.js';

browser.runtime.onInstalled.addListener(() => log.info('installed'));
browser.runtime.onStartup?.addListener?.(() => log.info('startup'));

registerHandler('ping', async () => 'pong');
startRpcServer();

log.info('background loaded');
