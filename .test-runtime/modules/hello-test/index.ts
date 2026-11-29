const mod = {
            onLoad(ctx) {
                const storage = ctx.getModuleStorage('hello-test', { count: 0 });

                ctx.bus.on('streamerbot:chat', (payload) => {
                    const next = (storage.get('count') ?? 0) + 1;
                    storage.set('count', next);
                    console.log('[hello-test] Chat event #' + next, payload);
                });
            },

            onUnload() {
                console.log('[hello-test] Unloaded');
            },
        };

        export default mod;
        