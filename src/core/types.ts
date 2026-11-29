export type ReleaseChannel = 'stable' | 'beta';

export interface ModuleManifest {
    id: string;
    name: string;
    version: string;
    entry: string;
    description?: string;
}

export interface ModuleChannelRelease {
    version: string;
    minCoreVersion: string;
    downloadUrl: string;
    sha256: string;
}

export interface StoreModuleEntry {
    id: string;
    name: string;
    description: string;
    author: string;
    channels: {
        stable?: ModuleChannelRelease;
        beta?: ModuleChannelRelease;
    };
}

export interface StoreRegistry {
    generatedAt: string;
    modules: StoreModuleEntry[];
}

export interface ModuleStorage<T extends Record<string, unknown> = Record<string, unknown>> {
    getAll(): T;
    get<K extends keyof T>(key: K): T[K] | undefined;
    set<K extends keyof T>(key: K, value: T[K]): void;
}

export type EventHandler<TPayload = unknown> = (payload: TPayload) => void | Promise<void>;

export interface EventBus {
    on<T = unknown>(event: string, handler: EventHandler<T>): () => void;
    once<T = unknown>(event: string, handler: EventHandler<T>): () => void;
    emit<T = unknown>(event: string, payload?: T): void;
}

export interface StreamerbotLikeClient {
    connect(): Promise<void>;
    disconnect?(): Promise<void>;
    on(eventName: string, cb: (data: unknown) => void): void;
    doAction(action: { id?: string; name?: string }, args?: Record<string, unknown>): Promise<unknown>;
}

export interface ObsLikeClient {
    connect(url?: string, password?: string): Promise<unknown>;
    disconnect(): Promise<void>;
    call(requestType: string, requestData?: Record<string, unknown>): Promise<unknown>;
    on(eventName: string, cb: (data: unknown) => void): void;
}

export interface VTubeStudioLikeClient {
    readonly connected: boolean;
    connect(url?: string): Promise<void>;
    sendRequest(messageType: string, data?: Record<string, unknown>): Promise<unknown>;
}

export interface HubContext {
    coreVersion: string;
    paths: {
        root: string;
        modules: string;
        data: string;
        cache: string;
    };
    bus: EventBus;
    streamerbot: StreamerbotLikeClient;
    obs: ObsLikeClient;
    vts: VTubeStudioLikeClient;
    getModuleStorage<T extends Record<string, unknown> = Record<string, unknown>>(
        moduleId: string,
        defaults?: T
    ): ModuleStorage<T>;
}

export interface StreamModule {
    onLoad(ctx: HubContext): void | Promise<void>;
    onUnload?(): void | Promise<void>;
}
