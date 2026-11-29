import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCoreHub } from './core/hub.js';
import { ModuleEditorBridge } from './core/editor-bridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const testRoot = path.join(projectRoot, '.test-runtime');

async function main() {
    const hub = await startCoreHub({
        rootDir: testRoot,
        registryUrl: 'https://newf0und.github.io/StreamerCompanion/registry.json',
    });

    const editor = new ModuleEditorBridge(
        hub.paths.modules,
        hub.paths.cache,
        hub.loader
    );

    const sampleDir = path.join(hub.paths.modules, 'hello-test');
    if (!fs.existsSync(path.join(sampleDir, 'index.js'))) {
        await editor.createModuleScaffold('hello-test', 'Hello Test', 'Local dev test module');
        await hub.loader.loadModule('hello-test');
    }

    console.log('[Test] Runtime folder:', hub.paths.root);
    console.log('[Test] Loaded modules:', hub.loader.getLoadedIds());

    hub.bus.emit('streamerbot:chat', { user: 'test_viewer', message: 'hello world' });
}

main().catch((err) => {
    console.error('[Test] Startup error:', err);
    process.exit(1);
});
