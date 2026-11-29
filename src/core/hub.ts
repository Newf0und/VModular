import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StreamerbotClient } from '@streamerbot/client';
import { OBSWebSocket } from 'obs-websocket-js';
import WebSocket from 'ws';
import { createEventBus, createModuleStorage, ModuleManager } from './loader.js';
import { ModuleStore } from './store.js';
import type {
    HubContext,
    ObsLikeClient,
    StreamerbotLikeClient,
    VTubeStudioLikeClient,
} from './types.js';

export const CORE_VERSION = '0.1.0';
export const DEFAULT_REGISTRY_URL =
'https://newf0und.github.io/StreamerCompanion/registry.json';

export interface HubConfig {
    rootDir: string;
    registryUrl?: string;
    streamerbotUrl?: string;
    obsUrl?: string;
    obsPassword?: string;
    vtsUrl?: string;
}

class VtsSocketClient implements VTubeStudioLikeClient {
    private ws: WebSocket | null = null;
    private _connected = false;

    get connected(): boolean {
        return this._connected;
    }

    async connect(url = 'ws://127.0.0.1:8001'): Promise<void> {
        await new Promise<void>((resolve, reject) => {
            const socket = new WebSocket(url);
            this.ws = socket;

            socket.once('open', () => {
                this._connected = true;
                resolve();
            });

            socket.once('error', (err) => {
                this._connected = false;
                reject(err);
            });

            socket.on('close', () => {
                this._connected = false;
            });
        });
    }

    async sendRequest(messageType: string, data: Record<string, unknown> = {}): Promise<unknown> {
        if (!this.ws || !this._connected) {
            throw new Error('VTube Studio WebSocket is not connected');
        }
        const payload = {
            apiName: 'VTubeStudioPublicAPI',
            apiVersion: '1.0',
            requestID: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            messageType,
            data,
        };
        this.ws.send(JSON.stringify(payload));
        return { sent: true, requestID: payload.requestID };
    }
}

export async function startCoreHub(config: HubConfig) {
    const root = path.resolve(config.rootDir);
    const paths = {
        root,
        modules: path.join(root, 'modules'),
        data: path.join(root, 'data'),
        cache: path.join(root, 'cache'),
    };

    for (const dir of Object.values(paths)) {
        fs.mkdirSync(dir, { recursive: true });
    }

    const bus = createEventBus();

    const sbClient = new StreamerbotClient({
        host: '127.0.0.1',
        port: 8080,
        autoReconnect: true,
    });

    const streamerbot: StreamerbotLikeClient = {
        connect: () => sbClient.connect(),
        disconnect: () => sbClient.disconnect(),
        on: (eventName, cb) => sbClient.on(eventName as never, cb as never),
        doAction: (action, args) => sbClient.doAction(action, args),
    };

    const obsRaw = new OBSWebSocket();
    const obs: ObsLikeClient = {
        connect: (url = config.obsUrl ?? 'ws://127.0.0.1:4455', password = config.obsPassword) =>
        obsRaw.connect(url, password),
        disconnect: () => obsRaw.disconnect(),
        call: (requestType, requestData) => obsRaw.call(requestType as never, requestData as never),
        on: (eventName, cb) => obsRaw.on(eventName as never, cb as never),
    };

    const vts = new VtsSocketClient();

    const loader = new ModuleManager(paths.modules, (moduleId, trackUnsub) => {
        const storageCache = new Map<string, unknown>();
        const ctx: HubContext = {
            coreVersion: CORE_VERSION,
            paths,
            bus: {
                on: (event, handler) => {
                    const off = bus.on(event, handler);
                    trackUnsub(off);
                    return off;
                },
                once: bus.once,
                emit: bus.emit,
            },
            streamerbot,
            obs,
            vts,
            getModuleStorage: <T extends Record<string, unknown>>(id?: string, defaults?: T) => {
                const targetId = id ?? moduleId;
                if (!storageCache.has(targetId)) {
                    storageCache.set(targetId, createModuleStorage(paths.data, targetId, defaults));
                }
                return storageCache.get(targetId) as ReturnType<HubContext['getModuleStorage']>;
            },
        };
        return ctx;
    });

    const store = new ModuleStore(
        {
            registryUrl: config.registryUrl ?? DEFAULT_REGISTRY_URL,
            coreVersion: CORE_VERSION,
            modulesDir: paths.modules,
            cacheDir: paths.cache,
            dataDir: paths.data,
        },
        loader
    );

    // Best-effort initial connections so modules can start even if OBS/VTS/SB are closed
    streamerbot.connect().catch(() => {
        console.warn('[Hub] Streamer.bot not reachable yet (will retry).');
    });

    obs.connect().catch(() => {
        console.warn('[Hub] OBS WebSocket not reachable yet.');
    });

    vts.connect(config.vtsUrl ?? 'ws://127.0.0.1:8001').catch(() => {
        console.warn('[Hub] VTube Studio WebSocket not reachable yet.');
    });

    // Forward Streamer.bot events onto the internal bus
    streamerbot.on('Twitch.ChatMessage', (payload) => bus.emit('streamerbot:chat', payload));
    streamerbot.on('Twitch.RewardRedemption', (payload) => bus.emit('streamerbot:reward', payload));

    await loader.loadAll();

    return { paths, bus, streamerbot, obs, vts, loader, store };
}

export function resolveRoamingRoot(fallbackDevDir?: string): string {
    if (process.env.COMPANION_ROOT_DIR) {
        return path.resolve(process.env.COMPANION_ROOT_DIR);
    }
    if (process.env.NODE_ENV === 'development' && fallbackDevDir) {
        return path.resolve(fallbackDevDir);
    }
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'NewfoundSoftware', 'StreamerCompanion');
}
