import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
    EventBus,
    EventHandler,
    HubContext,
    ModuleManifest,
    ModuleStorage,
    StreamModule,
} from './types.js';

export function createEventBus(): EventBus {
    const listeners = new Map<string, Set<EventHandler>>();

    return {
        on<T = unknown>(event: string, handler: EventHandler<T>): () => void {
            let set = listeners.get(event);
            if (!set) {
                set = new Set();
                listeners.set(event, set);
            }
            set.add(handler as EventHandler);
            return () => {
                set?.delete(handler as EventHandler);
            };
        },

        once<T = unknown>(event: string, handler: EventHandler<T>): () => void {
            const off = this.on<T>(event, async (payload) => {
                off();
                await handler(payload);
            });
            return off;
        },

        emit<T = unknown>(event: string, payload?: T): void {
            const set = listeners.get(event);
            if (!set) return;
            for (const handler of [...set]) {
                Promise.resolve(handler(payload)).catch((err) => {
                    console.error(`[EventBus] Error in listener for "${event}":`, err);
                });
            }
        },
    };
}

export function createModuleStorage<T extends Record<string, unknown>>(
    dataDir: string,
    moduleId: string,
    defaults?: T
): ModuleStorage<T> {
    const modDataDir = path.join(dataDir, moduleId);
    fs.mkdirSync(modDataDir, { recursive: true });
    const filePath = path.join(modDataDir, 'settings.json');

    let state: T = { ...(defaults ?? ({} as T)) };

    if (fs.existsSync(filePath)) {
        try {
            const raw = fs.readFileSync(filePath, 'utf8');
            const parsed = JSON.parse(raw) as Partial<T>;
            state = { ...state, ...parsed };
        } catch (err) {
            console.warn(`[Storage:${moduleId}] Failed reading settings.json, using defaults:`, err);
        }
    } else {
        fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
    }

    const persist = () => {
        fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
    };

    return {
        getAll: () => ({ ...state }),
        get: (key) => state[key],
        set: (key, value) => {
            state[key] = value;
            persist();
        },
    };
}

export interface LoadedModuleRecord {
    manifest: ModuleManifest;
    instance: StreamModule;
    unsubscribers: Array<() => void>;
}

export class ModuleManager {
    private loaded = new Map<string, LoadedModuleRecord>();

    constructor(
        private readonly modulesDir: string,
            private readonly buildContext: (moduleId: string, trackUnsub: (fn: () => void) => void) => HubContext
    ) {
        fs.mkdirSync(this.modulesDir, { recursive: true });
    }

    public getLoadedIds(): string[] {
        return [...this.loaded.keys()];
    }

    public getManifest(moduleId: string): ModuleManifest | undefined {
        return this.loaded.get(moduleId)?.manifest;
    }

    public async loadModule(moduleId: string): Promise<void> {
        if (this.loaded.has(moduleId)) {
            await this.unloadModule(moduleId);
        }

        const moduleDir = path.join(this.modulesDir, moduleId);
        const manifestPath = path.join(moduleDir, 'manifest.json');

        if (!fs.existsSync(manifestPath)) {
            throw new Error(`Missing manifest.json for module "${moduleId}" at ${manifestPath}`);
        }

        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ModuleManifest;
        const entryPath = path.resolve(moduleDir, manifest.entry);

        if (!fs.existsSync(entryPath)) {
            throw new Error(`Entry file not found for module "${moduleId}" at ${entryPath}`);
        }

        // Cache-busting query string allows hot-reloading updated module code
        const moduleUrl = `${pathToFileURL(entryPath).href}?t=${Date.now()}`;
        const imported = (await import(moduleUrl)) as {
            default?: StreamModule | (new () => StreamModule);
            module?: StreamModule;
        };

        let instance: StreamModule | undefined;
        if (imported.module && typeof imported.module.onLoad === 'function') {
            instance = imported.module;
        } else if (typeof imported.default === 'function') {
            const ModuleClass = imported.default as new () => StreamModule;
            instance = new ModuleClass();
        } else if (imported.default && typeof imported.default.onLoad === 'function') {
            instance = imported.default;
        }

        if (!instance) {
            throw new Error(`Module "${moduleId}" must export a StreamModule default or named "module" object`);
        }

        const unsubscribers: Array<() => void> = [];
        const ctx = this.buildContext(moduleId, (fn) => unsubscribers.push(fn));

        await instance.onLoad(ctx);
        this.loaded.set(moduleId, { manifest, instance, unsubscribers });
        console.log(`[Loader] Loaded module "${manifest.name}" (${manifest.id}@${manifest.version})`);
    }

    public async unloadModule(moduleId: string): Promise<void> {
        const record = this.loaded.get(moduleId);
        if (!record) return;

        for (const off of record.unsubscribers) {
            try {
                off();
            } catch (err) {
                console.warn(`[Loader] Cleanup error unloading "${moduleId}":`, err);
            }
        }

        if (typeof record.instance.onUnload === 'function') {
            await record.instance.onUnload();
        }

        this.loaded.delete(moduleId);
        console.log(`[Loader] Unloaded module "${moduleId}"`);
    }

    public async reloadModule(moduleId: string): Promise<void> {
        await this.unloadModule(moduleId);
        await this.loadModule(moduleId);
    }

    public async loadAll(): Promise<void> {
        if (!fs.existsSync(this.modulesDir)) return;
        const entries = fs.readdirSync(this.modulesDir, { withFileTypes: true });

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const manifestPath = path.join(this.modulesDir, entry.name, 'manifest.json');
            if (!fs.existsSync(manifestPath)) continue;

            try {
                await this.loadModule(entry.name);
            } catch (err) {
                console.error(`[Loader] Failed loading module "${entry.name}":`, err);
            }
        }
    }
}
