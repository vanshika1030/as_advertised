// Use the same routes and model as the regular app, with a temporary menu.
process.env.AS_ADVERTISED_REHEARSAL='1';
process.env.PORT=process.env.REHEARSAL_PORT||'4187';
await import('../server.mjs');
